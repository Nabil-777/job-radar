const { z } = require('zod');
const { extractTaxonomySkills, normalizeSkillName } = require('../utils/skillTaxonomy');
const { callLlmJson, hasAnyLlmProvider } = require('./llmClient');

/**
 * Canonical Zod Schema for StructuredResume
 */
const StructuredResumeSchema = z.object({
  basics: z.object({
    fullName: z.string().default(''),
    headline: z.string().default(''),
    email: z.string().default(''),
    phone: z.string().default(''),
    location: z.string().default(''),
    links: z.object({
      linkedin: z.string().default(''),
      github: z.string().default(''),
      portfolio: z.string().default('')
    }).default({}),
    summary: z.string().default('')
  }).default({}),
  education: z.array(z.object({
    institution: z.string().default(''),
    degree: z.string().default(''),
    location: z.string().default(''),
    startDate: z.string().default(''),
    endDate: z.string().default(''),
    highlights: z.array(z.string()).default([])
  })).default([]),
  workExperience: z.array(z.object({
    company: z.string().default(''),
    role: z.string().default(''),
    contractType: z.string().default(''),
    location: z.string().default(''),
    startDate: z.string().default(''),
    endDate: z.string().default(''),
    technologies: z.array(z.string()).default([]),
    bullets: z.array(z.string()).default([])
  })).default([]),
  projects: z.array(z.object({
    name: z.string().default(''),
    role: z.string().default(''),
    url: z.string().default(''),
    technologies: z.array(z.string()).default([]),
    bullets: z.array(z.string()).default([])
  })).default([]),
  skills: z.object({
    languages: z.array(z.string()).default([]),
    frameworks: z.array(z.string()).default([]),
    databases: z.array(z.string()).default([]),
    cloudDevOps: z.array(z.string()).default([]),
    aiCyberData: z.array(z.string()).default([]),
    engineeringPractices: z.array(z.string()).default([])
  }).default({}),
  certifications: z.array(z.object({
    name: z.string().default(''),
    issuer: z.string().default(''),
    date: z.string().default('')
  })).default([]),
  spokenLanguages: z.array(z.object({
    language: z.string().default(''),
    fluency: z.string().default('')
  })).default([])
});

/* ============================================================================
 * Text helpers: accents, dates, section headings
 * ========================================================================== */
const BULLET_RE = /^\s*[•\-▪–—*·●◦►➢✓]\s*/;

function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

const MONTH_NAMES = '(?:janv?|janvier|f[eé]vr?|f[eé]vrier|mars?|avr?|avril|mai|juin|juil?|juillet|ao[uû]t|sept?|septembre|oct|octobre|nov|novembre|d[eé]c|d[eé]cembre|jan|feb|february|march|apr|april|may|jun|june|jul|july|aug|august|sep|september|october|november|dec|december)\\.?';
const MONTH_NUM = {
  jan: 1, janv: 1, janvier: 1, january: 1, feb: 2, fev: 2, fevr: 2, fevrier: 2, february: 2,
  mar: 3, mars: 3, march: 3, apr: 4, avr: 4, avril: 4, april: 4, may: 5, mai: 5,
  jun: 6, juin: 6, june: 6, jul: 7, juil: 7, juillet: 7, july: 7, aug: 8, aout: 8, august: 8,
  sep: 9, sept: 9, septembre: 9, september: 9, oct: 10, octobre: 10, october: 10,
  nov: 11, novembre: 11, november: 11, dec: 12, decembre: 12, december: 12
};
const DATE_TOKEN = `(?:(?:0?[1-9]|1[0-2])\\s*[\\/.]\\s*(?:19|20)\\d{2}|${MONTH_NAMES}\\s+(?:19|20)\\d{2}|(?:19|20)\\d{2})`;
const PRESENT_TOKEN = "(?:pr[eé]sent|present|aujourd['’]hui|actuel(?:lement)?|current|now|en\\s+cours|ongoing)";
const RANGE_SEP = "(?:-|–|—|to|à|au|jusqu['’]à|until)";
const DATE_RANGE_RE = new RegExp(`(?<![\\d/])(${DATE_TOKEN})(?![\\d/])\\s*${RANGE_SEP}\\s*(${DATE_TOKEN}|${PRESENT_TOKEN})(?![\\d/])`, 'i');
const SINGLE_DATE_RE = new RegExp(`(?<![\\d/])(${DATE_TOKEN})(?![\\d/])`, 'i');

