const axios = require('axios');
const cheerio = require('cheerio');
const { parsePostedDate, formatPostedDateLabel, isFreshPosting } = require('../../utils/parsePostedDate');
const { generateFingerprint } = require('../../utils/fingerprint');
const { extractTaxonomySkills } = require('../../utils/skillTaxonomy');

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.4; rv:125.0) Gecko/20100101 Firefox/125.0',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
];

let uaIdx = 0;
function getRandomUserAgent() {
  uaIdx = (uaIdx + 1) % USER_AGENTS.length;
  return USER_AGENTS[uaIdx];
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Detect experience level from title and tags uniformly across providers
 */
function detectExperienceLevel(title = '', tags = []) {
  const lowerTitle = String(title).toLowerCase();
  const lowerTags = (Array.isArray(tags) ? tags : []).map(t => String(t).toLowerCase());

  const isIntern = lowerTitle.includes('stage') ||
                   lowerTitle.includes('pfe') ||
                   lowerTitle.includes('stagiaire') ||
                   lowerTitle.includes('intern') ||
                   lowerTags.includes('internship') ||
                   lowerTags.includes('trainee');

  const isJunior = lowerTitle.includes('junior') ||
                   lowerTitle.includes('entry') ||
                   lowerTitle.includes('débutant') ||
                   lowerTitle.includes('bac+') ||
                   lowerTags.includes('junior');

  const isSenior = lowerTitle.includes('senior') ||
                   lowerTitle.includes('lead') ||
                   lowerTitle.includes('principal') ||
                   lowerTitle.includes('confirmé') ||
                   lowerTitle.includes('expert') ||
                   lowerTags.includes('senior');

  if (isIntern) return 'Internship';
  if (isJunior) return 'Entry Level / Junior';
  if (isSenior) return 'Senior';
  return 'Entry / Mid';
}

/**
 * Uniform contract type detection
 */
function detectContractType(title = '', tags = [], description = '') {
  const cleanTitle = String(title || '').replace(/\b(early|late|seed|growth)[\s-]stage\b/gi, '');
  const tagStr = (Array.isArray(tags) ? tags.join(' ') : String(tags || '')).replace(/\b(early|late|seed|growth)[\s-]stage\b/gi, '');
  const descSnippet = String(description || '').slice(0, 500).replace(/\b(early|late|seed|growth)[\s-]stage\b/gi, '');

  const titleTags = `${cleanTitle} ${tagStr}`;

  // 1. Stage / PFE / Internship
  const isStageTitleOrTag = /\b(stage|pfe|intern|internship|stagiaire|trainee|alternance|alternant|apprenti|apprentissage)\b/i.test(titleTags);
  const isStageDesc = /\b(offre de stage|contrat de stage|stage pfe|stage de fin d[\x27\u2019]?[eé]tudes|stage pr[eé]-embauche|internship program|summer intern)\b/i.test(descSnippet);

  // If title explicitly specifies CDI (e.g., "Software Engineer CDI") and no stage in title, prefer CDI
  const hasExplicitCdiInTitle = /\b(cdi|full-time|permanent)\b/i.test(cleanTitle) && !/\b(stage|pfe|stagiaire|intern)\b/i.test(cleanTitle);

  if ((isStageTitleOrTag || isStageDesc) && !hasExplicitCdiInTitle) {
    return 'Stage / PFE';
  }

  // 2. Freelance / B2B
  const isFreelance = /\b(freelance|freelancer|b2b|contractor|ind[eé]pendant|prestation)\b/i.test(titleTags);
  if (isFreelance) {
    return 'Freelance / B2B';
  }

  // 3. CDD
  const isCdd = /\b(cdd|fixed-term|temporary)\b/i.test(titleTags);
  if (isCdd) {
    return 'CDD';
  }

  return 'CDI';
}

/**
 * Standard Job Normalizer guaranteeing identical schema and strict date parsing across all providers
 */
function createJob(raw = {}) {
  const title = String(raw.title || '').trim();
  const company = String(raw.company || 'Unknown Company').trim();
  const location = String(raw.location || 'Remote / Worldwide').trim();
  const url = String(raw.url || '').trim();
  const source = String(raw.source || 'Scraper').trim();

  // Strict Date Resolution: never fall back to now silently
  const rawDate = raw.date !== undefined ? raw.date : (raw.datePosted !== undefined ? raw.datePosted : (raw.publishedAt || raw.published_at || raw.created_at || raw.postedAt || null));
  const parsedDate = parsePostedDate(rawDate);
  const postedAt = parsedDate ? parsedDate.toISOString() : null;
  const dateStatus = parsedDate ? 'parsed' : 'unknown';
  const isFresh = isFreshPosting(parsedDate);
  const postedAtLabel = formatPostedDateLabel(parsedDate);

  const isRemote = Boolean(raw.remote || raw.isRemote || location.toLowerCase().includes('remote'));
  const rawTags = Array.isArray(raw.tags)
    ? raw.tags.map(t => String(t).trim()).filter(Boolean)
    : [];

  const rawDesc = String(raw.description || raw.descriptionSnippet || '');
  const fullDescription = rawDesc
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>?/gm, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 8000);

  const descriptionSnippet = fullDescription
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);

  // Auto-detect exact technologies/frameworks from title + description + raw tags
  const { allDetected: detectedTech } = extractTaxonomySkills(`${title} ${fullDescription} ${rawTags.join(' ')}`);
  const seenTags = new Set(rawTags.map(t => t.toLowerCase()));
  const tags = [...rawTags];
  for (const tech of detectedTech) {
    if (!seenTags.has(tech.toLowerCase())) {
      seenTags.add(tech.toLowerCase());
      tags.push(tech);
    }
  }

  // Extract any direct non-placeholder email embedded in the description
  const rawEmailMatches = fullDescription.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g) || [];
  const applyEmails = [...new Set(rawEmailMatches.map(e => e.toLowerCase()).filter(e =>
    !/^(exemple|example|test|noreply|no-reply|donotreply|your|name|email|user)@/.test(e) &&
    !/@(example\.com|email\.com|rekrute\.com|emploi\.ma|dreamjob\.ma|sentry\.io)$/.test(e)
  ))];

  const fp = raw.fingerprint || generateFingerprint({ company, title, location });
  const prefix = source.toLowerCase().replace(/[^a-z0-9]/g, '');
  const id = raw.id || `${prefix}-${fp.slice(0, 10)}`;

  return {
    id,
    title,
    company,
    location,
    url,
    postedAt,
    datePosted: postedAt || '',
    publishedAt: postedAt || '',
    dateRaw: rawDate != null ? String(rawDate) : null,
    dateStatus,
    isFresh,
    postedAtLabel,
    logo: raw.logo || '',
    source,
    experienceLevel: raw.experienceLevel || detectExperienceLevel(title, tags),
    contractType: raw.contractType || raw.contract || ((raw.experienceLevel || detectExperienceLevel(title, tags)) === 'Internship' ? 'Stage / PFE' : detectContractType(title, tags, descriptionSnippet)),
    contract: raw.contractType || raw.contract || ((raw.experienceLevel || detectExperienceLevel(title, tags)) === 'Internship' ? 'Stage / PFE' : detectContractType(title, tags, descriptionSnippet)),
    remote: isRemote,
    isRemote,
    tags,
    detectedTech,
    applyEmails,
    description: fullDescription,
    descriptionSnippet,
    salary: raw.salary || '',
    fingerprint: fp
  };
}

