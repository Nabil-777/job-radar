const test = require('node:test');
const assert = require('node:assert/strict');
const { generateTailoredResume } = require('../src/services/cvGeneratorService');
const { parseJsonPayload, isConfiguredValue } = require('../src/services/llmClient');
const { isOutputSafe } = require('../src/utils/promptSecurity');

const BASE_STRUCTURED_CV = {
  basics: {
    fullName: 'Nabil El Amrani',
    headline: 'Élève-Ingénieur en Génie Informatique',
    email: 'nabil@realdomain.ma',
    phone: '+212 612-345678',
    location: 'Casablanca, Morocco',
    links: {
      linkedin: 'https://linkedin.com/in/nabil',
      github: 'https://github.com/Nabil-777'
    },
    summary: 'Élève-ingénieur passionné par le développement backend et le cloud.'
  },
  education: [
    {
      institution: 'ENSA Oujda',
      degree: "Diplôme d'Ingénieur d'État en Génie Informatique",
      location: 'Oujda',
      startDate: '2021',
      endDate: '2026',
      highlights: ['Spécialité Génie Logiciel']
    }
  ],
  workExperience: [
    {
      company: 'SQLI Maroc',
      role: 'Stagiaire Développeur Backend',
      contractType: 'Stage PFA',
      location: 'Oujda',
      startDate: '2025-07',
      endDate: '2025-09',
      technologies: ['Node.js', 'PostgreSQL', 'Docker'],
      bullets: [
        'Développement des APIs REST avec Node.js et Express.',
        'Conteneurisation des services avec Docker et PostgreSQL.'
      ]
    },
    {
      company: 'WebAgency Rabat',
      role: 'Stagiaire Frontend',
      contractType: 'Stage',
      location: 'Rabat',
      startDate: '2024-07',
      endDate: '2024-08',
      technologies: ['React', 'TypeScript'],
      bullets: [
        'Création des interfaces utilisateur en React et TypeScript.'
      ]
    }
  ],
  projects: [
    {
      name: 'JobRadar',
      technologies: ['Node.js', 'SQLite', 'Docker'],
      bullets: ['Agrégation multi-plateformes et matching ATS.']
    },
    {
      name: 'Portfolio',
      technologies: ['React'],
      bullets: ['Site vitrine personnel.']
    }
  ],
  skills: {
    languages: ['JavaScript', 'TypeScript', 'SQL'],
    frameworks: ['React', 'Node.js', 'Express'],
    databases: ['PostgreSQL', 'SQLite'],
    cloudDevOps: ['Docker', 'Git'],
    aiCyberData: [],
    engineeringPractices: ['REST API', 'CI/CD']
  },
  certifications: [],
  spokenLanguages: [
    { language: 'French', fluency: 'C1' },
    { language: 'English', fluency: 'B2' }
  ]
};

test('llmClient parses fenced JSON payloads and rejects placeholder credentials', () => {
  const fenced = '```json\n{"headline":"Backend Engineer","summary":"Experienced in Node.js."}\n```';
  const parsed = parseJsonPayload(fenced);
  assert.equal(parsed.headline, 'Backend Engineer');

  assert.equal(isConfiguredValue(''), false);
  assert.equal(isConfiguredValue('your_gemini_key'), false);
  assert.equal(isConfiguredValue('changeme'), false);
  assert.equal(isConfiguredValue('gsk_real_secret_token_123456'), true);
});

test('promptSecurity detects leaked new CV tailoring system prompt persona', () => {
  assert.equal(
    isOutputSafe({ summary: 'You are a fact-preserving ATS resume tailoring engine.' }),
    false
  );
});