/** Normalizes one date token to "MM/YYYY", "YYYY" or "Present". */
function normalizeDateToken(tok) {
  const t = String(tok || '').trim();
  if (!t) return '';
  if (new RegExp(`^${PRESENT_TOKEN}$`, 'i').test(t)) return 'Present';
  let m = t.match(/^(0?[1-9]|1[0-2])\s*[\/.]\s*((?:19|20)\d{2})$/);
  if (m) return `${m[1].padStart(2, '0')}/${m[2]}`;
  m = t.match(/^([A-Za-zéûÉèêôî]+)\.?\s+((?:19|20)\d{2})$/);
  if (m) {
    const mon = MONTH_NUM[stripAccents(m[1]).toLowerCase().replace(/\.$/, '')];
    if (mon) return `${String(mon).padStart(2, '0')}/${m[2]}`;
  }
  m = t.match(/((?:19|20)\d{2})/);
  return m ? m[1] : '';
}

/** Finds "10/2022 - 04/2025", "Jan 2023 – Present", "2021-2024"… */
function extractDateRange(line) {
  const m = String(line || '').match(DATE_RANGE_RE);
  if (!m) return null;
  return { start: normalizeDateToken(m[1]), end: normalizeDateToken(m[2]), text: m[0] };
}

function extractSingleDate(line) {
  const m = String(line || '').match(SINGLE_DATE_RE);
  if (!m) return null;
  return { date: normalizeDateToken(m[1]), text: m[0] };
}

/** Trims dangling separators / empty brackets left after removing a date. */
function cleanSeparators(str) {
  return String(str || '')
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s|,;:–—\-•·]+|[\s|,;:–—\-•·(\[]+$/g, '')
    .trim();
}

function normalizeHeading(line) {
  return stripAccents(String(line || ''))
    .toLowerCase()
    .replace(/&/g, ' et ')
    .replace(/[:：]+\s*$/, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SECTION_ALIASES = {
  summary: ['profil', 'profil professionnel', 'summary', 'professional summary', 'about', 'about me', 'a propos', 'a propos de moi', 'objectif', 'objectif professionnel', 'objective', 'resume professionnel', 'career objective'],
  skills: ['competences', 'competences techniques', 'competences informatiques', 'technical skills', 'skills', 'technologies', 'stack technique', 'technical proficiencies', 'areas of expertise', 'expertise', 'technical expertise', 'core competencies', 'key skills', 'outils', 'tools', 'langages et technologies'],
  workExperience: ['experience', 'experiences', 'experience professionnelle', 'experiences professionnelles', 'work experience', 'professional experience', 'employment', 'employment history', 'parcours professionnel', 'stages', 'stages et experiences', 'experiences et stages', 'internships', 'experience et stages'],
  projects: ['projets', 'projects', 'projets academiques', 'projets personnels', 'personal projects', 'academic projects', 'projets et realisations', 'realisations', 'projets cles', 'key projects', 'technical projects', 'projets techniques', 'projets academiques et personnels'],
  education: ['formation', 'formations', 'education', 'parcours academique', 'diplomes', 'formation et diplomes', 'etudes', 'academic background', 'cursus'],
  certifications: ['certifications', 'certification', 'certificats', 'licences et certifications', 'licenses and certifications'],
  spokenLanguages: ['langues', 'spoken languages', 'langues parlees', 'languages']
};
const HEADING_LOOKUP = new Map();
for (const [sec, aliases] of Object.entries(SECTION_ALIASES)) {
  for (const a of aliases) HEADING_LOOKUP.set(normalizeHeading(a), sec);
}

// Fuzzy heading support: "Projets Personnels & Académiques", "Expériences et Stages", …
const CORE_HEADING_TOKENS = {
  projects: ['projets', 'projet', 'projects', 'project', 'realisations', 'realisation'],
  workExperience: ['experience', 'experiences', 'stages', 'stage', 'employment', 'internships', 'internship'],
  education: ['formation', 'formations', 'education', 'etudes', 'diplomes', 'diplome', 'cursus'],
  skills: ['competences', 'competence', 'skills', 'skill', 'technologies', 'expertise', 'outils', 'tools'],
  certifications: ['certifications', 'certification', 'certificats'],
  summary: ['profil', 'summary', 'about', 'objectif', 'objective']
};
const FILLER_HEADING_TOKENS = new Set(['et', 'and', 'de', 'des', 'du', 'les', 'professionnelle', 'professionnelles', 'professionnel', 'professional', 'personnels', 'personnel', 'personal', 'academiques', 'academique', 'academic', 'techniques', 'technique', 'technical', 'informatiques', 'cles', 'key', 'work', 'parcours', 'main', 'principaux', 'principales', 'selected', 'selectionnes']);

function fuzzyHeading(key) {
  const tokens = key.split(' ').filter(Boolean);
  if (tokens.length === 0 || tokens.length > 5) return null;
  let section = null;
  for (const tok of tokens) {
    const core = Object.entries(CORE_HEADING_TOKENS).find(([, list]) => list.includes(tok));
    if (core) { section = section || core[0]; continue; }
    if (!FILLER_HEADING_TOKENS.has(tok)) return null;
  }
  return section;
}

const SPOKEN_LANG_DEFS = [
  { name: 'Arabic', re: /\b(arabe|arabic|arabia)\b/i },
  { name: 'French', re: /\b(fran[cç]ais|french)\b/i },
  { name: 'English', re: /\b(anglais|english)\b/i },
  { name: 'Spanish', re: /\b(espagnol|spanish)\b/i },
  { name: 'German', re: /\b(allemand|german)\b/i },
  { name: 'Amazigh', re: /\b(amazigh|berb[eè]re)\b/i },
  { name: 'Italian', re: /\b(italien|italian)\b/i }
];

/** Sub-headings emitted by multi-column resume layouts ("Languages Backend"). */
function isLayoutSubheading(line) {
  const l = line.trim();
  if (l.length > 45 || /[,;]/.test(l)) return false;
  return /^(languages?|langages?)\s+(backend|frontend|front-end|back-end|&\s*\w+|et\s+\w+)$/i.test(l);
}

/** Detects a section heading; ambiguous "Languages" is resolved by looking ahead. */
function detectHeader(line, lookahead = []) {
  const l = line.trim();
  if (!l || l.length > 50 || BULLET_RE.test(l)) return null;
  if (isLayoutSubheading(l)) return 'skills';
  const key = normalizeHeading(l);
  const sec = HEADING_LOOKUP.get(key) || fuzzyHeading(key);
  if (!sec) return null;
  if (sec === 'spokenLanguages' && key === 'languages') {
    const next = lookahead.slice(0, 3).join(' ');
    return SPOKEN_LANG_DEFS.some(d => d.re.test(next)) ? 'spokenLanguages' : 'skills';
  }
  return sec;
}

function segmentSections(lines) {
  const sections = { preamble: [], summary: [], skills: [], workExperience: [], projects: [], education: [], certifications: [], spokenLanguages: [] };
  let current = 'preamble';
  for (let i = 0; i < lines.length; i++) {
    const hdr = detectHeader(lines[i], lines.slice(i + 1, i + 4));
    if (hdr) { current = hdr; continue; }
    sections[current].push(lines[i]);
  }
  return sections;
}

/** "principles." / "clients." — layout leftovers, never real entries. */
function isOrphanFragment(line) {
  const words = line.trim().split(/\s+/);
  return words.length <= 2 && /[.,;]$/.test(line.trim()) && !/\d/.test(line);
}

function dedupeSkills(list) {
  const seen = new Set();
  const out = [];
  const lowered = new Set((list || []).map(s => String(s).toLowerCase()));
  for (const s of list || []) {
    const k = String(s).trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    if (k === 'scrum' && lowered.has('agile / scrum')) continue;
    if (k === 'github' && lowered.has('github actions')) continue;
    seen.add(k);
    out.push(String(s).trim());
  }
  return out;
}

function sanitizeNullsToDefaults(val) {
  if (val === null || val === undefined) return '';
  if (Array.isArray(val)) return val.filter(x => x != null).map(sanitizeNullsToDefaults);
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      if (v === null || v === undefined) continue;
      out[k] = sanitizeNullsToDefaults(v);
    }
    return out;
  }
  return val;
}

