const { searchLinkedIn } = require('./scrapers/linkedinScraper');
const { searchIndeed } = require('./scrapers/indeedService');
const { searchRekrute } = require('./scrapers/rekruteService');
const { searchJobzyn } = require('./scrapers/jobzynService');
const { searchWeTech } = require('./scrapers/wetechService');
const { searchMoroccoESNs, TOP_MOROCCO_ESNS } = require('./scrapers/esnMoroccoService');
const { searchTalentMorocco } = require('./scrapers/talentMoroccoService');
const { searchDreamjob } = require('./scrapers/dreamjobService');
const { searchJoblia } = require('./scrapers/jobliaService');
const { searchSimplify } = require('./scrapers/simplifyService');
const { searchRelocate } = require('./scrapers/relocateService');
const { searchYCJobs } = require('./scrapers/ycJobStoriesService');
const { searchHimalayas } = require('./scrapers/himalayasService');
const { searchJobicy } = require('./scrapers/jobicyService');
const { searchWeWorkRemotely } = require('./scrapers/wwrService');
const { searchRemotive } = require('./scrapers/remotiveService');
const { searchRemoteOK } = require('./scrapers/remoteokService');
const { searchArbeitnow } = require('./scrapers/arbeitnowService');
const { searchHackerNews } = require('./scrapers/hackerNewsService');
const { searchWorkingNomads } = require('./scrapers/workingNomadsService');
const { searchLandingJobs } = require('./scrapers/landingJobsService');
const { searchSwissDevJobs } = require('./scrapers/swissDevJobsService');
const { searchEmploiMa } = require('./scrapers/emploiMaService');
const { searchAtsBoards } = require('./scrapers/atsBoardsService');
const { searchCustomProviders } = require('./customProvidersService');
const { scraperHealthService } = require('./scraperHealthService');
const { generateFingerprint } = require('../utils/fingerprint');
const { db } = require('../db/database');

// Helper to record provider health metrics into SQLite
function recordHealth(providerName, status, jobsCount, latencyMs, errorMessage = null) {
  try {
    db.prepare(`
      INSERT INTO provider_health (provider_name, last_run_at, status, jobs_count, latency_ms, error_message)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider_name) DO UPDATE SET
        last_run_at = excluded.last_run_at,
        status = excluded.status,
        jobs_count = excluded.jobs_count,
        latency_ms = excluded.latency_ms,
        error_message = excluded.error_message
    `).run(
      providerName,
      new Date().toISOString(),
      status,
      jobsCount,
      latencyMs,
      errorMessage ? String(errorMessage).slice(0, 200) : null
    );
  } catch (e) {
    // non-blocking
  }
}

async function wrapProvider(name, fn) {
  if (!scraperHealthService.shouldExecute(name)) {
    return [];
  }

  const start = Date.now();
  try {
    const jobs = await fn();
    const duration = Date.now() - start;
    scraperHealthService.recordSuccess(name, duration, (jobs || []).length);
    recordHealth(name, 'ok', (jobs || []).length, duration);
    return jobs || [];
  } catch (err) {
    const duration = Date.now() - start;
    scraperHealthService.recordFailure(name, duration, err);
    recordHealth(name, 'degraded', 0, duration, err.message);
    return [];
  }
}