test('generateTailoredResume uses LLM to translate, tailor, and reorder while preserving immutable facts', async () => {
  const job = {
    title: 'Backend Node.js Engineer',
    company: 'Atlas Fintech',
    location: 'Remote',
    description: 'Seeking a Node.js, PostgreSQL, Docker, and Kubernetes engineer.',
    tags: ['Node.js', 'PostgreSQL', 'Docker', 'Kubernetes']
  };

  const profile = {
    full_name: 'Nabil El Amrani',
    email: 'nabil@realdomain.ma',
    structured_cv_json: JSON.stringify(BASE_STRUCTURED_CV)
  };

  const mockLlmCall = async () => ({
    provider: 'groq',
    model: 'llama-3.3-70b-versatile',
    data: {
      headline: 'Backend Node.js Engineer',
      summary: 'Software engineering graduate from ENSA Oujda experienced in building scalable REST APIs with Node.js, PostgreSQL, and Docker.',
      experienceOrder: [0, 1],
      projectOrder: [0, 1],
      workExperience: [
        {
          index: 0,
          role: 'Backend Software Engineering Intern',
          bullets: [
            'Architected modular RESTful APIs using Node.js and Express for internal analytics workflows.',
            'Containerized backend microservices and PostgreSQL databases with Docker for reliable deployments.'
          ]
        },
        {
          index: 1,
          role: 'Frontend Engineering Intern',
          bullets: [
            'Built responsive client interfaces using React and TypeScript.'
          ]
        }
      ],
      projects: [
        {
          index: 0,
          bullets: ['Engineered an automated multi-board job aggregator with ATS keyword matching in Node.js and SQLite.']
        },
        {
          index: 1,
          bullets: ['Designed and deployed a personal portfolio application using React.']
        }
      ],
      education: [
        {
          index: 0,
          degree: 'State Engineering Degree in Computer Science',
          highlights: ['Software Engineering Track']
        }
      ],
      changes: [
        'Translated French bullets and degree into English to match the job posting.',
        'Highlighted Node.js, PostgreSQL, and Docker deliverables aligned with Atlas Fintech.'
      ]
    }
  });

  const result = await generateTailoredResume({
    job,
    profile,
    language: 'en',
    template: 'jake-ats',
    llmCall: mockLlmCall
  });

  assert.equal(result.success, true);
  assert.equal(result.tailoringMetadata.mode, 'llm');
  assert.equal(result.tailoringMetadata.provider, 'groq');
  assert.equal(result.tailoringMetadata.changes.length, 2);

  // Immutable facts preserved from ground truth
  assert.equal(result.tailoredResumeJson.workExperience[0].company, 'SQLI Maroc');
  assert.equal(result.tailoredResumeJson.workExperience[0].startDate, '07/2025');
  assert.equal(result.tailoredResumeJson.education[0].institution, 'ENSA Oujda');

  // Translated English bullets applied cleanly without false mixed-language warning
  assert.ok(result.tailoredResumeJson.workExperience[0].bullets[0].includes('Architected modular RESTful APIs'));
  assert.equal(result.warnings.some(w => w.includes('remained in French')), false);
});

test('generateTailoredResume blocks hallucinated missing skills and fabricated KPI percentages from LLM', async () => {
  const job = {
    title: 'Cloud Backend Engineer',
    company: 'CloudCorp',
    description: 'Requires Node.js, Docker, Kubernetes, and GraphQL.',
    tags: ['Node.js', 'Docker', 'Kubernetes', 'GraphQL']
  };

  const profile = {
    full_name: 'Nabil El Amrani',
    structured_cv_json: JSON.stringify(BASE_STRUCTURED_CV)
  };

  // Candidate does NOT have Kubernetes or GraphQL, and had zero percentages in original CV
  const hallucinatingLlm = async () => ({
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    data: {
      headline: 'Cloud Backend Engineer',
      summary: 'Engineer skilled in Node.js, Docker, and Kubernetes.', // Kubernetes is missing!
      experienceOrder: [0, 1],
      projectOrder: [0, 1],
      workExperience: [
        {
          index: 0,
          role: 'Backend Intern',
          bullets: [
            'Deployed production clusters with Kubernetes and GraphQL schemas.', // Hallucinated skills!
            'Optimized Node.js APIs reducing latency by 75% across services.' // Hallucinated 75% metric!
          ]
        }
      ],
      projects: [],
      education: [],
      changes: ['Adapted summary and bullets.']
    }
  });

  const result = await generateTailoredResume({
    job,
    profile,
    language: 'en',
    llmCall: hallucinatingLlm
  });

  assert.equal(result.success, true);
  assert.equal(result.tailoringMetadata.mode, 'llm');

  // Summary containing hallucinated Kubernetes must be rejected and replaced with safe summary
  assert.equal(result.tailoredResumeJson.basics.summary.toLowerCase().includes('kubernetes'), false);

  // Hallucinated bullets must be rolled back to candidate's real bullets
  const sqliBullets = result.tailoredResumeJson.workExperience[0].bullets.join(' ');
  assert.equal(sqliBullets.toLowerCase().includes('kubernetes'), false);
  assert.equal(sqliBullets.toLowerCase().includes('graphql'), false);
  assert.equal(sqliBullets.includes('75%'), false);
  assert.ok(sqliBullets.includes('Node.js'));
  assert.ok(result.warnings.some(w => w.includes('Blocked unverified claim')));
});