/**
 * Parses raw reconstructed PDF text into canonical StructuredResume JSON object.
 * Attempts LLM extraction first (if key configured), falls back to Deterministic Bilingual Engine.
 */
async function parseResumeText(rawText) {
  if (!rawText || rawText.trim().length === 0) {
    throw new Error('No text content available to parse.');
  }

  // 1. Try LLM Structured Extraction if API key is present
  let llmResult = null;

  if (hasAnyLlmProvider()) {
    try {
      llmResult = await extractWithLLM(rawText);
    } catch (e) {
      console.warn('[CV Parser] LLM extraction failed, using deterministic parser:', e.message);
    }
  }

  if (llmResult) {
    const validated = StructuredResumeSchema.safeParse(sanitizeNullsToDefaults(llmResult));
    if (validated.success) {
      return validated.data;
    }
  }

  // 2. Deterministic Bilingual Section & Entity Extractor (Offline Engine)
  const deterministicResult = parseDeterministic(rawText);
  return StructuredResumeSchema.parse(deterministicResult);
}

/**
 * LLM Structured Extractor via JSON Mode
 */
async function extractWithLLM(rawText) {
  const prompt = `You are a world-class resume parser.
Extract the candidate's resume text below into the EXACT JSON schema provided.
CRITICAL RULES:
1. NEVER invent or hallucinate companies, degrees, dates, or projects that do not exist in the text.
2. Preserve the candidate's exact wording and language (French or English) for bullet points and descriptions.
3. Normalize all dates to YYYY-MM or YYYY if possible, or keep as written.
4. Categorize technical skills strictly into languages, frameworks, databases, cloudDevOps, and aiCyberData.

Exact Target JSON Schema:
{
  "basics": {
    "fullName": "string",
    "headline": "string",
    "email": "string",
    "phone": "string",
    "location": "string",
    "links": { "linkedin": "string", "github": "string", "portfolio": "string" },
    "summary": "string"
  },
  "education": [
    { "institution": "string", "degree": "string", "location": "string", "startDate": "string", "endDate": "string", "highlights": ["string"] }
  ],
  "workExperience": [
    { "company": "string", "role": "string", "contractType": "string", "location": "string", "startDate": "string", "endDate": "string", "technologies": ["string"], "bullets": ["string"] }
  ],
  "projects": [
    { "name": "string", "role": "string", "url": "string", "technologies": ["string"], "bullets": ["string"] }
  ],
  "skills": {
    "languages": ["string"],
    "frameworks": ["string"],
    "databases": ["string"],
    "cloudDevOps": ["string"],
    "aiCyberData": ["string"],
    "engineeringPractices": ["string"]
  },
  "certifications": [
    { "name": "string", "issuer": "string", "date": "string" }
  ],
  "spokenLanguages": [
    { "language": "string", "fluency": "string" }
  ]
}

Candidate Resume Text:
${rawText.slice(0, 10000)}

Respond ONLY with valid raw JSON:`;

  const response = await callLlmJson({ prompt, timeoutMs: 25000, context: 'CV Parser' });
  return response?.data || null;
}

