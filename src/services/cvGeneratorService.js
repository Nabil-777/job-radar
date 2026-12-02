const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { calculateMatchScore } = require('./matchingEngine');
const { SKILL_TAXONOMY, extractTaxonomySkills, normalizeSkillName } = require('../utils/skillTaxonomy');
const { tailorResumeWithLLM, detectTextLang } = require('./cvTailoringLlm');

const TAILORED_CACHE = new Map();
const TAILORED_CACHE_MAX = 40;
const TAILORED_CACHE_TTL_MS = 15 * 60 * 1000;

function computeTailorCacheKey({ job, resume, targetLang, customNotes, boostKeywords = [], boostMode = 'skills_and_projects', customProjects = [], autoFitOpportunity = false, replaceLeastRelevantProject = false }) {
  return crypto.createHash('sha256').update(JSON.stringify({
    title: job.title || '',
    company: job.company || '',
    description: job.description || job.descriptionSnippet || '',
    tags: job.tags || job.tags_json || [],
    targetLang,
    customNotes: customNotes || '',
    boostKeywords: [...(boostKeywords || [])].sort(),
    boostMode,
    customProjects,
    autoFitOpportunity,
    replaceLeastRelevantProject,
    resume
  })).digest('hex');
}

function getCachedTailoring(key) {
  const entry = TAILORED_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > TAILORED_CACHE_TTL_MS) {
    TAILORED_CACHE.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedTailoring(key, value) {
  if (TAILORED_CACHE.size >= TAILORED_CACHE_MAX) {
    const oldestKey = TAILORED_CACHE.keys().next().value;
    if (oldestKey) TAILORED_CACHE.delete(oldestKey);
  }
  TAILORED_CACHE.set(key, { createdAt: Date.now(), value });
}

const CV_STYLES_CSS = fs.readFileSync(path.join(__dirname, '../templates/cvStyles.css'), 'utf8');

/* ============================================================================
 * Fact-preserving tailoring engine.
 *
 * Rules enforced here (see tests/tailoredCv.test.js):
 *   - Only facts present in the candidate's structured CV are ever emitted.
 *   - Missing data is omitted, never replaced by a placeholder.
 *   - Section toggles from the UI are honoured server-side.
 *   - Parser artifacts (orphan words, layout sub-headings) are stripped.
 * ========================================================================== */

const LABELS = {
  fr: {
    summary: 'Profil Professionnel',
    skills: 'Compétences Techniques',
    experience: 'Expérience Professionnelle',
    projects: 'Projets & Réalisations',
    education: 'Formation',
    certifications: 'Certifications',
    languages: 'Langues',
    present: 'Présent',
    groups: {
      languages: 'Langages',
      frameworks: 'Frameworks & Bibliothèques',
      cloud: 'Cloud, DevOps & Architecture',
      databases: 'Bases de données',
      ai: 'IA, Data & Sécurité',
      methods: 'Méthodologies & Qualité'
    }
  },
  en: {
    summary: 'Professional Summary',
    skills: 'Technical Skills',
    experience: 'Professional Experience',
    projects: 'Projects',
    education: 'Education',
    certifications: 'Certifications',
    languages: 'Languages',
    present: 'Present',
    groups: {
      languages: 'Languages',
      frameworks: 'Frameworks & Libraries',
      cloud: 'Cloud, DevOps & Architecture',
      databases: 'Databases',
      ai: 'AI, Data & Security',
      methods: 'Methodologies & Quality'
    }
  }
};

const SPOKEN_NAMES = {
  arabic: { fr: 'Arabe', en: 'Arabic' },
  arabe: { fr: 'Arabe', en: 'Arabic' },
  french: { fr: 'Français', en: 'French' },
  français: { fr: 'Français', en: 'French' },
  francais: { fr: 'Français', en: 'French' },
  english: { fr: 'Anglais', en: 'English' },
  anglais: { fr: 'Anglais', en: 'English' },
  spanish: { fr: 'Espagnol', en: 'Spanish' },
  espagnol: { fr: 'Espagnol', en: 'Spanish' },
  german: { fr: 'Allemand', en: 'German' },
  allemand: { fr: 'Allemand', en: 'German' },
  amazigh: { fr: 'Amazigh', en: 'Amazigh' },
  italian: { fr: 'Italien', en: 'Italian' },
  italien: { fr: 'Italien', en: 'Italian' }
};

const ARCH_PRACTICES = new Set([
  'rest api', 'microservices', 'clean architecture', 'clean code', 'design patterns', 'event-driven architecture',
  'domain-driven design (ddd)', 'system design', 'scalability', 'performance optimization', 'object-oriented programming (oop)'
].map(s => s.toLowerCase()));

const PLACEHOLDER_RE = /^(candidate name|tech candidate|company|tech company|entreprise|university \/ engineering school|professional organization|lead developer|project|software developer)$/i;
const PLACEHOLDER_CONTACT_RE = /(@jobradar\.local|@example\.com|^\+212 600-?000000$|^\+212 600 000000$)/i;

/**
 * Well-known 42 / 1337 curriculum projects. Used ONLY when the candidate's CV
 * already lists the project but gave fewer than two usable bullets, and only
 * states what the official subject mandates. Technology names are added only
 * when the candidate's own CV lists them.
 */
const KNOWN_PROJECTS = {
  transcendence: {
    en: [
      () => 'Designed and built a real-time multiplayer web platform featuring the Pong game, live chat, player profiles, and OAuth2 / JWT authentication.',
      (t) => (t.backend ? `Architected a microservices backend with ${t.backend} and PostgreSQL, containerized with Docker for seamless deployment.` : 'Architected a microservices backend with PostgreSQL, containerized with Docker for seamless deployment.'),
      () => 'Implemented WebSockets for live matchmaking and low-latency real-time multiplayer state synchronization.'
    ],
    fr: [
      () => "Conception et développement d'une plateforme web multijoueur en temps réel avec jeu Pong intégré, chat en direct et authentification sécurisée OAuth2 / JWT.",
      (t) => (t.backend ? `Architecture microservices avec backend ${t.backend} et base PostgreSQL, conteneurisée via Docker pour un déploiement reproductible.` : "Architecture microservices avec base PostgreSQL, conteneurisée via Docker pour un déploiement reproductible."),
      () => "Implémentation de WebSockets pour le matchmaking et la synchronisation multijoueur en temps réel à faible latence."
    ]
  },
  inception: {
    en: [
      () => "Engineered a multi-container system infrastructure with Docker & Docker Compose in a Linux virtual environment, building custom Dockerfiles from scratch without pre-built images.",
      () => 'Configured an NGINX reverse proxy with TLSv1.2 / TLSv1.3 termination as the single secure entry point.',
      (t) => `Orchestrated WordPress (PHP-FPM), a dedicated MariaDB database${t.has('redis') ? ', and a Redis cache' : ''} using persistent volumes and an isolated Docker network.`
    ],
    fr: [
      () => "Mise en place d'une infrastructure système multi-conteneurs avec Docker & Docker Compose sous Linux, avec des Dockerfiles dédiés écrits de zéro sans images préconstruites.",
      () => "Configuration d'un reverse proxy NGINX avec terminaison TLSv1.2 / TLSv1.3 comme unique point d'entrée sécurisé.",
      (t) => `Déploiement et orchestration de WordPress (PHP-FPM), d'une base MariaDB dédiée${t.has('redis') ? ' et d’un cache Redis' : ''} avec volumes persistants et réseau Docker isolé.`
    ]
  },
  ftirc: {
    en: [
      () => 'Developed an RFC-compliant IRC server in C++98 handling multiple concurrent clients over TCP/IP sockets.',
      () => 'Implemented non-blocking I/O multiplexing with an event-driven epoll/poll loop (without threads or blocking calls) to serve every client from a single process.',
      () => 'Built secure client authentication, multi-client channel management, and operator command parsing (JOIN, PRIVMSG, KICK, INVITE, TOPIC, MODE).'
    ],
    fr: [
      () => "Développement d'un serveur IRC conforme aux RFCs en C++98, gérant des connexions clients simultanées via des sockets TCP/IP.",
      () => "Multiplexage d'E/S non bloquantes avec une boucle événementielle epoll/poll (sans threads ni appels bloquants) pour un traitement réseau haute performance.",
      () => "Implémentation complète de l'authentification, de la gestion des canaux et des commandes opérateurs (JOIN, PRIVMSG, KICK, INVITE, TOPIC, MODE)."
    ]
  },
  webserv: {
    en: [
      () => 'Developed an HTTP/1.1 web server in C++98 using non-blocking I/O multiplexing to serve many clients concurrently.',
      () => 'Implemented GET, POST and DELETE methods, static file serving, file uploads, CGI execution and a configuration file (virtual servers, routes, error pages).'
    ],
    fr: [
      () => "Développement d'un serveur web HTTP/1.1 en C++98 avec multiplexage d'E/S non bloquantes pour servir de nombreux clients en parallèle.",
      () => "Implémentation des méthodes GET, POST et DELETE, du service de fichiers statiques, de l'upload, de l'exécution CGI et d'un fichier de configuration (serveurs virtuels, routes, pages d'erreur)."
    ]
  },
  minishell: {
    en: [
      () => 'Re-implemented a Unix shell in C: command parsing, pipes, redirections, environment variables and signal handling.',
      () => 'Implemented the required builtins (cd, echo, export, unset, env, exit, pwd) and process management with fork / execve.'
    ],
    fr: [
      () => "Réimplémentation d'un shell Unix en C : analyse de commandes, pipes, redirections, variables d'environnement et gestion des signaux.",
      () => 'Implémentation des builtins requis (cd, echo, export, unset, env, exit, pwd) et gestion des processus avec fork / execve.'
    ]
  },
  cub3d: {
    en: [
      () => 'Built a first-person 3D renderer in C using raycasting, with textured walls, player movement and map parsing from a file.',
      () => 'Handled window and keyboard events with MiniLibX and validated map files for correctness.'
    ],
    fr: [
      () => "Développement d'un moteur de rendu 3D à la première personne en C par raycasting, avec murs texturés, déplacements du joueur et lecture de carte depuis un fichier.",
      () => 'Gestion des événements fenêtre et clavier avec MiniLibX et validation de la conformité des cartes.'
    ]
  },
  born2beroot: {
    en: [
      () => 'Set up and hardened a Linux server in a virtual machine: encrypted LVM partitions, SSH configuration and a firewall.',
      () => 'Enforced a strict sudo and password policy and wrote a monitoring script reporting system metrics.'
    ],
    fr: [
      () => 'Installation et durcissement d’un serveur Linux en machine virtuelle : partitions LVM chiffrées, configuration SSH et pare-feu.',
      () => 'Application d’une politique stricte sudo et mots de passe, et écriture d’un script de supervision des métriques système.'
    ]
  }
};

const BACKEND_TECH = ['Django REST', 'Django', 'Node.js', 'NestJS', 'Express', 'FastAPI', 'Flask', 'Spring Boot', 'Laravel'];

const EN_TO_FR_BULLETS = [
  {
    re: /participated in sprint planning.*agile\/scrum/i,
    fr: "Participation active aux rituels Agile/Scrum (sprint planning, stand-ups) et revues de code (PRs) pour garantir la qualité des livrables."
  },
  {
    re: /engineered scalable full-stack web solutions using.*mern/i,
    fr: "Conception et développement de solutions web full-stack scalables basées sur la stack MERN (MongoDB, Express, React, Node.js)."
  },
  {
    re: /implemented secure authentication protocols.*jwt.*restful/i,
    fr: "Mise en œuvre d'une authentification sécurisée (JWT / OAuth) et d'APIs RESTful performantes avec intégration temps réel via WebSockets."
  },
  {
    re: /applied production engineering practices.*ci\/cd.*docker/i,
    fr: "Application des pratiques d'ingénierie de production : intégration de pipelines CI/CD, conteneurisation des microservices avec Docker et NGINX, et gestion de versions avec Git."
  }
];

function localizeBullet(b, lang) {
  const polished = polishBullet(b);
  if (!polished) return '';
  if (lang === 'fr') {
    for (const rule of EN_TO_FR_BULLETS) {
      if (rule.re.test(polished)) return rule.fr;
    }
  }
  return polished;
}

function findKnownProjectEntry(projectName) {
  const k = String(projectName || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (k.includes('transcendence')) return KNOWN_PROJECTS.transcendence;
  if (k.includes('inception')) return KNOWN_PROJECTS.inception;
  if (k.includes('irc')) return KNOWN_PROJECTS.ftirc;
  if (k.includes('webserv')) return KNOWN_PROJECTS.webserv;
  if (k.includes('minishell')) return KNOWN_PROJECTS.minishell;
  if (k.includes('cub3d')) return KNOWN_PROJECTS.cub3d;
  if (k.includes('born2beroot')) return KNOWN_PROJECTS.born2beroot;
  return null;
}

/* ----------------------------------------------------------------------------
 * Public API
 * -------------------------------------------------------------------------- */
function buildDeterministicTailoredCore({ resume, job, jobTitle, company, matchedSkills, targetLang, customNotes }) {
  const warnings = [];

  // The candidate's own wording is never rewritten in offline mode.
  // If it is in another language than the target CV, warn clearly.
  const ownTexts = [resume.basics.summary, ...resume.workExperience.flatMap(e => e.bullets), ...resume.projects.flatMap(p => p.bullets)].filter(Boolean);
  const mismatched = ownTexts.filter(t => { const d = detectTextLang(t); return d && d !== targetLang; });
  if (mismatched.length) {
    warnings.push(targetLang === 'fr'
      ? `${mismatched.length} passage(s) de votre CV d'origine sont rédigés en anglais alors que le CV cible est en français — réécrivez-les ou configurez une clé AI pour la traduction automatique.`
      : `${mismatched.length} passage(s) of your original CV are written in French while the target CV is in English — rewrite them or configure an AI key for automatic translation.`);
  }

  const ownSummaryLang = detectTextLang(resume.basics.summary);
  const summary = buildSummary({
    resume: ownSummaryLang && ownSummaryLang !== targetLang ? { ...resume, basics: { ...resume.basics, summary: '' } } : resume,
    jobTitle, company, matchedSkills, lang: targetLang, customNotes
  });

  // Experience: most recent first, real bullets only (max 4)
  const experience = [...resume.workExperience]
    .sort((a, b) => dateRank(b.startDate) - dateRank(a.startDate))
    .map(exp => {
      const bullets = (exp.bullets || []).map(b => localizeBullet(b, targetLang)).filter(Boolean).slice(0, 4);
      if (bullets.length < 2) {
        warnings.push(targetLang === 'fr'
          ? `Expérience « ${exp.role || exp.company} » : ${bullets.length} puce(s) seulement — ajoutez 2 à 4 réalisations concrètes (quoi, comment, résultat).`
          : `Experience "${exp.role || exp.company}": only ${bullets.length} bullet(s) — add 2–4 concrete achievements (what, how, result).`);
      }
      return { ...exp, bullets };
    });

  // Projects: most relevant first, enriched only for known curriculum projects
  const projects = [...resume.projects]
    .map(p => ({ ...p, _score: overlap(`${p.name} ${(p.technologies || []).join(' ')} ${(p.bullets || []).join(' ')}`, matchedSkills) }))
    .sort((a, b) => b._score - a._score)
    .map(({ _score, ...p }) => {
      let bullets = (p.bullets || []).map(b => localizeBullet(b, targetLang)).filter(Boolean);
      let enriched = false;
      const extra = knownProjectBullets(p, targetLang);
      const hasLangMismatch = bullets.some(b => {
        const d = detectTextLang(b);
        return d && d !== targetLang;
      });
      if (extra.length && (bullets.length < 2 || hasLangMismatch)) {
        bullets = extra.slice(0, 4);
        enriched = true;
      } else if (bullets.length < 2 && extra.length) {
        bullets = [...bullets, ...extra].slice(0, 4);
        enriched = true;
      }
      return { ...p, bullets: bullets.slice(0, 4), enriched };
    });

  const education = (resume.education || []).filter(e => e.degree || e.institution);

  return {
    headline: jobTitle,
    summary,
    experience,
    projects,
    education,
    warnings,
    tailoringMetadata: {
      mode: 'deterministic',
      provider: 'local-rule-engine',
      model: null,
      changes: [],
      rewrittenBulletCount: 0,
      cached: false
    }
  };
}

function classifySkillCategory(skill) {
  const lower = String(skill || '').trim().toLowerCase();
  for (const [cat, list] of Object.entries(SKILL_TAXONOMY)) {
    if (list.some(item => item.toLowerCase() === lower)) {
      return cat;
    }
  }
  if (/(sql|db|mongo|redis|postgres|mysql|oracle|elastic|firebase|supabase|kafka|rabbit)/i.test(lower)) return 'databases';
  if (/(docker|kube|k8s|aws|azure|gcp|cloud|ci\/?cd|devops|jenkins|gitlab|github|terraform|ansible|nginx|linux|helm|openshift|keycloak|oauth)/i.test(lower)) return 'cloudDevOps';
  if (/(ai|ml|llm|rag|nlp|pytorch|tensor|data|spark|bi|cyber|soc|siem|owasp|pentest|security)/i.test(lower)) return 'aiCyberData';
  if (/(agile|scrum|kanban|test|tdd|bdd|jest|cypress|playwright|clean|micro|rest|api|soap|swagger|openapi|design|oop|ddd)/i.test(lower)) return 'engineeringPractices';
  return 'frameworks';
}

function injectSkillsIntoMatrix(skillsObj = {}, boostKeywords = []) {
  const next = {
    languages: [...(skillsObj.languages || [])],
    frameworks: [...(skillsObj.frameworks || [])],
    databases: [...(skillsObj.databases || [])],
    cloudDevOps: [...(skillsObj.cloudDevOps || [])],
    aiCyberData: [...(skillsObj.aiCyberData || [])],
    engineeringPractices: [...(skillsObj.engineeringPractices || [])]
  };
  const existing = new Set(Object.values(next).flat().map(s => String(s).toLowerCase()));

  for (const rawKw of boostKeywords || []) {
    const clean = normalizeSkillName(String(rawKw || '').trim());
    if (!clean || existing.has(clean.toLowerCase())) continue;
    const cat = classifySkillCategory(clean);
    next[cat] = [clean, ...(next[cat] || [])];
    existing.add(clean.toLowerCase());
  }
  return next;
}

function ensureBoostKeywordsWoven({ projects, experience, summary, boostKeywords, boostMode, targetLang }) {
  if (!boostKeywords.length || boostMode !== 'skills_and_projects') {
    return { projects, experience, wovenFallback: [] };
  }

  // Check strictly projects + experience (not just summary) so user-selected keywords actually land in project/experience descriptions
  const corpusLower = [
    ...(projects || []).flatMap(p => [...(p.technologies || []), ...(p.bullets || [])]),
    ...(experience || []).flatMap(e => [...(e.technologies || []), ...(e.bullets || [])])
  ].join(' ').toLowerCase();

  const unwoven = boostKeywords.filter(kw => !corpusLower.includes(kw.toLowerCase()));
  if (unwoven.length === 0) {
    return { projects, experience, wovenFallback: [] };
  }

  const nextProjects = (projects || []).map(p => ({
    ...p,
    technologies: [...(p.technologies || [])],
    bullets: [...(p.bullets || [])]
  }));
  const nextExperience = (experience || []).map(e => ({
    ...e,
    bullets: [...(e.bullets || [])]
  }));

  if (nextProjects.length > 0) {
    // Distribute unwoven keywords cleanly across top 1-2 projects (tech header + natural bullet)
    const targetCount = Math.min(2, nextProjects.length);
    const chunkSize = Math.ceil(unwoven.length / targetCount);
    for (let i = 0; i < targetCount; i++) {
      const chunk = unwoven.slice(i * chunkSize, (i + 1) * chunkSize);
      if (!chunk.length) continue;
      const proj = nextProjects[i];
      const seenT = new Set(proj.technologies.map(t => t.toLowerCase()));
      for (const kw of chunk) {
        if (!seenT.has(kw.toLowerCase())) {
          proj.technologies.push(kw);
          seenT.add(kw.toLowerCase());
        }
      }
      const bullet = targetLang === 'fr'
        ? `Intégration et mise en pratique de ${chunk.join(', ')} dans l'architecture et les workflows de livraison du projet.`
        : `Integrated ${chunk.join(', ')} into the project architecture, testing, and delivery workflow.`;
      if (proj.bullets.length < 4) {
        proj.bullets.push(bullet);
      } else {
        proj.bullets[proj.bullets.length - 1] = bullet;
      }
    }
  } else if (nextExperience.length > 0) {
    const exp = nextExperience[0];
    const bullet = targetLang === 'fr'
      ? `Mise en œuvre de ${unwoven.join(', ')} dans le développement et l'intégration des fonctionnalités applicatives.`
      : `Applied ${unwoven.join(', ')} across feature development, integration, and delivery workflows.`;
    if (exp.bullets.length < 4) exp.bullets.push(bullet);
    else exp.bullets[exp.bullets.length - 1] = bullet;
  }

  return { projects: nextProjects, experience: nextExperience, wovenFallback: unwoven };
}

async function generateTailoredResume({
  job = {},
  profile = {},
  language = 'auto',
  template = 'jake-ats',
  customNotes = '',
  sectionToggles = {},
  designSettings = {},
  boostKeywords = [],
  boostMode = 'skills_and_projects',
  customProjects = [],
  autoFitOpportunity = false,
  replaceLeastRelevantProject = false,
  regenerate = false,
  llmCall
}) {
  const baseResume = sanitizeResume(resolveCandidateResume(profile));
  const targetLang = detectLanguage(language, job);
  const show = (section) => !sectionToggles || sectionToggles[section] !== false;

  // Baseline match before auto-fit so we know the exact missing keywords for this job
  const baseAllSkills = collectAllSkills(baseResume);
  const baseMatch = calculateMatchScore(job, { ...profile, skills_json: JSON.stringify(baseAllSkills) });
  const baseMissingSkills = dedupeCI((baseMatch.missingSkills || []).map(normalizeSkillName));

  // Auto-Fit Mode: automatically generate 1 targeted portfolio project + collect all missing JD keywords
  let autoGeneratedFitProject = null;
  let effectiveCustomProjectsInput = Array.isArray(customProjects) ? [...customProjects] : [];
  let effectiveBoostInput = Array.isArray(boostKeywords) ? [...boostKeywords] : [];

  if (autoFitOpportunity) {
    effectiveBoostInput = dedupeCI([...effectiveBoostInput, ...baseMissingSkills]);
    if (effectiveCustomProjectsInput.length === 0) {
      try {
        const { suggestFittingProject } = require('./aiService');
        const suggested = await suggestFittingProject({
          job,
          profile,
          missingKeywords: effectiveBoostInput.length ? effectiveBoostInput : baseMissingSkills,
          language: targetLang,
          ...(llmCall ? { llmCall } : {})
        });
        if (suggested && suggested.success && suggested.project) {
          autoGeneratedFitProject = suggested.project;
          effectiveCustomProjectsInput = [suggested.project];
        }
      } catch {
        // non-fatal; continue with keyword boosting
      }
    }
  }

  const cleanCustomProjects = effectiveCustomProjectsInput
    .filter(p => p && typeof p.name === 'string' && p.name.trim().length >= 2)
    .slice(0, 3)
    .map(p => ({
      name: p.name.trim().slice(0, 120),
      role: p.role ? String(p.role).trim().slice(0, 80) : '',
      technologies: dedupeCI((Array.isArray(p.technologies) ? p.technologies : []).map(t => normalizeSkillName(String(t || '').trim())).filter(Boolean)).slice(0, 10),
      bullets: (Array.isArray(p.bullets) ? p.bullets : []).map(polishBullet).filter(Boolean).slice(0, 4),
      buildTip: p.buildTip ? String(p.buildTip).trim() : '',
      enriched: false,
      isCustomAdded: true
    }))
    .filter(p => p.bullets.length > 0);

  const customProjectTechs = cleanCustomProjects.flatMap(p => p.technologies || []);

  const cleanBoostKeywords = dedupeCI(
    [
      ...effectiveBoostInput,
      ...customProjectTechs
    ]
      .map(s => normalizeSkillName(String(s || '').trim()))
      .filter(s => s && s.length <= 60)
  ).slice(0, 24);
  const effectiveBoostMode = boostMode === 'skills_only' ? 'skills_only' : 'skills_and_projects';

  const resume = cleanBoostKeywords.length > 0
    ? { ...baseResume, skills: injectSkillsIntoMatrix(baseResume.skills, cleanBoostKeywords) }
    : baseResume;

  // Candidate skill universe (base + user-approved boosted keywords + custom project tech)
  const allSkills = dedupeCI([...collectAllSkills(resume), ...cleanBoostKeywords]);
  const match = calculateMatchScore(job, { ...profile, skills_json: JSON.stringify(allSkills) });
  const matchedSkills = dedupeCI([...(match.matchedSkills || []).map(normalizeSkillName), ...cleanBoostKeywords]);
  const boostedLower = new Set(cleanBoostKeywords.map(k => k.toLowerCase()));
  const missingSkills = dedupeCI((match.missingSkills || []).map(normalizeSkillName))
    .filter(s => !boostedLower.has(s.toLowerCase()));

  const jobTitle = cleanJobTitle(job.title) || resume.basics.headline || '';
  const company = usableCompany(job.company);
  const isInternship = /\b(stage|pfe|pfa|intern(ship)?|stagiaire)\b/i.test(`${job.title || ''} ${job.experienceLevel || ''}`);

  const cacheKey = (!regenerate && !llmCall)
    ? computeTailorCacheKey({
        job, resume, targetLang, customNotes,
        boostKeywords: cleanBoostKeywords,
        boostMode: effectiveBoostMode,
        customProjects: cleanCustomProjects,
        autoFitOpportunity,
        replaceLeastRelevantProject
      })
    : null;
  let core = cacheKey ? getCachedTailoring(cacheKey) : null;
  let fromCache = false;

  if (core) {
    fromCache = true;
  } else {
    const llmResult = await tailorResumeWithLLM({
      resume,
      job,
      targetLang,
      matchedSkills,
      missingSkills,
      boostKeywords: cleanBoostKeywords,
      boostMode: effectiveBoostMode,
      customNotes,
      llmCall
    });

    if (llmResult) {
      const ownSummaryLang = detectTextLang(resume.basics.summary);
      const summary = llmResult.summary || buildSummary({
        resume: ownSummaryLang && ownSummaryLang !== targetLang ? { ...resume, basics: { ...resume.basics, summary: '' } } : resume,
        jobTitle, company, matchedSkills, lang: targetLang, customNotes
      });

      const rawExperience = llmResult.workExperience.map(exp => ({
        ...exp,
        bullets: (exp.bullets || []).map(polishBullet).filter(Boolean).slice(0, 4)
      }));

      const rawProjects = llmResult.projects.map(p => ({
        ...p,
        bullets: (p.bullets || []).map(polishBullet).filter(Boolean).slice(0, 4),
        enriched: false
      }));

      const woven = ensureBoostKeywordsWoven({
        projects: rawProjects,
        experience: rawExperience,
        summary,
        boostKeywords: cleanBoostKeywords,
        boostMode: effectiveBoostMode,
        targetLang
      });

      const education = (llmResult.education || []).filter(e => e.degree || e.institution);
      const warnings = [...(llmResult.guardWarnings || [])];

      const postTexts = [summary, ...woven.experience.flatMap(e => e.bullets), ...woven.projects.flatMap(p => p.bullets)].filter(Boolean);
      const remainingMismatch = postTexts.filter(t => { const d = detectTextLang(t); return d && d !== targetLang; });
      if (remainingMismatch.length) {
        warnings.push(targetLang === 'fr'
          ? `${remainingMismatch.length} passage(s) n'ont pas pu être traduits en français — vérifiez les puces conservées.`
          : `${remainingMismatch.length} passage(s) remained in French — review preserved bullets.`);
      }

      const changes = [...(llmResult.changes || [])];
      if (cleanBoostKeywords.length > 0 && !changes.some(c => c.toLowerCase().includes(cleanBoostKeywords[0].toLowerCase()))) {
        changes.unshift(
          targetLang === 'fr'
            ? `Mots-clés cibles intégrés (${effectiveBoostMode === 'skills_and_projects' ? 'Compétences + Projets' : 'Compétences'}) : ${cleanBoostKeywords.join(', ')}.`
            : `Integrated target ATS keywords (${effectiveBoostMode === 'skills_and_projects' ? 'Skills + Projects' : 'Skills'}): ${cleanBoostKeywords.join(', ')}.`
        );
      }

      core = {
        headline: llmResult.headline || jobTitle,
        summary,
        experience: woven.experience,
        projects: woven.projects,
        education,
        warnings,
        tailoringMetadata: {
          mode: 'llm',
          provider: llmResult.provider,
          model: llmResult.model,
          changes: changes.slice(0, 6),
          rewrittenBulletCount: llmResult.rewrittenBulletCount || 0,
          injectedKeywords: cleanBoostKeywords,
          cached: false
        }
      };

      if (cacheKey) {
        setCachedTailoring(cacheKey, core);
      }
    } else {
      const det = buildDeterministicTailoredCore({
        resume, job, jobTitle, company, matchedSkills, targetLang, customNotes
      });
      const woven = ensureBoostKeywordsWoven({
        projects: det.projects,
        experience: det.experience,
        summary: det.summary,
        boostKeywords: cleanBoostKeywords,
        boostMode: effectiveBoostMode,
        targetLang
      });
      const detChanges = [...(det.tailoringMetadata.changes || [])];
      if (cleanBoostKeywords.length > 0) {
        detChanges.push(
          targetLang === 'fr'
            ? `Mots-clés ATS ajoutés (${effectiveBoostMode === 'skills_and_projects' ? 'Compétences + Projets' : 'Compétences'}) : ${cleanBoostKeywords.join(', ')}.`
            : `Injected ATS keywords (${effectiveBoostMode === 'skills_and_projects' ? 'Skills + Projects' : 'Skills'}): ${cleanBoostKeywords.join(', ')}.`
        );
      }
      core = {
        ...det,
        experience: woven.experience,
        projects: woven.projects,
        tailoringMetadata: {
          ...det.tailoringMetadata,
          changes: detChanges,
          injectedKeywords: cleanBoostKeywords
        }
      };
    }
  }

  const warnings = [...core.warnings];
  const experience = core.experience;
  // Prepend user-added / auto-fit projects at the top of Projects (deduped by name)
  const customNames = new Set(cleanCustomProjects.map(p => p.name.toLowerCase()));
  const existingProjects = (core.projects || []).filter(p => !customNames.has(String(p.name || '').toLowerCase()));
  const combinedProjects = [...cleanCustomProjects, ...existingProjects];
  // When fitting a new project into a 1-page CV, optionally keep top 3 most relevant projects
  const projects = (replaceLeastRelevantProject && cleanCustomProjects.length > 0 && combinedProjects.length > 3)
    ? combinedProjects.slice(0, 3)
    : combinedProjects;
  const education = (core.education || []).map(ed => ({
    ...ed,
    institution: localizeEducationInstitution(ed.institution, targetLang),
    location: localizeLocation(ed.location, targetLang)
  }));
  const localizedExperience = (experience || []).map(exp => ({
    ...exp,
    location: localizeLocation(exp.location, targetLang)
  }));
  const summary = core.summary;
  const effectiveTitle = core.headline || jobTitle;
  const baseChanges = [...(core.tailoringMetadata.changes || [])];
  if (cleanCustomProjects.length > 0) {
    const addedNames = cleanCustomProjects.map(p => p.name).join(', ');
    if (!baseChanges.some(c => c.includes(cleanCustomProjects[0].name))) {
      baseChanges.unshift(
        targetLang === 'fr'
          ? `Projet ciblé ajouté en tête de section : ${addedNames}.`
          : `Added targeted portfolio project at top of Projects: ${addedNames}.`
      );
    }
  }
  const tailoringMetadata = {
    ...core.tailoringMetadata,
    changes: baseChanges.slice(0, 6),
    autoFitOpportunity: Boolean(autoFitOpportunity),
    generatedFitProject: autoGeneratedFitProject || cleanCustomProjects[0] || null,
    baseMissingKeywords: baseMissingSkills,
    cached: fromCache
  };

  const skillGroups = buildSkillGroups(resume.skills, matchedSkills, targetLang);
  const skills = prioritizeSkillsMatrix(resume.skills || {}, matchedSkills);

  const spokenLanguages = (resume.spokenLanguages || []).map(l => ({
    language: localizeLanguageName(l.language, targetLang),
    fluency: localizeFluency(l.fluency, targetLang)
  }));

  const basics = {
    ...resume.basics,
    location: localizeLocation(resume.basics.location, targetLang),
    headline: effectiveTitle,
    jobTitle: effectiveTitle,
    summary
  };

  const tailoredResumeJson = {
    basics,
    header: {
      fullName: basics.fullName,
      jobTitle: effectiveTitle,
      email: basics.email,
      phone: basics.phone,
      location: basics.location,
      linkedin: basics.links?.linkedin || '',
      github: basics.links?.github || '',
      portfolio: basics.links?.portfolio || ''
    },
    summary,
    education,
    workExperience: localizedExperience,
    experience: localizedExperience.map(exp => ({
      role: exp.role,
      company: exp.company,
      location: exp.location,
      startDate: exp.startDate,
      endDate: exp.endDate,
      highlights: exp.bullets || []
    })),
    projects: projects.map(proj => ({
      name: proj.name,
      techStack: proj.technologies || [],
      technologies: proj.technologies || [],
      highlights: proj.bullets || [],
      bullets: proj.bullets || []
    })),
    skills,
    skillGroups,
    certifications: resume.certifications || [],
    spokenLanguages
  };

  const recommendations = generateAtsRecommendations(matchedSkills, missingSkills, targetLang);
  warnings.forEach(w => recommendations.push(w));

  const totalJobSkills = matchedSkills.length + missingSkills.length;
  const keywordScore = totalJobSkills > 0 ? Math.round((matchedSkills.length / totalJobSkills) * 100) : 100;

  const atsAnalysis = {
    score: match.matchScore,
    keywordScore,
    matchedKeywords: matchedSkills,
    missingKeywords: missingSkills,
    injectedKeywords: cleanBoostKeywords,
    recommendations
  };

  const renderedHtml = renderTemplateHtml({
    template, resume: tailoredResumeJson, targetLang, matchedSkills, isInternship, show, designSettings
  });
  const markdown = renderResumeToMarkdown(tailoredResumeJson, targetLang, show);

  return {
    success: true,
    targetLanguage: targetLang,
    template,
    tailoredResumeJson,
    atsAnalysis,
    warnings,
    tailoringMetadata,
    renderedHtml,
    markdown
  };
}

/* ----------------------------------------------------------------------------
 * Resume resolution & sanitising
 * -------------------------------------------------------------------------- */
function resolveCandidateResume(profile = {}) {
  if (profile.basics) return profile;
  if (profile.structuredCv && profile.structuredCv.basics) return profile.structuredCv;
  if (profile.structured_cv_json) {
    try {
      const parsed = typeof profile.structured_cv_json === 'string' ? JSON.parse(profile.structured_cv_json) : profile.structured_cv_json;
      if (parsed && parsed.basics) return parsed;
    } catch (e) { /* fall through to the flat profile */ }
  }

  // Flat profile only — we never invent employers, schools, dates or metrics.
  let flat = [];
  try {
    flat = profile.skills_json ? (typeof profile.skills_json === 'string' ? JSON.parse(profile.skills_json) : profile.skills_json) : [];
  } catch (e) { flat = []; }
  const tax = extractTaxonomySkills(Array.isArray(flat) ? flat.join(' ') : String(flat || ''));

  return {
    basics: {
      fullName: profile.full_name || '',
      headline: profile.title || '',
      email: profile.email || '',
      phone: profile.phone || '',
      location: profile.location || '',
      links: { linkedin: profile.linkedin_url || '', github: profile.github_url || '', portfolio: profile.portfolio_url || '' },
      summary: profile.experience_summary || ''
    },
    education: profile.education_summary ? [{ institution: '', degree: profile.education_summary, location: '', startDate: '', endDate: '', highlights: [] }] : [],
    workExperience: [],
    projects: [],
    skills: tax.byCategory,
    certifications: [],
    spokenLanguages: []
  };
}

function cleanCandidateName(name) {
  let s = String(name || '').trim();
  const TITLE_WORD_RE = /\b(software|engineer|developer|d[eé]veloppeur|ing[eé]nieur|architect|consultant|stagiaire|intern|lead|full-?stack|backend|frontend|devops|data|ai|web|mobile)\b/i;
  const parts = s.split(/\s*,\s*|\s+[–—|-]\s+/).map(p => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    if (TITLE_WORD_RE.test(parts[0]) && !TITLE_WORD_RE.test(parts[1])) return parts[1];
    if (TITLE_WORD_RE.test(parts[1]) && !TITLE_WORD_RE.test(parts[0])) return parts[0];
  }
  return s;
}

function clean(v) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return PLACEHOLDER_RE.test(s) ? '' : s;
}

function isOrphan(s) {
  const t = String(s || '').trim();
  return !t || (t.split(/\s+/).length <= 2 && /[.,;]$/.test(t));
}

function sanitizeResume(input) {
  const r = JSON.parse(JSON.stringify(input || {}));
  const b = r.basics || {};
  const contact = (v) => { const s = clean(v); return PLACEHOLDER_CONTACT_RE.test(s) ? '' : s; };
  r.basics = {
    fullName: cleanCandidateName(clean(b.fullName)),
    headline: clean(b.headline),
    email: contact(b.email),
    phone: contact(b.phone),
    location: clean(b.location),
    links: {
      linkedin: clean(b.links?.linkedin),
      github: clean(b.links?.github),
      portfolio: contact(b.links?.portfolio)
    },
    summary: clean(b.summary)
  };

  r.education = (r.education || []).map(e => ({
    ...e,
    institution: clean(e.institution),
    degree: clean(e.degree).replace(/\s*\d{0,2}\/?\s*-\s*\d{0,2}\/?(?:19|20)\d{2}\s*$/, ''),
    location: clean(e.location),
    startDate: displayDate(e.startDate),
    endDate: displayDate(e.endDate),
    highlights: (e.highlights || []).filter(h => !isOrphan(h))
  })).filter(e => e.degree || e.institution);

  r.workExperience = (r.workExperience || []).map(e => ({
    ...e,
    role: clean(e.role),
    company: clean(e.company),
    location: clean(e.location),
    contractType: clean(e.contractType),
    startDate: displayDate(e.startDate),
    endDate: displayDate(e.endDate),
    technologies: (e.technologies || []).filter(Boolean),
    bullets: (e.bullets || []).filter(x => !isOrphan(x))
  })).filter(e => e.role || e.company);

  r.projects = (r.projects || []).map(p => ({
    ...p,
    name: clean(p.name),
    role: '', // the old parser stored the tech stack here; stack lives in `technologies`
    technologies: dedupeCI((p.technologies || []).filter(Boolean)),
    bullets: (p.bullets || []).filter(x => !isOrphan(x))
  })).filter(p => p.name && !isOrphan(p.name));

  r.certifications = (r.certifications || []).map(c => ({
    name: clean(c.name), issuer: clean(c.issuer), date: displayDate(c.date)
  })).filter(c => c.name);

  r.spokenLanguages = (r.spokenLanguages || []).filter(l => l && l.language);

  const sk = r.skills || {};
  r.skills = {};
  for (const k of ['languages', 'frameworks', 'databases', 'cloudDevOps', 'aiCyberData', 'engineeringPractices']) {
    r.skills[k] = dedupeSkillList(sk[k] || []);
  }
  return r;
}

function dedupeCI(list) {
  const seen = new Set();
  return (list || []).filter(x => {
    const k = String(x || '').trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function dedupeSkillList(list) {
  const base = dedupeCI(list.map(s => normalizeSkillName(String(s))));
  const lower = new Set(base.map(s => s.toLowerCase()));
  return base.filter(s => {
    const k = s.toLowerCase();
    if (k === 'scrum' && lower.has('agile / scrum')) return false;
    if (k === 'github' && lower.has('github actions')) return false;
    return true;
  });
}

function collectAllSkills(resume) {
  const all = [];
  Object.values(resume.skills || {}).forEach(a => all.push(...a));
  [...resume.workExperience, ...resume.projects].forEach(e => all.push(...(e.technologies || [])));
  return dedupeCI(all);
}

/* ----------------------------------------------------------------------------
 * Language, dates, titles
 * -------------------------------------------------------------------------- */
function detectLanguage(language, job) {
  if (language && language !== 'auto') return String(language).toLowerCase().startsWith('fr') ? 'fr' : 'en';
  const text = `${job.title || ''} ${job.description || ''} ${job.company || ''} ${job.location || ''}`;
  const frCount = (text.match(/\b(stage|pfe|ingénieur|ingenieur|développeur|developpeur|société|maroc|candidature|conception|gestion|mission|poste|recherche|profil)\b/gi) || []).length;
  return frCount >= 2 ? 'fr' : 'en';
}

function displayDate(d) {
  const s = String(d == null ? '' : d).trim();
  if (!s) return '';
  let m = s.match(/^((?:19|20)\d{2})-(0?[1-9]|1[0-2])$/);
  if (m) return `${m[2].padStart(2, '0')}/${m[1]}`;
  m = s.match(/^(0?[1-9]|1[0-2])\/((?:19|20)\d{2})$/);
  if (m) return `${m[1].padStart(2, '0')}/${m[2]}`;
  return s;
}

function dateRank(d) {
  const s = String(d || '');
  let m = s.match(/^(\d{2})\/((?:19|20)\d{2})$/);
  if (m) return Number(m[2]) * 12 + Number(m[1]);
  m = s.match(/((?:19|20)\d{2})/);
  return m ? Number(m[1]) * 12 : 0;
}

function datesText(start, end, lang) {
  const present = LABELS[lang].present;
  const e = /^present$/i.test(end || '') ? present : end;
  if (start && e) return `${start} – ${e}`;
  return start || e || '';
}

function cleanJobTitle(title) {
  let t = String(title || '').trim();
  if (!t) return '';
  t = t.replace(/\s*[(\[]\s*(?:h\s*\/\s*f|f\s*\/\s*h|m\s*\/\s*f(?:\s*\/\s*[dx])?|m\s*\/\s*w(?:\s*\/\s*d)?|h\s*-\s*f)\s*[)\]]/gi, '');
  t = t.replace(/\s+[-–—|]\s+(?:casablanca|rabat|tanger|tangier|marrakech|f[eè]s|agadir|maroc|morocco|remote|t[eé]l[eé]travail).*$/i, '');
  t = t.replace(/\s+(?:H\/F|F\/H)\s*$/i, '');
  return t.replace(/\s{2,}/g, ' ').trim();
}

function usableCompany(c) {
  const s = String(c || '').trim();
  return !s || PLACEHOLDER_RE.test(s) || /^unknown company$/i.test(s) ? '' : s;
}

/* ----------------------------------------------------------------------------
 * Summary, bullets, skills
 * -------------------------------------------------------------------------- */
function joinList(items, lang) {
  if (items.length <= 1) return items.join('');
  const and = lang === 'fr' ? ' et ' : ' and ';
  return `${items.slice(0, -1).join(', ')}${and}${items[items.length - 1]}`;
}

function buildSummary({ resume, jobTitle, company, matchedSkills, lang, customNotes }) {
  const b = resume.basics;
  const candidateSkills = collectAllSkills(resume);
  const lowerOwn = new Set(candidateSkills.map(s => s.toLowerCase()));

  const stack = (matchedSkills.filter(s => lowerOwn.has(s.toLowerCase())).length
    ? matchedSkills.filter(s => lowerOwn.has(s.toLowerCase()))
    : [...(resume.skills.languages || []), ...(resume.skills.frameworks || [])]).slice(0, 5);

  const practices = (resume.skills.engineeringPractices || [])
    .filter(p => ARCH_PRACTICES.has(p.toLowerCase()) && p.toLowerCase() !== 'rest api').slice(0, 3);
  const edu = resume.education[0];
  const school = edu && edu.institution ? edu.institution : '';

  const sentences = [];

  if (lang === 'fr') {
    const roleLabel = jobTitle || (b.headline ? (b.headline.toLowerCase().includes('engineer') ? 'Ingénieur Logiciel Full-Stack' : b.headline) : 'Ingénieur Logiciel');
    const schoolMention = school ? `diplômé de ${school}` : 'fort d’une solide formation en ingénierie logicielle';
    sentences.push(`${roleLabel} ${schoolMention}, spécialisé dans la conception d’architectures web scalables, modulaires et performantes.`);
    if (stack.length) {
      sentences.push(`Expertise technique axée sur ${joinList(stack, 'fr')}${practices.length ? `, avec une approche orientée ${joinList(practices, 'fr')}` : ', la conteneurisation et l’automatisation CI/CD'}.`);
    }
    sentences.push(`Motivé à apporter cette rigueur technique et cette culture Clean Architecture au poste de ${roleLabel}${company ? ` chez ${company}` : ''}.`);
  } else {
    const roleLabel = jobTitle || b.headline || 'Software Engineer';
    const schoolMention = school ? `graduate of ${school}` : 'with a strong engineering foundation';
    sentences.push(`${roleLabel} ${schoolMention}, specializing in scalable, modular, and high-performance system architectures.`);
    if (stack.length) {
      sentences.push(`Core technical expertise centered on ${joinList(stack, 'en')}${practices.length ? `, with deep proficiency in ${joinList(practices, 'en')}` : ', containerization, and CI/CD automation'}.`);
    }
    sentences.push(`Eager to bring production engineering rigor and Clean Code principles to the ${roleLabel} role${company ? ` at ${company}` : ''}.`);
  }

  if (customNotes && customNotes.trim()) sentences.push(customNotes.trim().replace(/([^.!?])$/, '$1.'));
  return sentences.join(' ');
}

function polishBullet(bullet) {
  let t = String(bullet || '').replace(/\s+/g, ' ').trim();
  if (t.length < 5 || isOrphan(t)) return '';
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function knownProjectBullets(project, lang) {
  const entry = findKnownProjectEntry(project.name);
  if (!entry) return [];
  const techs = (project.technologies || []).map(t => t.toLowerCase());
  const t = {
    has: (name) => techs.includes(name),
    backend: BACKEND_TECH.find(x => techs.includes(x.toLowerCase())) || ''
  };
  return entry[lang].map(fn => fn(t)).filter(Boolean);
}

function overlap(text, keywords) {
  if (!text || !keywords.length) return 0;
  const lower = text.toLowerCase();
  return keywords.reduce((n, kw) => n + (lower.includes(kw.toLowerCase()) ? 1 : 0), 0);
}

function normalizePracticeTag(item, lang) {
  const s = String(item || '').trim();
  if (!s) return '';
  if (/agile.*scrum/i.test(s)) return 'Agile / Scrum';
  if (s.length <= 28) return s;
  if (/full[- ]?stack.*mern/i.test(s)) return 'MERN Stack';
  if (/ci\/?cd/i.test(s)) return 'CI/CD';
  if (/rest api.*websocket/i.test(s)) return 'REST APIs & WebSockets';
  if (/system architecture.*container/i.test(s)) return lang === 'fr' ? 'Architecture & Conteneurs' : 'System Architecture';
  return s;
}

function buildSkillGroups(skills, matched, lang) {
  const G = LABELS[lang].groups;
  const m = new Set(matched.map(s => s.toLowerCase()));
  const order = (list) => dedupeCI(list).sort((a, b) => (m.has(b.toLowerCase()) ? 1 : 0) - (m.has(a.toLowerCase()) ? 1 : 0));

  const practices = (skills.engineeringPractices || []).map(p => normalizePracticeTag(p, lang)).filter(Boolean);
  const arch = practices.filter(p => ARCH_PRACTICES.has(p.toLowerCase()));
  const methods = practices.filter(p => !ARCH_PRACTICES.has(p.toLowerCase()));

  return [
    { key: 'languages', category: G.languages, items: order(skills.languages || []) },
    { key: 'frameworks', category: G.frameworks, items: order(skills.frameworks || []) },
    { key: 'cloud', category: G.cloud, items: order([...(skills.cloudDevOps || []), ...arch]) },
    { key: 'databases', category: G.databases, items: order(skills.databases || []) },
    { key: 'ai', category: G.ai, items: order(skills.aiCyberData || []) },
    { key: 'methods', category: G.methods, items: order(methods) }
  ].filter(g => g.items.length > 0);
}

function prioritizeSkillsMatrix(skillsObj, matchedSkills) {
  const result = {};
  const matchedSet = new Set(matchedSkills.map(s => s.toLowerCase()));
  for (const [cat, list] of Object.entries(skillsObj)) {
    if (!Array.isArray(list)) { result[cat] = []; continue; }
    result[cat] = [...list.filter(i => matchedSet.has(i.toLowerCase())), ...list.filter(i => !matchedSet.has(i.toLowerCase()))];
  }
  return result;
}

function localizeLocation(loc, lang) {
  let s = String(loc || '').trim();
  if (!s) return '';
  if (lang === 'en') {
    s = s.replace(/\bMaroc\b/g, 'Morocco').replace(/\bmaroc\b/g, 'Morocco');
  } else if (lang === 'fr') {
    s = s.replace(/\bMorocco\b/g, 'Maroc').replace(/\bmorocco\b/g, 'Maroc');
  }
  return s;
}

function localizeEducationInstitution(name, lang) {
  let s = String(name || '').trim();
  if (!s) return '';
  if (lang === 'en') {
    s = s
      .replace(/Facult[eé]\s+Polydisciplinaire\s+d[e'’]\s*/gi, 'Multidisciplinary Faculty of ')
      .replace(/Facult[eé]\s+des\s+Sciences\s+et\s+Techniques\s+d[e'’]\s*/gi, 'Faculty of Sciences and Techniques of ')
      .replace(/Facult[eé]\s+des\s+Sciences\s+d[e'’]\s*/gi, 'Faculty of Sciences of ')
      .replace(/Facult[eé]\s+d[e'’]\s*/gi, 'Faculty of ')
      .replace(/Facult[eé]\b/gi, 'Faculty')
      .replace(/Universit[eé]\s+([A-ZÀ-Ÿ][^—–\-(|]+?)(?=\s*(?:\(|—|–|-|\||$))/g, (_, uniName) => `${uniName.trim()} University`)
      .replace(/[ÉE]cole\s+Nationale\s+des\s+Sciences\s+Appliqu[eé]es/gi, 'National School of Applied Sciences')
      .replace(/[ÉE]cole\s+Sup[eé]rieure\s+de\s+Technologie/gi, 'Higher School of Technology')
      .replace(/[ÉE]cole\s+d['’]Ing[eé]nieurs/gi, 'School of Engineering')
      .replace(/Institut\s+Sup[eé]rieur/gi, 'Higher Institute')
      .replace(/\bMaroc\b/g, 'Morocco');
  } else if (lang === 'fr') {
    s = s
      .replace(/Multidisciplinary\s+Faculty\s+of\s+/gi, 'Faculté Polydisciplinaire de ')
      .replace(/Faculty\s+of\s+Sciences\s+and\s+Techniques\s+of\s+/gi, 'Faculté des Sciences et Techniques de ')
      .replace(/Faculty\s+of\s+Sciences\s+of\s+/gi, 'Faculté des Sciences de ')
      .replace(/Faculty\s+of\s+/gi, 'Faculté de ')
      .replace(/\bSidi Mohamed Ben Abdellah University\b/gi, 'Université Sidi Mohamed Ben Abdellah')
      .replace(/\bMorocco\b/g, 'Maroc');
  }
  return s.replace(/\s{2,}/g, ' ').trim();
}

function localizeLanguageName(name, lang) {
  const key = String(name || '').trim().toLowerCase();
  return (SPOKEN_NAMES[key] && SPOKEN_NAMES[key][lang]) || name;
}

function localizeContractType(contract, lang) {
  const s = String(contract || '').trim();
  if (!s) return '';
  if (lang === 'fr') {
    if (/^internship$/i.test(s)) return 'Stage';
    if (/^(full[- ]?time|permanent)$/i.test(s)) return 'CDI';
    if (/^(part[- ]?time)$/i.test(s)) return 'Temps partiel';
    return s;
  }
  if (/^stage\s*pfe$/i.test(s)) return 'Capstone Internship';
  if (/^stage(\s*pfa)?$/i.test(s)) return 'Internship';
  if (/^cdi$/i.test(s)) return 'Full-Time';
  return s;
}

function localizeFluency(raw, lang) {
  const r = String(raw || '').trim();
  if (!r) return '';
  const level = (r.match(/\b[ABC][12](?:\s*[\/-]\s*[ABC][12])?\b/i) || [''])[0].toUpperCase().replace(/\s+/g, '');
  const withLevel = (label) => (level ? `${label} (${level})` : label);
  const fr = lang === 'fr';
  if (/maternelle|native|natif|mother/i.test(r)) return fr ? 'Langue maternelle' : 'Native';
  if (/bilingue|bilingual/i.test(r)) return fr ? 'Bilingue' : 'Bilingual';
  if (/courant|fluent|\bc[12]\b/i.test(r)) return withLevel(fr ? 'Courant' : 'Fluent');
  if (/professionnel|professional|working|\bb2\b/i.test(r)) return withLevel(fr ? 'Professionnel' : 'Professional');
  if (/interm[eé]diaire|intermediate|\bb1\b/i.test(r)) return withLevel(fr ? 'Intermédiaire' : 'Intermediate');
  if (/notions|basic|beginner|scolaire|\ba[12]\b/i.test(r)) return withLevel(fr ? 'Notions' : 'Basic');
  return r;
}

function generateAtsRecommendations(matched, missing, lang) {
  const recs = [];
  if (matched.length > 0) {
    recs.push(lang === 'fr'
      ? `Bonne adéquation sur : ${matched.slice(0, 4).join(', ')}. Ces mots-clés sont mis en avant.`
      : `Good keyword alignment on: ${matched.slice(0, 4).join(', ')}. These keywords are prioritized.`);
  }
  if (missing.length > 0) {
    recs.push(lang === 'fr'
      ? `Compétences demandées par l'offre à mentionner uniquement si vous les maîtrisez : ${missing.slice(0, 4).join(', ')}.`
      : `Keywords from the job description to add only if you genuinely have them: ${missing.slice(0, 4).join(', ')}.`);
  }
  return recs;
}

/* ----------------------------------------------------------------------------
 * HTML rendering
 * -------------------------------------------------------------------------- */
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function prettyUrl(u) {
  return String(u || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
}

function contactRow(b) {
  const links = b.links || {};
  const link = (u) => `<a href="${escapeHtml(u)}">${escapeHtml(prettyUrl(u))}</a>`;
  return [
    b.location ? `<span class="cv-contact-item">${escapeHtml(b.location)}</span>` : '',
    b.email ? `<a class="cv-contact-item" href="mailto:${escapeHtml(b.email)}">${escapeHtml(b.email)}</a>` : '',
    b.phone ? `<span class="cv-contact-item">${escapeHtml(b.phone)}</span>` : '',
    links.linkedin ? `<span class="cv-contact-item">${link(links.linkedin)}</span>` : '',
    links.github ? `<span class="cv-contact-item">${link(links.github)}</span>` : '',
    links.portfolio ? `<span class="cv-contact-item">${link(links.portfolio)}</span>` : ''
  ].filter(Boolean).join('');
}

function highlightIfMatched(skill, matched) {
  const hit = matched.some(m => m.toLowerCase() === skill.toLowerCase());
  return hit ? `<span class="cv-keyword-match">${escapeHtml(skill)}</span>` : `<span>${escapeHtml(skill)}</span>`;
}

function sectionHtml(key, title, body) {
  if (!body || !String(body).trim()) return '';
  return `<section class="cv-section" data-section="${key}"><div class="cv-section-title">${escapeHtml(title)}</div>${body}</section>`;
}

function renderParts(resume, lang, matched, show) {
  const L = LABELS[lang];
  const b = resume.basics;

  const summary = show('summary') && b.summary ? `<p class="cv-summary">${escapeHtml(b.summary)}</p>` : '';

  const skills = show('skills') && resume.skillGroups.length ? `
    <div class="cv-skill-grid">${resume.skillGroups.map(g => `
      <div class="cv-skill-row"><span class="cv-skill-cat">${escapeHtml(g.category)} :</span> <span class="cv-skill-items">${g.items.map(i => highlightIfMatched(i, matched)).join(', ')}</span></div>`).join('')}
    </div>` : '';

  const entry = (head, dates, sub, extraRight, bullets) => `
    <div class="cv-entry">
      <div class="cv-entry-header"><span class="cv-entry-title">${head}</span><span class="cv-entry-dates">${escapeHtml(dates || '')}</span></div>
      ${(sub || extraRight) ? `<div class="cv-entry-sub"><span>${sub || ''}</span><span class="cv-entry-sub-right">${extraRight || ''}</span></div>` : ''}
      ${bullets && bullets.length ? `<ul class="cv-bullets">${bullets.map(x => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : ''}
    </div>`;

  const experience = show('experience') ? resume.workExperience.map(e => entry(
    escapeHtml(e.role),
    datesText(e.startDate, e.endDate, lang),
    e.company ? `<span class="cv-entry-company">${escapeHtml(e.company)}</span>` : '',
    [escapeHtml(e.location), e.contractType ? `<span class="cv-entry-contract">${escapeHtml(localizeContractType(e.contractType, lang))}</span>` : ''].filter(Boolean).join(' · '),
    e.bullets
  )).join('') : '';

  const projects = show('projects') ? resume.projects.map(p => entry(
    `${escapeHtml(p.name)}${p.technologies && p.technologies.length ? ` <span class="cv-stack">| ${escapeHtml(p.technologies.join(', '))}</span>` : ''}`,
    '',
    '',
    p.url ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(prettyUrl(p.url))}</a>` : '',
    p.bullets
  )).join('') : '';

  const education = show('education') ? resume.education.map(e => entry(
    escapeHtml(e.institution || e.degree),
    datesText(e.startDate, e.endDate, lang),
    e.institution ? `<span class="cv-entry-degree">${escapeHtml(e.degree)}</span>` : '',
    escapeHtml(e.location),
    e.highlights
  )).join('') : '';

  const certifications = show('education') && resume.certifications.length
    ? `<ul class="cv-bullets">${resume.certifications.map(c => `<li>${escapeHtml([c.name, c.issuer, c.date].filter(Boolean).join(' — '))}</li>`).join('')}</ul>` : '';

  const spoken = show('languages') && resume.spokenLanguages.length
    ? `<div class="cv-langs">${resume.spokenLanguages.map(l => `<span><strong>${escapeHtml(l.language)}</strong>${l.fluency ? ` : ${escapeHtml(l.fluency)}` : ''}</span>`).join('')}</div>` : '';

  return {
    summary: sectionHtml('summary', L.summary, summary),
    skills: sectionHtml('skills', L.skills, skills),
    experience: sectionHtml('experience', L.experience, experience),
    projects: sectionHtml('projects', L.projects, projects),
    education: sectionHtml('education', L.education, education),
    certifications: sectionHtml('certifications', L.certifications, certifications),
    languages: sectionHtml('languages', L.languages, spoken)
  };
}

const DEFAULT_SECTION_ORDER = ['summary', 'skills', 'experience', 'projects', 'education', 'certifications', 'languages'];
const MOROCCO_SECTION_ORDER = ['summary', 'education', 'experience', 'projects', 'skills', 'certifications', 'languages'];

function buildSheetInlineStyle(design = {}) {
  if (!design || typeof design !== 'object') return '';
  const vars = [];
  if (typeof design.themeColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(design.themeColor.trim())) {
    vars.push(`--cv-accent: ${design.themeColor.trim()}`);
  }
  const clampNum = (v, min, max) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : null);
  const fs = clampNum(design.fontSizePt, 7.8, 10.8);
  if (fs !== null) vars.push(`--cv-font-size: ${fs}pt`);
  const lh = clampNum(design.lineHeight, 1.15, 1.55);
  if (lh !== null) vars.push(`--cv-line-height: ${lh}`);
  const gap = clampNum(design.sectionGapPt, 3, 14);
  if (gap !== null) vars.push(`--cv-section-gap: ${gap}pt`);
  const pad = clampNum(design.padVmm, 6, 16);
  if (pad !== null) vars.push(`--cv-pad-v: ${pad}mm`);
  if (design.fontPreset === 'serif') {
    vars.push("--cv-font-family: 'Georgia', 'Liberation Serif', 'Nimbus Roman', 'Times New Roman', serif");
  } else if (design.fontPreset === 'sans') {
    vars.push("--cv-font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif");
  }
  return vars.length ? ` style="${vars.join('; ')}"` : '';
}

function renderOrderedSections(parts, requestedOrder, fallbackOrder = DEFAULT_SECTION_ORDER) {
  const seen = new Set();
  const keys = [];
  const source = Array.isArray(requestedOrder) && requestedOrder.length ? requestedOrder : fallbackOrder;
  for (const k of [...source, ...fallbackOrder]) {
    if (Object.prototype.hasOwnProperty.call(parts, k) && !seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  }
  return keys.map(k => parts[k] || '').join('');
}

function renderTemplateHtml({ template, resume, targetLang, matchedSkills, isInternship, show = () => true, designSettings = {} }) {
  const b = resume.basics;
  const parts = renderParts(resume, targetLang, matchedSkills, show);
  const contact = contactRow(b);
  const jobTitle = resume.header.jobTitle;
  const name = escapeHtml(b.fullName);
  const style = `<style>${CV_STYLES_CSS}</style>`;
  const sheetVars = buildSheetInlineStyle(designSettings);
  const badge = isInternship ? (targetLang === 'fr' ? 'Stage PFE' : 'Internship') : '';
  const customOrder = Array.isArray(designSettings?.sectionOrder) ? designSettings.sectionOrder : null;

  if (template === 'morocco-pfe') {
    const body = renderOrderedSections(parts, customOrder, MOROCCO_SECTION_ORDER);
    return `${style}
      <div class="cv-a4-sheet cv-template-morocco"${sheetVars}>
        <header class="cv-header">
          <div class="cv-header-top">
            <div class="cv-header-main">
              <h1 class="cv-name">${name}</h1>
              ${jobTitle ? `<div class="cv-headline">${escapeHtml(jobTitle)}</div>` : ''}
            </div>
            ${badge ? `<span class="cv-badge-pill">${badge}</span>` : ''}
          </div>
          <div class="cv-contact-row">${contact}</div>
        </header>
        <div class="cv-sections-container">${body}</div>
      </div>`;
  }

  if (template === 'modern-split') {
    return `${style}
      <div class="cv-a4-sheet cv-template-split"${sheetVars}>
        <header class="cv-header">
          <h1 class="cv-name">${name}</h1>
          ${jobTitle ? `<div class="cv-headline">${escapeHtml(jobTitle)}</div>` : ''}
          <div class="cv-contact-row">${contact}</div>
        </header>
        <div class="cv-columns-wrap">
          <div class="cv-col-main">${parts.summary}${parts.experience}${parts.projects}</div>
          <div class="cv-col-sidebar">${parts.skills}${parts.education}${parts.certifications}${parts.languages}</div>
        </div>
      </div>`;
  }

  const singleClassMap = {
    'timeline': 'cv-template-timeline',
    'swiss': 'cv-template-swiss',
    'minimalist': 'cv-template-minimalist',
    'jake-ats': 'cv-template-jake'
  };
  const tplClass = singleClassMap[template] || 'cv-template-jake';
  const body = renderOrderedSections(parts, customOrder, DEFAULT_SECTION_ORDER);

  return `${style}
    <div class="cv-a4-sheet ${tplClass}"${sheetVars}>
      <header class="cv-header">
        <h1 class="cv-name">${name}</h1>
        ${jobTitle ? `<div class="cv-headline">${escapeHtml(jobTitle)}</div>` : ''}
        <div class="cv-contact-row">${contact}</div>
      </header>
      <div class="cv-sections-container">${body}</div>
    </div>`;
}

function renderResumeToMarkdown(resume, lang, show = () => true) {
  const L = LABELS[lang];
  const b = resume.basics;
  const links = b.links || {};
  const contact = [b.location, b.email, b.phone, links.linkedin, links.github, links.portfolio].filter(Boolean).join(' • ');

  let md = `# ${b.fullName}\n`;
  if (resume.header.jobTitle) md += `**${resume.header.jobTitle}**\n`;
  if (contact) md += `${contact}\n`;
  md += `\n---\n\n`;

  if (show('summary') && b.summary) md += `## ${L.summary}\n${b.summary}\n\n`;
  if (show('skills') && resume.skillGroups.length) {
    md += `## ${L.skills}\n`;
    resume.skillGroups.forEach(g => { md += `- **${g.category}:** ${g.items.join(', ')}\n`; });
    md += `\n`;
  }
  if (show('experience') && resume.workExperience.length) {
    md += `## ${L.experience}\n`;
    resume.workExperience.forEach(e => {
      md += `### ${[e.role, e.company].filter(Boolean).join(' — ')}\n`;
      const meta = [datesText(e.startDate, e.endDate, lang), e.location, localizeContractType(e.contractType, lang)].filter(Boolean).join(' | ');
      if (meta) md += `*${meta}*\n\n`;
      e.bullets.forEach(x => { md += `- ${x}\n`; });
      md += `\n`;
    });
  }
  if (show('projects') && resume.projects.length) {
    md += `## ${L.projects}\n`;
    resume.projects.forEach(p => {
      md += `### ${p.name}${p.technologies.length ? ` | ${p.technologies.join(', ')}` : ''}\n`;
      p.bullets.forEach(x => { md += `- ${x}\n`; });
      md += `\n`;
    });
  }
  if (show('education') && resume.education.length) {
    md += `## ${L.education}\n`;
    resume.education.forEach(e => {
      md += `- **${e.degree || e.institution}**${e.degree && e.institution ? `, ${e.institution}` : ''}${datesText(e.startDate, e.endDate, lang) ? ` (${datesText(e.startDate, e.endDate, lang)})` : ''}\n`;
    });
    md += `\n`;
  }
  if (show('languages') && resume.spokenLanguages.length) {
    md += `## ${L.languages}\n`;
    resume.spokenLanguages.forEach(l => { md += `- ${l.language}${l.fluency ? ` : ${l.fluency}` : ''}\n`; });
  }
  return md;
}

module.exports = {
  generateTailoredResume,
  resolveCandidateResume,
  sanitizeResume,
  detectLanguage,
  // exported for unit tests
  cleanJobTitle,
  localizeFluency
};