// Domain presets with rich keywords for precision matching
const DOMAIN_PRESETS = {
  'ai': {
    name: 'AI & Machine Learning',
    keywords: 'AI engineer OR machine learning OR data science OR LLM OR deep learning',
    categoryRemotive: 'data',
    tags: ['ai', 'machine-learning', 'python', 'nlp', 'deep-learning', 'data-science']
  },
  'cybersecurity': {
    name: 'Cybersecurity & InfoSec',
    keywords: 'cybersecurity OR security engineer OR SOC analyst OR penetration tester OR infosec',
    categoryRemotive: 'devops-sysadmin',
    tags: ['cybersecurity', 'security', 'infosec', 'penetration-testing', 'soc', 'network-security']
  },
  'dev': {
    name: 'Software & Web Development',
    keywords: 'software engineer OR fullstack developer OR frontend OR backend OR web developer',
    categoryRemotive: 'software-dev',
    tags: ['javascript', 'python', 'react', 'node', 'fullstack', 'backend', 'frontend', 'java']
  },
  'cloud': {
    name: 'Cloud & DevOps / SRE',
    keywords: 'devops OR cloud engineer OR SRE OR AWS OR kubernetes OR terraform',
    categoryRemotive: 'devops-sysadmin',
    tags: ['devops', 'cloud', 'aws', 'docker', 'kubernetes', 'sre', 'ci-cd']
  },
  'data': {
    name: 'Data Engineering & Analytics',
    keywords: 'data engineer OR data analyst OR business intelligence OR SQL OR ETL',
    categoryRemotive: 'data',
    tags: ['data', 'sql', 'python', 'data-engineering', 'etl', 'analytics']
  },
  'mobile': {
    name: 'Mobile Development (iOS / Android / Flutter)',
    keywords: 'mobile developer OR react native OR flutter OR ios OR android',
    categoryRemotive: 'software-dev',
    tags: ['mobile', 'react-native', 'flutter', 'ios', 'android', 'swift', 'kotlin']
  }
};

// In-memory cache: key -> { data, timestamp }
const cache = new Map();
const CACHE_TTL = 3 * 60 * 1000; // 3 minutes cache

/**
 * Aggregates jobs across ALL 18 configured sources
 */