/* ============================================================================
 * Deterministic bilingual (FR/EN) extractor — never invents data.
 * Anything not found in the CV stays empty so the renderer can omit it.
 * ========================================================================== */
const CITY_RE = /\b(Casablanca|Rabat|Marrakech|Tanger|Tangier|F[eè]s|Oujda|Agadir|K[eé]nitra|T[eé]touan|Sal[eé]|Mekn[eè]s|Mohammedia|El Jadida|Benguerir|Khouribga|Taza|Safi|Nador|Beni Mellal|Settat|Paris|Lyon|Lille|Toulouse|Bordeaux|Nantes|Montr[eé]al|Bruxelles|Remote|T[eé]l[eé]travail)\b/i;
const INSTITUTION_RE = /(universit|[eé]cole|school|institut|facult[eé]|ensa|ensias|encg|emi\b|ehtp|inpt|um6p|1337|\b42\b|lyc[eé]e|coll[eè]ge|academy|acad[eé]mie|campus|polytech)/i;
const DEGREE_RE = /(dipl[oô]me|ing[eé]nieur|architecte|licence|bachelor|master|mast[eè]re|bac\s*\+|cycle|d\.?u\.?t|b\.?t\.?s|doctorat|phd|certificat|titre|engineer|degree)/i;
const ROLE_KEYWORD_RE = /\b(developer|d[eé]veloppeur|engineer|ing[eé]nieur|architect|consultant|stagiaire|intern(ship)?|lead|full-?stack|backend|frontend|devops|data|ai|web|mobile)\b/i;

function splitHeaderParts(text) {
  const raw = String(text || '').trim();
  if (/\s*\|\s*|\s+[–—]\s+|\s+-\s+|\s+@\s+|\s+chez\s+|\s+at\s+/i.test(raw)) {
    return raw
      .split(/\s*\|\s*|\s+[–—]\s+|\s+-\s+|\s+@\s+|\s+chez\s+|\s+at\s+/i)
      .map(p => p.trim())
      .filter(Boolean);
  }
  if (raw.includes(',')) {
    const parts = raw.split(/\s*,\s*/).map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2) return parts;
  }
  return [raw].filter(Boolean);
}

function splitList(text) {
  return String(text || '')
    .split(/\s*[,;·•|]\s*|\s+\/\s+/)
    .map(s => s.replace(/^[()\s]+|[()\s]+$/g, '').trim())
    .filter(s => s && s.length <= 40);
}

function mergeTech(explicit, detected) {
  const out = [];
  const seen = new Set();
  const push = (t) => {
    const name = normalizeSkillName(t) || t;
    const k = name.toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(name);
  };
  (explicit || []).forEach(push);
  (detected || []).forEach(push);
  // "C++98" supersedes the generic "C++" entry
  const specific = out.filter(t => /^c\+\+\d+/i.test(t));
  return specific.length ? out.filter(t => t.toLowerCase() !== 'c++') : out;
}

const SENTENCE_END_RE = /[.!?…:;]\s*$/;

/**
 * A wrapped line continues the previous bullet only when that bullet is still
 * "open" (no terminal punctuation). Lowercase titles like "ft_irc | C++98" are
 * therefore never swallowed, and stray fragments ("principles.") are never
 * glued onto an already complete sentence.
 */