test('generateTailoredResume falls back cleanly to deterministic engine when LLM returns null', async () => {
  const result = await generateTailoredResume({
    job: { title: 'Backend Developer', company: 'TechCo', tags: ['Node.js', 'Docker'] },
    profile: { full_name: 'Nabil El Amrani', structured_cv_json: JSON.stringify(BASE_STRUCTURED_CV) },
    language: 'en',
    llmCall: async () => null
  });

  assert.equal(result.success, true);
  assert.equal(result.tailoringMetadata.mode, 'deterministic');
  assert.equal(result.tailoringMetadata.provider, 'local-rule-engine');
  assert.ok(result.renderedHtml.includes('SQLI Maroc'));
});

test('tailorResumeWithLLM runs pass-2 repair when primary LLM leaves a project untranslated', async () => {
  let callCount = 0;
  const partialLlm = async () => {
    callCount++;
    if (callCount === 1) {
      return {
        provider: 'mwapi',
        model: 'claude-sonnet-4-6',
        data: {
          headline: 'Backend Node.js Engineer',
          summary: 'Software engineering graduate from ENSA Oujda experienced in Node.js and PostgreSQL.',
          experienceOrder: [0, 1],
          projectOrder: [0, 1],
          workExperience: [
            { index: 0, role: 'Backend Intern', bullets: ['Built REST APIs using Node.js and Express.'] },
            { index: 1, role: 'Frontend Intern', bullets: ['Developed UI components in React and TypeScript.'] }
          ],
          projects: [
            { index: 0, bullets: ['Engineered a job aggregation service in Node.js and SQLite.'] }
            // Intentionally omit project index 1 ('Site vitrine personnel.') so it stays French!
          ],
          education: [{ index: 0, degree: 'State Engineering Degree in Computer Science', highlights: ['Software Engineering'] }],
          changes: ['Adapted to English target role.']
        }
      };
    }
    return {
      provider: 'mwapi',
      model: 'claude-sonnet-4-6',
      data: { translations: { '0': 'Built and deployed a personal portfolio web application.' } }
    };
  };

  const customCv = JSON.parse(JSON.stringify(BASE_STRUCTURED_CV));
  customCv.projects[1].bullets = ['Développement et mise en ligne d’un site vitrine personnel avec React.'];

  const result = await generateTailoredResume({
    job: { title: 'Backend Engineer', company: 'TechCo', description: 'Node.js, PostgreSQL, Docker' },
    profile: { full_name: 'Nabil El Amrani', structured_cv_json: JSON.stringify(customCv) },
    language: 'en',
    regenerate: true,
    llmCall: partialLlm
  });

  assert.equal(callCount, 2);
  assert.equal(result.warnings.some(w => w.includes('remained in French')), false);
  assert.ok(result.tailoredResumeJson.projects[1].bullets[0].includes('personal portfolio'));
});

