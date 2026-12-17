const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { generateAIPitch } = require('../src/services/aiService');
const { getCustomProviders, addCustomProvider, removeCustomProvider, toggleCustomProvider } = require('../src/services/customProvidersService');
const { broadcastJobAlert } = require('../src/services/notificationService');

describe('Task 10: AI Services & Custom Providers Unit Tests', () => {
  it('generateAIPitch creates French cover letter when French is requested', async () => {
    const pitch = await generateAIPitch({
      job: { title: 'Ingénieur DevOps', company: 'Maroc Cloud', location: 'Casablanca' },
      profile: { full_name: 'Amine Ben', title: 'Élève Ingénieur', location: 'Rabat', skills_json: '["Docker","Kubernetes"]' },
      language: 'French'
    });

    assert.equal(pitch.success, true);
    assert.ok(pitch.coverLetter.includes('Madame, Monsieur'));
    assert.ok(pitch.coverLetter.includes('Maroc Cloud'));
    assert.ok(pitch.linkedinNote);
    assert.ok(pitch.coldEmail);
    assert.ok(Array.isArray(pitch.cvTips));
  });

  it('generateAIPitch creates English cover letter with custom notes', async () => {
    const pitch = await generateAIPitch({
      job: { title: 'Backend Developer', company: 'Global Tech', location: 'Remote' },
      profile: { full_name: 'Sara Kadiri', title: 'Backend Engineer', location: 'Morocco', skills_json: '["Go","PostgreSQL"]' },
      language: 'English',
      customNotes: 'Focused on high throughput microservices'
    });

    assert.equal(pitch.success, true);
    assert.ok(pitch.coverLetter.includes('Global Tech'));
    assert.ok(pitch.coverLetter.includes('Sara Kadiri'));
    assert.ok(pitch.coverLetter.includes('Focused on high throughput microservices'));
  });

  it('generateAIPitch grounds coverLetter and coldEmail in real structured CV facts without placeholders', async () => {
    const structured = {
      basics: {
        fullName: 'Nabil Baghoughi',
        headline: 'Full-Stack Developer',
        email: 'nabil@example.ma',
        phone: '+212 612-000111',
        location: 'Oujda, Morocco',
        links: { github: 'https://github.com/Nabil-777' }
      },
      education: [{ institution: '1337 Coding School', degree: 'Software Architecture', startDate: '2022', endDate: '2025' }],
      workExperience: [{ company: 'Ark-x Talent Factory', role: 'Stagiaire Full-Stack', technologies: ['React', 'Node.js', 'Docker'], bullets: ['Built REST APIs and containerized microservices.'] }],
      projects: [{ name: 'Transcendence', technologies: ['Django REST', 'PostgreSQL', 'Docker'], bullets: ['Real-time platform.'] }],
      skills: { frameworks: ['React', 'Node.js'], cloudDevOps: ['Docker'] }
    };

    const pitch = await generateAIPitch({
      job: { title: 'Stagiaire Développeur Full-Stack', company: 'Capgemini Maroc', location: 'Casablanca', description: 'React Node.js Docker' },
      profile: { full_name: 'Nabil Baghoughi', structured_cv_json: JSON.stringify(structured), skills_json: '["React","Node.js","Docker"]' },
      language: 'French'
    });

    assert.equal(pitch.success, true);
    assert.ok(pitch.coverLetter.includes('Ark-x Talent Factory'));
    assert.ok(pitch.coverLetter.includes('Transcendence'));
    assert.ok(pitch.coldEmail.includes('+212 612-000111'));
    assert.equal(pitch.coldEmail.includes('[Votre Numéro]'), false);
    assert.equal(pitch.coldEmail.includes('—'), false);
    assert.equal(pitch.coldEmail.includes('Je me permets'), false);
  });

  it('generateAIPitch strips AI em-dash tells and preserves tone selection on LLM output', async () => {
    const pitch = await generateAIPitch({
      job: { title: 'Next.js Developer', company: 'Inwi', description: 'Next.js TypeScript' },
      profile: { full_name: 'Nabil Baghoughi', skills_json: '["Next.js","TypeScript"]' },
      language: 'French',
      tone: 'direct',
      llmCall: async () => ({
        provider: 'mwapi',
        model: 'claude-sonnet-4-6',
        data: {
          coverLetter: 'Madame, Monsieur,\n\nVoici mon parcours — simple et direct.',
          coldEmail: 'Objet : Poste Next.js — Nabil\n\nBonjour,\n\nTest [Votre Numéro] email.',
          linkedinNote: 'Bonjour — ravi de connecter.',
          cvTips: ['Tip 1']
        }
      })
    });

    assert.equal(pitch.tone, 'direct');
    assert.equal(pitch.provider, 'mwapi');
    assert.equal(pitch.coldEmail.includes('—'), false);
    assert.equal(pitch.coldEmail.includes('[Votre Numéro]'), false);
    assert.equal(pitch.coverLetter.includes('—'), false);
  });

  it('generateAIPitch proactively bridges missing skills with transferable equivalents & fast adaptability in FR and EN', async () => {
    const structured = {
      basics: {
        fullName: 'Nabil Baghoughi',
        headline: 'Full-Stack Developer',
        email: 'nabil@example.ma',
        phone: '+212 600-000000',
        location: 'Oujda, Morocco',
        links: { github: 'https://github.com/Nabil-777' }
      },
      education: [{ institution: '1337 Coding School (42 Network)', degree: 'Software Engineering', startDate: '2022', endDate: '2025' }],
      workExperience: [{ company: 'ADS', role: 'Full-Stack Developer Intern', technologies: ['Next.js', 'NestJS', 'TypeScript', 'PostgreSQL', 'Docker'], bullets: ['Built billing platform with Keycloak RBAC.'] }],
      projects: [{ name: 'Transcendence', technologies: ['TypeScript', 'Docker', 'PostgreSQL'], bullets: ['Real-time platform.'] }],
      skills: { languages: ['TypeScript', 'Java', 'C++'], frameworks: ['Next.js', 'NestJS', 'React'], cloudDevOps: ['Docker', 'NGINX'], databases: ['PostgreSQL'] }
    };

    const jobWithGaps = {
      title: 'Développeur Full-Stack Java / Angular (Stage PFE)',
      company: 'Capgemini Maroc',
      location: 'Casablanca',
      mustHaveSkills: ['Spring Boot', 'Kubernetes', 'Angular'],
      description: 'Microservices backend Java Spring Boot, Angular frontend, Kubernetes on AWS, PostgreSQL and Docker.'
    };

    const frPitch = await generateAIPitch({
      job: jobWithGaps,
      profile: { full_name: 'Nabil Baghoughi', structured_cv_json: JSON.stringify(structured), skills_json: '["Next.js","NestJS","TypeScript","React","PostgreSQL","Docker"]' },
      language: 'French',
      tone: 'natural',
      addressGaps: true,
      customNotes: 'Disponible immédiatement pour un stage PFE de 6 mois'
    });

    assert.equal(frPitch.success, true);
    assert.equal(frPitch.addressGaps, true);
    assert.ok(frPitch.bridgedSkills.includes('Spring Boot'));
    assert.ok(frPitch.bridgedSkills.includes('Kubernetes'));
    assert.ok(frPitch.bridgedSkills.includes('Angular'));
    // Round-robin anchor skills cover backend + devops + frontend
    assert.ok(frPitch.anchorSkills.length >= 2);
    assert.ok(frPitch.coldEmail.includes('Spring Boot'));
    assert.ok(frPitch.coldEmail.includes('1337'));
    assert.ok(frPitch.coldEmail.includes('Disponible immédiatement pour un stage PFE de 6 mois'));
    assert.ok(frPitch.coldEmailMeta && frPitch.coldEmailMeta.subject.length > 5);
    assert.ok(frPitch.coldEmailMeta.wordCount > 40 && frPitch.coldEmailMeta.wordCount < 210);
    // No casual slang or AI clichés
    assert.equal(/ça colle|jeter un oeil|Je me permets|—/i.test(frPitch.coldEmail), false);

    // Also verify EN gap bridge + addressGaps=false toggle
    const enPitch = await generateAIPitch({
      job: {
        title: 'Junior Technical Support Engineer (Remote EMEA)',
        company: 'LinearFlow SaaS',
        location: 'Remote',
        description: 'Troubleshoot REST API, OAuth2, SQL, Zendesk, Jira.'
      },
      profile: { full_name: 'Nabil Baghoughi', structured_cv_json: JSON.stringify(structured), skills_json: '["REST API","OAuth2","SQL","Next.js","NestJS"]' },
      language: 'English',
      tone: 'direct',
      addressGaps: true
    });
    assert.ok(enPitch.bridgedSkills.includes('Zendesk') || enPitch.bridgedSkills.includes('Jira'));
    assert.ok(/Zendesk|Jira/i.test(enPitch.coldEmail));
    assert.equal(/built Transcendence, using Technical Support/i.test(enPitch.coldEmail), false);

    const noGapPitch = await generateAIPitch({
      job: jobWithGaps,
      profile: { full_name: 'Nabil Baghoughi', structured_cv_json: JSON.stringify(structured), skills_json: '["Next.js","NestJS","TypeScript","React","PostgreSQL","Docker"]' },
      language: 'French',
      addressGaps: false
    });
    assert.equal(noGapPitch.addressGaps, false);
    assert.deepEqual(noGapPitch.bridgedSkills, []);
  });

  it('customProvidersService CRUD operations', () => {
    const testProv = {
      name: 'Unit Test RSS Provider',
      url: 'https://news.ycombinator.com/jobsrss',
      type: 'rss',
      category: 'tech'
    };

    const added = addCustomProvider(testProv);
    assert.ok(added.id);
    assert.equal(added.name, testProv.name);

    const all = getCustomProviders();
    assert.ok(all.some(p => p.id === added.id));

    const toggled = toggleCustomProvider(added.id);
    assert.ok(toggled);
    assert.equal(toggled.enabled, 0);

    const deleted = removeCustomProvider(added.id);
    assert.equal(deleted, true);

    const afterDelete = getCustomProviders();
    assert.ok(!afterDelete.some(p => p.id === added.id));
  });

  it('notificationService broadcastJobAlert handles notifications gracefully', () => {
    assert.doesNotThrow(() => {
      broadcastJobAlert({
        title: 'Stage PFE IA',
        company: 'Oracle Labs',
        matchScore: 92
      });
    });
  });
});