function looksLikeContinuation(line, prevBullet = '') {
  const l = line.trim();
  if (l.includes('|')) return false;
  if (isOrphanFragment(l)) return true;
  return /^[a-zà-ÿ]/.test(l) && !!prevBullet && !SENTENCE_END_RE.test(prevBullet);
}

function appendToLastBullet(entry, line) {
  if (!entry || !entry.bullets.length) return;
  const last = entry.bullets[entry.bullets.length - 1];
  if (SENTENCE_END_RE.test(last) && isOrphanFragment(line)) return; // drop parser artifact
  entry.bullets[entry.bullets.length - 1] = `${last} ${line.trim()}`.replace(/\s+/g, ' ');
}

function lastBullet(entry) {
  return entry && entry.bullets && entry.bullets.length ? entry.bullets[entry.bullets.length - 1] : '';
}

function parseExperienceEntries(lines) {
  const entries = [];
  let current = null;
  let pending = null;
  let pendingBullets = [];

  const splitPendingHeader = (hdr) => {
    const parts = splitHeaderParts(hdr);
    if (parts.length >= 2) return { role: parts[0], company: parts[1], location: parts[2] || '' };
    return { role: hdr, company: '', location: '' };
  };

  const pushOrContinueParagraph = (bucket, line) => {
    const last = bucket.length ? bucket[bucket.length - 1] : '';
    if (last && (!SENTENCE_END_RE.test(last) || looksLikeContinuation(line, last))) {
      bucket[bucket.length - 1] = `${last} ${line}`.replace(/\s+/g, ' ');
    } else {
      bucket.push(line);
    }
  };

  const start = (range, rest) => {
    if (current) entries.push(finalizeExperience(current));
    const parts = splitHeaderParts(rest);
    let role = '';
    let company = '';
    let location = '';
    if (pending && parts.length) {
      role = pending;
      company = parts[0];
      location = parts[1] || '';
    } else if (parts.length >= 2) {
      [role = '', company = '', location = ''] = parts;
    } else if (parts.length === 1) {
      if (parts[0].includes(',')) {
        const sub = parts[0].split(/\s*,\s*/);
        role = sub[0];
        company = sub[1];
        location = sub[2] || '';
      } else if (ROLE_KEYWORD_RE.test(parts[0])) {
        role = parts[0];
      } else {
        company = parts[0];
      }
    } else if (pending) {
      const hdr = splitPendingHeader(pending);
      role = hdr.role;
      company = hdr.company;
      location = hdr.location;
    }
    const cityInCompany = company.match(CITY_RE);
    if (!location && cityInCompany && company.length > cityInCompany[0].length + 2) {
      location = cityInCompany[0];
      company = cleanSeparators(company.replace(cityInCompany[0], ''));
    }
    const awaitHeader = !rest && !role;
    const carriedBullets = pendingBullets.slice();
    pending = null;
    pendingBullets = [];
    current = {
      role, company, location,
      contractType: detectContractType(`${rest} ${role}`),
      startDate: range.start,
      endDate: range.end || '',
      bullets: carriedBullets,
      awaitHeader
    };
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (BULLET_RE.test(line)) {
      const text = line.replace(BULLET_RE, '').trim();
      if (current) current.bullets.push(text);
      else if (pending) pendingBullets.push(text);
      continue;
    }
    const range = extractDateRange(line) || (() => {
      const s = extractSingleDate(line);
      return s ? { start: s.date, end: '', text: s.text } : null;
    })();
    if (range && line.length <= 140) {
      start(range, cleanSeparators(line.replace(range.text, '')));
      continue;
    }
    if (current && current.awaitHeader && line.length <= 140) {
      const parts = splitHeaderParts(line);
      [current.role = '', current.company = '', current.location = ''] = parts;
      current.contractType = detectContractType(line) || current.contractType;
      current.awaitHeader = false;
      continue;
    }
    if (current && !current.location && CITY_RE.test(line) && line.length < 30) {
      current.location = line;
      continue;
    }
    if (current && current.bullets.length === 0 && !current.company) {
      if (line.length <= 70 && !/[.!?]$/.test(line)) {
        const parts = splitHeaderParts(line);
        current.company = parts[0];
        if (parts[1] && !current.location) current.location = parts[1];
        continue;
      }
    }
    if (current && looksLikeContinuation(line, lastBullet(current))) {
      appendToLastBullet(current, line);
      continue;
    }
    // New section header before its date line (2-column PDF layout)
    if (!SENTENCE_END_RE.test(line) && line.length <= 95 && line.split(/\s+/).length <= 10 && ROLE_KEYWORD_RE.test(line) && (line.includes(',') || splitHeaderParts(line).length >= 2)) {
      if (current && current.bullets.length > 0) {
        entries.push(finalizeExperience(current));
        current = null;
      }
      if (!current) {
        pending = line;
        pendingBullets = [];
        continue;
      }
    }
    if (current) {
      if (current.bullets.length > 0) {
        if (SENTENCE_END_RE.test(lastBullet(current))) current.bullets.push(line);
        else appendToLastBullet(current, line);
      } else {
        current.bullets.push(line);
      }
      continue;
    }
    if (pending && (pendingBullets.length > 0 || line.length > 45 || SENTENCE_END_RE.test(line))) {
      pushOrContinueParagraph(pendingBullets, line);
    } else if (line.length <= 95) {
      pending = line;
      pendingBullets = [];
    }
  }
  if (current) entries.push(finalizeExperience(current));
  return entries;
}