async function searchJobs(options = {}) {
  const {
    domain = 'all',
    keywords = '',
    experienceLevel = 'all', // 'internship', 'entry', 'mid', 'senior', 'all'
    location = 'Worldwide',
    source = 'all',
    workType = 'all',
    limit = 100,
    forceRefresh = false
  } = options;

  const cacheKey = JSON.stringify({ domain, keywords, experienceLevel, location, source, workType, limit });
  if (forceRefresh) cache.clear();
  const cached = cache.get(cacheKey);
  if (!forceRefresh && cached && (Date.now() - cached.timestamp < CACHE_TTL)) {
    return { ...cached.data, fromCache: true };
  }

  // Construct search query
  const userKw = keywords.trim();
  let finalKeywords = userKw;
  let remotiveCategory = '';

  if (domain && DOMAIN_PRESETS[domain]) {
    const preset = DOMAIN_PRESETS[domain];
    if (!finalKeywords) {
      finalKeywords = preset.keywords;
    } else {
      finalKeywords = `${finalKeywords} ${domain}`;
    }
    remotiveCategory = preset.categoryRemotive;
  }

  // Specific query for location
  const isMorocco = /morocco|maroc/i.test(location);
  const isRemoteOnly = workType === 'remote' || location.toLowerCase().includes('remote');

  // Clean primary keyword (global) vs bilingual keyword (Morocco boards)
  let cleanKw = finalKeywords.trim();
  if (!cleanKw && domain !== 'all') {
    if (domain === 'ai') cleanKw = 'AI Machine Learning Data';
    else if (domain === 'cybersecurity' || domain === 'security') cleanKw = 'Cybersecurity';
    else if (domain === 'dev' || domain === 'fullstack') cleanKw = 'Fullstack Software Developer';
    else if (domain === 'frontend') cleanKw = 'Frontend React Angular Developer';
    else if (domain === 'backend') cleanKw = 'Backend Node Java Python Developer';
    else if (domain === 'cloud') cleanKw = 'DevOps Cloud Engineer';
    else if (domain === 'data') cleanKw = 'Data Analyst Engineer';
    else if (domain === 'mobile') cleanKw = 'Mobile Developer';
  } else if (!cleanKw) {
    cleanKw = 'software engineer';
  }

  const MOROCCO_DOMAIN_KW = {
    ai: 'data',
    data: 'data',
    cloud: 'devops',
    mobile: 'mobile',
    frontend: 'frontend',
    backend: 'backend',
    fullstack: 'fullstack',
    security: 'cyber',
    cybersecurity: 'cyber',
    dev: '',
    all: ''
  };
  const moroccoKw = userKw || MOROCCO_DOMAIN_KW[domain] || '';

  const tasks = [];

  // 1. LinkedIn (Live Guest Scraper)
  if (source === 'all' || source === 'linkedin') {
    let liQuery = cleanKw;
    if (isMorocco) {
      const topic = userKw || moroccoKw || 'informatique OR développeur OR software OR data OR cloud';
      if (experienceLevel === 'internship') {
        liQuery = `(${topic}) (stage OR PFE OR stagiaire OR intern)`;
      } else if (experienceLevel === 'entry') {
        liQuery = `(${topic}) (junior OR débutant OR PFE OR "jeune diplômé")`;
      } else if (!userKw && domain === 'all') {
        liQuery = '(développeur OR "software engineer" OR ingénieur informatique)';
      }
    } else if (experienceLevel === 'internship' && !liQuery.toLowerCase().includes('intern')) {
      liQuery = `${liQuery} intern`;
    } else if (experienceLevel === 'entry' && !liQuery.toLowerCase().includes('junior')) {
      liQuery = `${liQuery} junior`;
    }

    tasks.push(
      wrapProvider('LinkedIn', () => searchLinkedIn({
        keywords: liQuery,
        location,
        experienceLevel,
        workType,
        limit: Math.min(limit, isMorocco ? 30 : 25)
      }))
    );
  }

  // 2. Indeed (Live via ts-jobspy crawler)
  if (source === 'all' || source === 'indeed') {
    tasks.push(
      wrapProvider('Indeed', () => searchIndeed({
        keywords: userKw || (isMorocco ? (moroccoKw || 'software engineer') : cleanKw),
        location: isMorocco ? 'Morocco' : (isRemoteOnly ? 'Remote' : location),
        experienceLevel,
        workType,
        limit: Math.min(limit, isMorocco ? 25 : 15)
      }))
    );
  }

  // 3. Talent.com Morocco (ma.talent.com)
  if ((source === 'all' || source === 'talent-morocco') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Talent.com (Maroc)', () => searchTalentMorocco({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, 50)
      }))
    );
  }

  // 4. Jobzyn.com (Maroc Tech & Startups)
  if ((source === 'all' || source === 'jobzyn') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Jobzyn.com', () => searchJobzyn({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, 60)
      }))
    );
  }

  // 5. WeTech.ma (100% IT Maroc)
  if ((source === 'all' || source === 'wetech') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('WeTech.ma', () => searchWeTech({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, 30)
      }))
    );
  }

  // 6. Morocco Top ESN Hub (Capgemini, DXC, CGI, Alten, Inetum, SQLI, Atos, Sofrecom, Oracle Labs)
  if ((source === 'all' || source === 'esn-morocco') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Morocco Top ESN Hub', () => searchMoroccoESNs({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, 40)
      }))
    );
  }

  // 7. Rekrute.com (Morocco tech portal)
  if ((source === 'all' || source === 'rekrute') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Rekrute.com', () => searchRekrute({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, isMorocco ? 50 : 30)
      }))
    );
  }

  // 8. Dreamjob.ma (Moroccan IT jobs & concours)
  if ((source === 'all' || source === 'dreamjob') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Dreamjob.ma', () => searchDreamjob({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, isMorocco ? 40 : 25)
      }))
    );
  }

  // 8b. Joblia.ma (Moroccan PFE, Startups & UM6P Private ATS Links)
  if ((source === 'all' || source === 'joblia') && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Joblia.ma', () => searchJoblia({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, isMorocco ? 30 : 20)
      }))
    );
  }

  // 9. GitHub Tech Index / SimplifyJobs (2,400+ Internships & New Grad)
  if ((source === 'all' || source === 'simplify' || source === 'github') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Simplify / GitHub Internships', () => searchSimplify({
        keywords: cleanKw,
        experienceLevel,
        location: isMorocco ? '' : location,
        limit: Math.min(limit, 30)
      }))
    );
  }

  // 10. Relocate.me (Visa Sponsorship & Relocation)
  if ((source === 'all' || source === 'relocate') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Relocate.me', () => searchRelocate({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 25)
      }))
    );
  }

  // 11. Y Combinator Official Job Stories
  if ((source === 'all' || source === 'yc') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Y Combinator', () => searchYCJobs({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 20)
      }))
    );
  }

  // 12. Himalayas API (Remote Worldwide Tech)
  if ((source === 'all' || source === 'himalayas') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Himalayas', () => searchHimalayas({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 50)
      }))
    );
  }

  // 13. Jobicy API (Remote Worldwide)
  if ((source === 'all' || source === 'jobicy') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Jobicy', () => searchJobicy({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 50)
      }))
    );
  }

  // 14. WeWorkRemotely RSS (Programming & DevOps)
  if ((source === 'all' || source === 'wwr') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('WeWorkRemotely', () => searchWeWorkRemotely({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 30)
      }))
    );
  }

  // 15. Remotive API
  if ((source === 'all' || source === 'remotive') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Remotive', () => searchRemotive({
        keywords: cleanKw,
        category: remotiveCategory,
        experienceLevel,
        limit: Math.min(limit, 40)
      }))
    );
  }

  // 16. RemoteOK API
  if ((source === 'all' || source === 'remoteok') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('RemoteOK', () => searchRemoteOK({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 50)
      }))
    );
  }

  // 17. Arbeitnow API (Europe & Global)
  if ((source === 'all' || source === 'arbeitnow') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Arbeitnow', () => searchArbeitnow({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 50)
      }))
    );
  }

  // 18. Hacker News (Who is Hiring - Startup Founders)
  if ((source === 'all' || source === 'hackernews') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Hacker News', () => searchHackerNews({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 30)
      }))
    );
  }

  // 18b. WorkingNomads API (Global Remote Startups)
  if ((source === 'all' || source === 'workingnomads') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('WorkingNomads', () => searchWorkingNomads({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 40)
      }))
    );
  }

  // 18c. Landing.jobs API (Europe Tech & Relocation)
  if ((source === 'all' || source === 'landingjobs') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('Landing.jobs (EU)', () => searchLandingJobs({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 40)
      }))
    );
  }

  // 18d. SwissDevJobs Feed (Switzerland Tech)
  if ((source === 'all' || source === 'swissdevjobs') && (!isMorocco || isRemoteOnly)) {
    tasks.push(
      wrapProvider('SwissDevJobs', () => searchSwissDevJobs({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 30)
      }))
    );
  }

  // 19. Emploi.ma (Morocco IT Section)
  // Off in the 'all' sweep since Dec 2026: the site answers every automated
  // request with 403, so it only cost time. Still reachable with source=emploi-ma.
  if (source === 'emploi-ma' && (isMorocco || location === 'Worldwide')) {
    tasks.push(
      wrapProvider('Emploi.ma', () => searchEmploiMa({
        keywords: moroccoKw,
        experienceLevel,
        limit: Math.min(limit, 40)
      }))
    );
  }

  // 19b. Company career boards (Greenhouse / Lever public APIs), only jobs open to Morocco
  if (source === 'all' || source === 'ats') {
    tasks.push(
      wrapProvider('ATS Boards (Greenhouse/Lever)', () => searchAtsBoards({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 60)
      }))
    );
  }

  // 20. Custom User Providers (RSS Feeds & JSON APIs defined in data/custom_providers.json)
  if (source === 'all' || source === 'custom') {
    tasks.push(
      wrapProvider('Custom Feeds', () => searchCustomProviders({
        keywords: cleanKw,
        experienceLevel,
        limit: Math.min(limit, 25)
      }))
    );
  }

  // Run all providers concurrently
  const results = await Promise.all(tasks);
  const flattened = results.flat();

  // Smart cross-board fingerprinting & source merging
  const fingerprintMap = new Map();

  for (const job of flattened) {
    if (!job || !job.title) continue;
    const fp = job.fingerprint || generateFingerprint(job);
    job.fingerprint = fp;

    if (fingerprintMap.has(fp)) {
      const existing = fingerprintMap.get(fp);
      if (!existing.sources) existing.sources = [existing.source];
      if (job.source && !existing.sources.includes(job.source)) {
        existing.sources.push(job.source);
        existing.source = existing.sources.join(', ');
      }
      // Preserve richest description and tags
      if ((job.descriptionSnippet || '').length > (existing.descriptionSnippet || '').length) {
        existing.descriptionSnippet = job.descriptionSnippet;
      }
      if (Array.isArray(job.tags) && job.tags.length > (existing.tags || []).length) {
        existing.tags = Array.from(new Set([...(existing.tags || []), ...job.tags]));
      }
    } else {
      job.sources = [job.source];
      fingerprintMap.set(fp, job);
    }
  }

  const uniqueJobs = Array.from(fingerprintMap.values());

  // Sort: Internships / Entry first if requested, then by date
  uniqueJobs.sort((a, b) => {
    if (experienceLevel === 'internship') {
      const aInt = a.experienceLevel.toLowerCase().includes('intern');
      const bInt = b.experienceLevel.toLowerCase().includes('intern');
      if (aInt && !bInt) return -1;
      if (!aInt && bInt) return 1;
    }
    return (b.datePosted || '').localeCompare(a.datePosted || '');
  });

  // Compute breakdown stats
  const stats = {
    total: uniqueJobs.length,
    byLevel: {
      internship: uniqueJobs.filter(j => j.experienceLevel.toLowerCase().includes('intern')).length,
      entry: uniqueJobs.filter(j => j.experienceLevel.toLowerCase().includes('entry') || j.experienceLevel.toLowerCase().includes('junior')).length,
      senior: uniqueJobs.filter(j => j.experienceLevel.toLowerCase().includes('senior')).length,
      other: 0
    },
    bySource: {
      linkedin: uniqueJobs.filter(j => j.source.includes('LinkedIn')).length,
      indeed: uniqueJobs.filter(j => j.source.includes('Indeed')).length,
      talentMorocco: uniqueJobs.filter(j => j.source.includes('Talent.com')).length,
      dreamjob: uniqueJobs.filter(j => j.source.includes('Dreamjob')).length,
      joblia: uniqueJobs.filter(j => j.source.includes('Joblia')).length,
      jobzyn: uniqueJobs.filter(j => j.source.includes('Jobzyn')).length,
      wetech: uniqueJobs.filter(j => j.source.includes('WeTech')).length,
      esnMorocco: uniqueJobs.filter(j => j.source.includes('Morocco Top ESN')).length,
      rekrute: uniqueJobs.filter(j => j.source.includes('Rekrute')).length,
      emploiMa: uniqueJobs.filter(j => j.source.includes('Emploi.ma')).length,
      github: uniqueJobs.filter(j => j.source.includes('GitHub')).length,
      relocate: uniqueJobs.filter(j => j.source === 'Relocate.me').length,
      yc: uniqueJobs.filter(j => j.source.includes('Y Combinator')).length,
      himalayas: uniqueJobs.filter(j => j.source === 'Himalayas').length,
      jobicy: uniqueJobs.filter(j => j.source === 'Jobicy').length,
      wwr: uniqueJobs.filter(j => j.source === 'WeWorkRemotely').length,
      remotive: uniqueJobs.filter(j => j.source === 'Remotive').length,
      remoteok: uniqueJobs.filter(j => j.source === 'RemoteOK').length,
      arbeitnow: uniqueJobs.filter(j => j.source === 'Arbeitnow').length,
      hackernews: uniqueJobs.filter(j => j.source.includes('HackerNews')).length,
    }
  };
  stats.byLevel.other = stats.total - (stats.byLevel.internship + stats.byLevel.entry + stats.byLevel.senior);

  const responseData = {
    query: { domain, keywords, experienceLevel, location, source, workType },
    stats,
    jobs: uniqueJobs
  };

  cache.set(cacheKey, { data: responseData, timestamp: Date.now() });

  return responseData;
}

module.exports = {
  searchJobs,
  DOMAIN_PRESETS,
  TOP_MOROCCO_ESNS
};