/**
 * Base Scraper providing resilient HTTP fetch with UA rotation, timeout, exponential backoff, and HTML parsing
 */
class BaseScraper {
  constructor(name, options = {}) {
    this.name = name;
    this.timeout = options.timeout || 10000;
  }

  async fetchWithRetry(url, config = {}, maxRetries = 2, baseDelayMs = 250) {
    let lastError = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const headers = {
          'User-Agent': getRandomUserAgent(),
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
          'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
          ...(config.headers || {})
        };

        const res = await axios({
          url,
          timeout: this.timeout,
          ...config,
          headers
        });

        return res;
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          const delay = baseDelayMs * Math.pow(2, attempt);
          await sleep(delay);
        }
      }
    }
    throw lastError;
  }

  async fetchHtml(url, config = {}) {
    const res = await this.fetchWithRetry(url, { ...config, responseType: 'text' });
    return this.parseHtml(res.data);
  }

  /**
   * Walk paginated HTML results: calls onPage($, page) for page 1..maxPages.
   * onPage returns how many result cards the page had; an empty page ends the
   * walk, as does shouldStop() (e.g. once the job limit is reached).
   * A failure on page 1 throws; a failure on a later page just stops.
   */
  async eachPage(urlForPage, maxPages, onPage, shouldStop = () => false) {
    for (let page = 1; page <= maxPages && !shouldStop(); page++) {
      let $;
      try {
        $ = await this.fetchHtml(urlForPage(page));
      } catch (err) {
        if (page === 1) throw err;
        break;
      }
      if (onPage($, page) === 0) break;
    }
  }

  async fetchJson(url, config = {}) {
    const res = await this.fetchWithRetry(url, { ...config, responseType: 'json' });
    return res.data;
  }

  parseHtml(html) {
    return cheerio.load(html || '');
  }

  normalize(raw) {
    return createJob({ ...raw, source: raw.source || this.name });
  }
}