function finalizeExperience(exp) {
  const { awaitHeader, ...rest } = exp;
  const text = `${exp.role} ${exp.bullets.join(' ')}`;
  return {
    ...rest,
    bullets: exp.bullets.filter(b => b.length > 3),
    technologies: mergeTech([], extractTaxonomySkills(text).allDetected).slice(0, 8)
  };
}

function parseProjectEntries(lines) {
  const projects = [];
  let current = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (BULLET_RE.test(line)) {
      if (current) current.bullets.push(line.replace(BULLET_RE, '').trim());
      continue;
    }
    const techLine = line.match(/^(?:technologies?|tech(?:nical)?\s*stack|stack|environnement|outils|tools)\s*[:：-]\s*(.+)$/i);
    if (techLine && current) {
      current.explicitTech.push(...splitList(techLine[1]));
      continue;
    }
    if (current && looksLikeContinuation(line, lastBullet(current))) {
      appendToLastBullet(current, line);
      continue;
    }
    if (line.length <= 130) {
      if (current) projects.push(finalizeProject(current));
      const urlMatch = line.match(/(?:https?:\/\/|github\.com\/)[^\s|,;)]+/i);
      let title = line.replace(urlMatch ? urlMatch[0] : '', '');
      const range = extractDateRange(title);
      if (range) title = title.replace(range.text, '');
      title = cleanSeparators(title);

      let name = title;
      let stack = '';
      const pipeMatch = title.match(/^(.+?)\s*(?:\||[–—:]|\s-\s)\s*(.+)$/);
      if (pipeMatch) {
        name = pipeMatch[1];
        stack = pipeMatch[2];
      } else if (title.includes(',')) {
        const commaIdx = title.indexOf(',');
        name = title.slice(0, commaIdx);
        stack = title.slice(commaIdx + 1);
      }
      name = cleanSeparators(name);

      current = {
        name,
        role: '',
        url: urlMatch ? (urlMatch[0].startsWith('http') ? urlMatch[0] : `https://${urlMatch[0]}`) : '',
        explicitTech: stack ? splitList(stack) : [],
        bullets: []
      };
    } else if (current) {
      current.bullets.push(line);
    }
  }
  if (current) projects.push(finalizeProject(current));
  return projects.filter(p => p.name && p.name.length > 1);
}

function finalizeProject(proj) {
  const { explicitTech, ...rest } = proj;
  const text = `${proj.name} ${proj.bullets.join(' ')}`;
  return {
    ...rest,
    bullets: proj.bullets.filter(b => b.length > 3),
    technologies: mergeTech(explicitTech, extractTaxonomySkills(text).allDetected).slice(0, 10)
  };
}

function assignEducationText(entry, text) {
  const parts = splitHeaderParts(text);
  for (const part of parts) {
    const city = part.match(CITY_RE);
    if (INSTITUTION_RE.test(part) && !entry.institution) {
      entry.institution = part;
    } else if (DEGREE_RE.test(part) && !entry.degree) {
      entry.degree = part;
    } else if (city && part.length <= city[0].length + 12 && !entry.location) {
      entry.location = part;
    } else if (!entry.degree && DEGREE_RE.test(part)) {
      entry.degree = part;
    } else if (!entry.institution && INSTITUTION_RE.test(part)) {
      entry.institution = part;
    } else if (!entry.degree) {
      entry.degree = part;
    } else if (!entry.institution) {
      entry.institution = part;
    }
  }
}