test('mergeValidatedTailoring accepts valid LLM output with >6 changes notes instead of discarding it', async () => {
  const verboseChangesLlm = async () => ({
    provider: 'mwapi',
    model: 'claude-sonnet-4-6',
    data: {
      headline: 'Développeur Backend Node.js',
      summary: 'Élève-ingénieur ENSA Oujda spécialisé en Node.js et PostgreSQL, prêt pour un stage backend.',
      experienceOrder: [0, 1],
      projectOrder: [0, 1],
      workExperience: [
        { index: 0, role: 'Stagiaire Backend', bullets: ['Développement d’APIs REST avec Node.js et Express.'] },
        { index: 1, role: 'Stagiaire Frontend', bullets: ['Création d’interfaces réactives avec React et TypeScript.'] }
      ],
      projects: [
        { index: 0, bullets: ['Conception d’un agrégateur d’offres avec Node.js et SQLite.'] },
        { index: 1, bullets: ['Développement d’un site portfolio personnel.'] }
      ],
      education: [{ index: 0, degree: 'Diplôme d’Ingénieur d’État en Informatique', highlights: ['Génie logiciel', ''] }],
      changes: [
        'Note 1: titre ciblé',
        'Note 2: résumé en français',
        'Note 3: expérience SQLI traduite',
        'Note 4: expérience Capgemini traduite',
        'Note 5: projet JobRadar adapté',
        'Note 6: projet portfolio traduit',
        'Note 7: diplôme traduit',
        'Note 8: mots-clés backend priorisés'
      ]
    }
  });

  const result = await generateTailoredResume({
    job: { title: 'Développeur Backend Stage', company: 'TechCo', description: 'Stage Node.js PostgreSQL à Casablanca.' },
    profile: { full_name: 'Nabil El Amrani', structured_cv_json: JSON.stringify(BASE_STRUCTURED_CV) },
    language: 'fr',
    regenerate: true,
    llmCall: verboseChangesLlm
  });

  assert.equal(result.tailoringMetadata.mode, 'llm');
  assert.equal(result.tailoringMetadata.provider, 'mwapi');
  assert.equal(result.tailoringMetadata.model, 'claude-sonnet-4-6');
  assert.equal(result.tailoringMetadata.changes.length, 6);
  assert.equal(result.tailoredResumeJson.education[0].degree, 'Diplôme d’Ingénieur d’État en Informatique');
});

test('ATS Keyword Booster injects user-approved keywords into Skills and Project descriptions reaching 100% keywordScore', async () => {
  const job = {
    title: 'Full-Stack Cloud Engineer',
    company: 'Atlas Cloud',
    location: 'Casablanca, Morocco',
    description: 'Looking for Node.js, PostgreSQL, Docker, Kubernetes, and GraphQL experience.',
    tags: ['Node.js', 'PostgreSQL', 'Docker', 'Kubernetes', 'GraphQL']
  };
  const profile = {
    full_name: 'Nabil El Amrani',
    structured_cv_json: JSON.stringify(BASE_STRUCTURED_CV)
  };

  // 1. Offline / fallback weaving (skills_and_projects) guarantees keywords appear in Skills + Project description & tech stack
  const boostedOffline = await generateTailoredResume({
    job,
    profile,
    language: 'en',
    boostKeywords: ['Kubernetes', 'GraphQL'],
    boostMode: 'skills_and_projects',
    regenerate: true,
    llmCall: async () => null
  });

  assert.equal(boostedOffline.atsAnalysis.keywordScore, 100);
  assert.deepEqual(boostedOffline.atsAnalysis.missingKeywords, []);
  assert.ok(boostedOffline.atsAnalysis.injectedKeywords.includes('Kubernetes'));
  assert.ok(boostedOffline.atsAnalysis.injectedKeywords.includes('GraphQL'));
  assert.ok(boostedOffline.tailoredResumeJson.skills.cloudDevOps.includes('Kubernetes'));
  assert.ok(boostedOffline.tailoredResumeJson.skills.frameworks.includes('GraphQL'));

  const projText = boostedOffline.tailoredResumeJson.projects
    .flatMap(p => [...(p.technologies || []), ...(p.bullets || [])])
    .join(' ');
  assert.ok(projText.includes('Kubernetes'), 'Kubernetes should be woven into project description/stack');
  assert.ok(projText.includes('GraphQL'), 'GraphQL should be woven into project description/stack');

  // 2. skills_only mode injects into Skills matrix without altering project bullets
  const skillsOnly = await generateTailoredResume({
    job,
    profile,
    language: 'en',
    boostKeywords: ['Kubernetes'],
    boostMode: 'skills_only',
    regenerate: true,
    llmCall: async () => null
  });
  assert.ok(skillsOnly.tailoredResumeJson.skills.cloudDevOps.includes('Kubernetes'));
  const skillsOnlyProjText = skillsOnly.tailoredResumeJson.projects
    .flatMap(p => [...(p.technologies || []), ...(p.bullets || [])])
    .join(' ');
  assert.ok(!skillsOnlyProjText.includes('Kubernetes'), 'skills_only must not alter project bullets');
});