/*
 * Keyword matching shared by all scrapers.
 *
 * The old filters required the whole query as one substring ("software
 * engineer"), which dropped most real titles ("Backend Developer",
 * "Ingénieur DevOps"). Now:
 *  - no query, or the generic default → any tech role (EN + FR)
 *  - otherwise → at least one significant query word appears as a word
 */
const GENERIC_QUERIES = new Set([
  '', 'software engineer', 'software developer', 'developer', 'engineer',
  'informatique', 'it', 'tech', 'développeur', 'developpeur', 'ingénieur informatique'
]);
const GENERIC_WORDS = new Set([
  'software', 'engineer', 'engineering', 'developer', 'development', 'dev', 'développeur', 'developpeur',
  'ingénieur', 'ingenieur', 'informatique', 'job', 'jobs', 'role', 'or', 'and', 'et', 'ou', 'de', 'des',
  'the', 'a', 'en', 'in', 'remote', 'junior', 'senior', 'stage', 'intern', 'internship', 'pfe'
]);
const TECH_ROLE_RE = /\b(developer|developpeur|engineer|ingenieur|software|logiciel|programm\w*|coder|frontend|front[- ]end|backend|back[- ]end|full[- ]?stack|devops|devsecops|sre|cloud|aws|azure|gcp|data|machine learning|deep learning|ml|ai|ia|llm|nlp|cyber\w*|security|securite|pentest\w*|soc|qa|quality assurance|test\w*|automation|mobile|android|ios|flutter|react|angular|vue|node(?:\.?js)?|java|javascript|typescript|python|php|laravel|symfony|django|\.net|dotnet|c#|c\+\+|golang|rust|kotlin|swift|web|webmaster|ux|ui|it|informatique|support technique|helpdesk|help desk|reseau\w*|network\w*|systeme\w*|sysadmin|administrateur|database|dba|sql|bi|power ?bi|analyst|analyste|architect\w*|tech lead|cto|scrum|product owner|erp|sap|odoo|crm|salesforce|blockchain|embedded|embarque|iot|game)\b/;

function normalizeText(text = '') {
  return String(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTechRole(...fields) {
  return TECH_ROLE_RE.test(normalizeText(fields.filter(Boolean).join(' ')));
}

function matchesKeywords(keywords = '', ...fields) {
  const query = normalizeText(keywords).trim();
  if (GENERIC_QUERIES.has(query)) return isTechRole(...fields);

  const haystack = normalizeText(fields.filter(Boolean).join(' '));
  const compact = haystack.replace(/[\s_-]+/g, '');
  const words = query
    .replace(/[()"]/g, ' ')
    .split(/[\s,/|]+/)
    .filter(w => w.length > 1 && !GENERIC_WORDS.has(w));
  // Only generic words (e.g. "junior developer"): fall back to tech relevance
  if (words.length === 0) return isTechRole(...fields);

  return words.some(w => {
    if (new RegExp(`(^|[^a-z0-9+#.])${escapeRe(w)}($|[^a-z0-9+#])`).test(haystack)) return true;
    // compound spellings: "fullstack" vs "full stack", "devops" vs "dev ops"
    if (w.length >= 5 && compact.includes(w)) return true;
    // EN/FR variants of long words: "cybersecurity" ~ "cybersécurité", "security" ~ "sécurité"
    return w.length >= 8 && new RegExp(`(^|[^a-z0-9])${escapeRe(w.slice(0, 7))}`).test(haystack);
  });
}

module.exports = {
  BaseScraper,
  matchesKeywords,
  isTechRole,
  normalizeText,
  createJob,
  detectExperienceLevel,
  detectContractType,
  getRandomUserAgent
};