function parseEducationEntries(lines) {
  const list = [];
  let current = null;
  let pending = null;
  const blank = () => ({ institution: '', degree: '', location: '', startDate: '', endDate: '', highlights: [] });

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (BULLET_RE.test(line)) {
      if (current) current.highlights.push(line.replace(BULLET_RE, '').trim());
      continue;
    }
    const range = extractDateRange(line);
    const single = !range ? extractSingleDate(line) : null;
    if (range || single) {
      if (current && (current.institution || current.degree)) list.push(current);
      current = blank();
      current.startDate = range ? range.start : '';
      current.endDate = range ? range.end : single.date;
      const rest = cleanSeparators(line.replace((range || single).text, ''));
      if (pending) { assignEducationText(current, pending); pending = null; }
      if (rest) assignEducationText(current, rest);
      continue;
    }
    if (current && (!current.institution || !current.degree) && current.highlights.length === 0 && !INSTITUTION_RE.test(line) && !DEGREE_RE.test(line)) {
      assignEducationText(current, line);
      continue;
    }
    if (current && !current.location && CITY_RE.test(line) && line.length < 40 && current.highlights.length === 0) {
      current.location = line.trim();
      continue;
    }
    if (current && looksLikeContinuation(line, current.highlights[current.highlights.length - 1] || '')) {
      if (current.highlights.length) current.highlights[current.highlights.length - 1] += ` ${line}`;
      continue;
    }
    if (INSTITUTION_RE.test(line) || DEGREE_RE.test(line)) {
      if (current && (current.institution || current.degree)) list.push(current);
      current = blank();
      assignEducationText(current, line);
    } else {
      pending = line;
    }
  }
  if (current && (current.institution || current.degree)) list.push(current);
  return list.filter(e => e.institution || e.degree);
}

function detectContractType(str) {
  const l = String(str || '').toLowerCase();
  if (/\bpfe\b/.test(l)) return 'Stage PFE';
  if (/\bpfa\b/.test(l)) return 'Stage PFA';
  if (/\b(stage|stagiaire|intern(ship)?)\b/.test(l)) return 'Stage';
  if (/\b(freelance|ind[eé]pendant)\b/.test(l)) return 'Freelance';
  if (/\bcdd\b/.test(l)) return 'CDD';
  if (/\bcdi\b/.test(l)) return 'CDI';
  if (/\balternance\b/.test(l)) return 'Alternance';
  return '';
}

function parseSpokenLanguages(lines) {
  const out = [];
  const seen = new Set();
  for (const line of lines) {
    const matches = [];
    for (const def of SPOKEN_LANG_DEFS) {
      const m = line.match(def.re);
      if (m && m.index != null) {
        matches.push({ def, index: m.index, matchText: m[0] });
      }
    }
    matches.sort((a, b) => a.index - b.index);

    if (matches.length > 0) {
      for (let i = 0; i < matches.length; i++) {
        const cur = matches[i];
        if (seen.has(cur.def.name)) continue;
        seen.add(cur.def.name);
        const nextIndex = (i + 1 < matches.length) ? matches[i + 1].index : line.length;
        const segment = line.slice(cur.index, nextIndex);
        const fluency = segment
          .replace(cur.def.re, '')
          .replace(/^[\s:–—\-()/,|]+|[\s:–—\-()/,|]+$/g, '')
          .replace(/\(\s*\)/g, '')
          .trim();
        out.push({ language: cur.def.name, fluency });
      }
    } else {
      const chunks = line.split(/[;|•]|,(?![^()]*\))/);
      for (const chunk of chunks) {
        for (const def of SPOKEN_LANG_DEFS) {
          const m = chunk.match(def.re);
          if (!m || seen.has(def.name)) continue;
          seen.add(def.name);
          const fluency = chunk.replace(def.re, '').replace(/^[\s:–—\-()]+|[\s:–—\-]+$/g, '').replace(/\(\s*\)/g, '').trim();
          out.push({ language: def.name, fluency });
        }
      }
    }
  }
  return out;
}

function parseCertifications(lines) {
  return lines
    .map(l => l.replace(BULLET_RE, '').trim())
    .filter(l => l.length > 4 && !isOrphanFragment(l))
    .slice(0, 8)
    .map(l => {
      const d = extractSingleDate(l);
      const text = cleanSeparators(d ? l.replace(d.text, '') : l);
      const parts = splitHeaderParts(text);
      return { name: parts[0] || text, issuer: parts[1] || '', date: d ? d.date : '' };
    });
}