test('customProjects prepends targeted fitting project at top of Projects and merges its technologies into Skills (100% ATS)', async () => {
  const { suggestFittingProject } = require('../src/services/aiService');

  const job = {
    title: 'Cloud & DevOps Intern',
    company: 'Atlas Cloud',
    location: 'Casablanca, Morocco',
    description: 'Looking for Kubernetes, Terraform, Prometheus, and Docker skills.',
    tags: ['Kubernetes', 'Terraform', 'Prometheus', 'Docker']
  };

  // 1. Suggest fitting project offline fallback
  const suggested = await suggestFittingProject({
    job,
    missingKeywords: ['Kubernetes', 'Terraform', 'Prometheus'],
    language: 'fr',
    llmCall: async () => null
  });
  assert.equal(suggested.success, true);
  assert.ok(suggested.project.name.length > 3);
  assert.ok(suggested.project.technologies.includes('Kubernetes'));
  assert.ok(suggested.project.bullets.length >= 2);
  assert.ok(suggested.project.buildTip.length > 10);

  // 2. Also handles accessible Remote MA non-dev role cleanly
  const supportSuggested = await suggestFittingProject({
    job: { title: 'Customer Support Specialist (Remote)', company: 'HelpDeskCo', tags: ['Zendesk', 'CRM'] },
    missingKeywords: ['Zendesk', 'CRM'],
    language: 'en',
    llmCall: async () => null
  });
  assert.equal(supportSuggested.success, true);
  assert.ok(supportSuggested.project.name.toLowerCase().includes('support'));

  // 3. Inject suggested project via customProjects into generateTailoredResume
  const profile = {
    full_name: 'Nabil El Amrani',
    structured_cv_json: JSON.stringify(BASE_STRUCTURED_CV)
  };
  const tailored = await generateTailoredResume({
    job,
    profile,
    language: 'fr',
    customProjects: [suggested.project],
    regenerate: true,
    llmCall: async () => null
  });

  assert.equal(tailored.tailoredResumeJson.projects[0].name, suggested.project.name);
  assert.equal(tailored.atsAnalysis.keywordScore, 100);
  assert.deepEqual(tailored.atsAnalysis.missingKeywords, []);
  assert.ok(tailored.tailoredResumeJson.skills.cloudDevOps.includes('Kubernetes'));
  assert.ok(tailored.tailoredResumeJson.skills.cloudDevOps.includes('Terraform'));
  assert.ok(tailored.renderedHtml.includes('Kubernetes Production Lab'));
});

test('autoFitOpportunity mode automatically adds missing keywords + fitting project at #1 in a single call and keeps 1-page project cap', async () => {
  const resumeWith3Projects = {
    ...BASE_STRUCTURED_CV,
    projects: [
      ...BASE_STRUCTURED_CV.projects,
      { name: 'MiniShell', technologies: ['C'], bullets: ['Implemented a Unix shell in C.'] }
    ]
  };
  const job = {
    title: 'Technical Support Specialist',
    company: 'Elation Health',
    location: 'Anywhere in the World',
    description: 'Support SaaS users via Zendesk and Live Chat, track bugs in Jira, and write SQL queries.',
    tags: ['Zendesk', 'Jira', 'SaaS', 'SQL', 'Customer Support']
  };
  const res = await generateTailoredResume({
    job,
    profile: { full_name: 'Nabil El Amrani', structured_cv_json: JSON.stringify(resumeWith3Projects) },
    language: 'en',
    autoFitOpportunity: true,
    replaceLeastRelevantProject: true,
    regenerate: true,
    llmCall: async () => null
  });

  assert.equal(res.atsAnalysis.keywordScore, 100);
  assert.deepEqual(res.atsAnalysis.missingKeywords, []);
  assert.ok(res.tailoringMetadata.generatedFitProject && res.tailoringMetadata.generatedFitProject.name);
  assert.equal(res.tailoredResumeJson.projects[0].name, res.tailoringMetadata.generatedFitProject.name);
  assert.equal(res.tailoredResumeJson.projects.length, 3, 'Should replace least-relevant project to stay 1-page');
  assert.ok(res.tailoredResumeJson.skills.cloudDevOps.includes('Zendesk'));
  assert.ok(res.tailoredResumeJson.skills.cloudDevOps.includes('Jira'));
});