function parseContactBlock(rawText, preamble) {
  const head = preamble.slice(0, 8).join('\n');
  const noEmails = rawText.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ');
  const emailMatch = (head.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/) || rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/));
  const phoneRe = /(?:\+|00)\d[\d\s.()-]{7,18}\d|\b0[5-7](?:[\s.-]?\d{2}){4}\b/;
  const phoneMatch = head.match(phoneRe) || rawText.match(phoneRe);
  const linkedin = noEmails.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9_%.-]+/i);
  const github = noEmails.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_.-]+/i);
  const portfolio = noEmails.match(/(?:https?:\/\/|www\.)(?!(?:[a-z]{2,3}\.)?(?:www\.)?(?:linkedin|github)\.com)[^\s|,;)]+/i);
  const toUrl = (m) => (m ? (/^https?:\/\//i.test(m[0]) ? m[0] : `https://${m[0].replace(/^www\./i, 'www.')}`).replace(/[.,;]+$/, '') : '');

  let location = '';
  for (const l of preamble.slice(0, 8)) {
    const cleanL = l
      .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ')
      .replace(/(?:\+|00)\d[\d\s.()-]{7,18}\d|\b0[5-7](?:[\s.-]?\d{2}){4}\b/g, ' ')
      .replace(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?(?:linkedin|github)\.com[^\s|,;)]*/gi, ' ')
      .replace(/https?:\/\/[^\s|,;)]+/gi, ' ')
      .trim();

    for (const seg of cleanL.split(/\s*[|•·]\s*/)) {
      if (CITY_RE.test(seg) || /\b(maroc|morocco|france|canada|belgique)\b/i.test(seg)) {
        if (seg.length <= 50 && !/\d{3}/.test(seg)) { location = seg.trim(); break; }
      }
    }
    if (location) break;
  }
  return {
    email: emailMatch ? emailMatch[0] : '',
    phone: phoneMatch ? phoneMatch[0].replace(/\s+/g, ' ').trim() : '',
    linkedin: toUrl(linkedin),
    github: toUrl(github),
    portfolio: toUrl(portfolio),
    location
  };
}

function isContactish(l) {
  return /@|https?:|www\.|linkedin|github|\+?\d[\d\s.-]{6,}/i.test(l) || l.includes('|');
}

function parseDeterministic(rawText) {
  const lines = rawText.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const sections = segmentSections(lines);
  const pre = sections.preamble;

  // Identity: first plausible "Firstname Lastname" line, then a title-like line
  let fullName = '';
  let headline = '';
  for (let i = 0; i < Math.min(pre.length, 6); i++) {
    const l = pre[i];
    if (isContactish(l) || /\d/.test(l)) continue;
    if (/\b(cv|resume|curriculum)\b/i.test(l)) continue;

    // Check if line contains a title/name separator: "Software Engineer, Nabil Baghoughi"
    if (l.includes(',') || /\s+[–—|-]\s+/.test(l)) {
      const parts = l.split(/\s*,\s*|\s+[–—|-]\s+/).map(p => p.trim()).filter(Boolean);
      if (parts.length === 2) {
        if (ROLE_KEYWORD_RE.test(parts[0]) && !ROLE_KEYWORD_RE.test(parts[1])) {
          headline = parts[0];
          fullName = parts[1];
          break;
        } else if (ROLE_KEYWORD_RE.test(parts[1]) && !ROLE_KEYWORD_RE.test(parts[0])) {
          fullName = parts[0];
          headline = parts[1];
          break;
        }
      }
    }

    const words = l.split(/\s+/);
    if (words.length >= 2 && words.length <= 5 && l.length <= 45) {
      fullName = l;
      const next = pre[i + 1];
      if (next && !isContactish(next) && next.length <= 70 && !/\d{4}/.test(next)) headline = next;
      break;
    }
  }

  const contact = parseContactBlock(rawText, pre);

  const summaryLines = [
    ...sections.summary,
    ...pre.filter(l => l.length > 60 && !isContactish(l) && l !== headline && l !== fullName)
  ];

  const workExperience = parseExperienceEntries(sections.workExperience);
  const projects = parseProjectEntries(sections.projects);
  const education = parseEducationEntries(sections.education);

  // Skills: trust the dedicated section; fall back to the whole text only if absent
  const skillsSource = sections.skills.length ? sections.skills.join('\n') : rawText;
  const fromSection = extractTaxonomySkills(skillsSource).byCategory;
  const fromEntries = extractTaxonomySkills(
    [...workExperience, ...projects].map(e => `${(e.technologies || []).join(' ')}`).join(' ')
  ).byCategory;
  const cat = (k, max) => dedupeSkills([...(fromSection[k] || []), ...(fromEntries[k] || [])]).slice(0, max);

  return {
    basics: {
      fullName,
      headline,
      email: contact.email,
      phone: contact.phone,
      location: contact.location,
      links: { linkedin: contact.linkedin, github: contact.github, portfolio: contact.portfolio },
      summary: summaryLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600)
    },
    education,
    workExperience,
    projects,
    skills: {
      languages: cat('languages', 12),
      frameworks: cat('frameworks', 14),
      databases: cat('databases', 8),
      cloudDevOps: cat('cloudDevOps', 12),
      aiCyberData: cat('aiCyberData', 10),
      engineeringPractices: cat('engineeringPractices', 10)
    },
    certifications: parseCertifications(sections.certifications),
    spokenLanguages: parseSpokenLanguages(sections.spokenLanguages)
  };
}

module.exports = {
  StructuredResumeSchema,
  parseResumeText,
  SPOKEN_LANG_DEFS,
  extractDateRange,
  normalizeDateToken
};
