const axios = require('axios');
const cheerio = require('cheerio');
const { createJob } = require('./scrapers/baseScraper');
const { generateFingerprint } = require('../utils/fingerprint');
const { shouldIngest } = require('../utils/parsePostedDate');
const { logger } = require('../utils/logger');

const CACHE_TTL_MS = 3 * 60 * 1000;
let cachedResult = null;
let cachedAt = 0;

const HTTP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8'
};

const WWR_FEEDS = [
  { url: 'https://weworkremotely.com/categories/remote-customer-support-jobs.rss', hint: 'support' },
  { url: 'https://weworkremotely.com/categories/all-other-remote-jobs.rss', hint: 'other' },
  { url: 'https://weworkremotely.com/categories/remote-programming-jobs.rss', hint: 'it' },
  { url: 'https://weworkremotely.com/categories/remote-sales-and-marketing-jobs.rss', hint: 'sales' }
];

const REMOTIVE_CATS = ['customer-support', 'software-dev', 'qa', 'writing', 'sales', 'all-others'];

// Regions explicitly compatible with candidates living in Morocco (UTC+0 / UTC+1, EMEA, Africa, Worldwide)
const MOROCCO_POSITIVE_LOC_RE = /\b(worldwide|anywhere|anywhere in the world|global|international|work from anywhere|remote\s*-\s*global|emea|europe\s*[\/,&-]\s*africa|africa|north africa|mena|morocco|maroc|casablanca|rabat|utc\s*[+-]?\s*[01]|gmt\s*[+-]?\s*[01]|cet)\b/i;

// Geo-restrictions that explicitly reject Morocco residents
const GEO_EXCLUSION_LOC_RE = /\b(usa?\s*only|united states(\s*only)?|us\s*\/\s*canada|north america(\s*only)?|americas(\s*only)?|latam(\s*only)?|latin america|south america|apac(\s*only)?|asia[\s-]pacific|eu\s*only|european union\s*only|eea\s*only|uk\s*only|united kingdom|canada\s*only|australia\s*only|new zealand|india\s*only|philippines\s*only|brazil|mexico|germany|deutschland|france\s*only|spain|italy|poland|romania|netherlands|sweden|norway|denmark|finland|switzerland|austria|belgium|ireland|portugal|singapore|japan|korea|china|argentina|colombia|chile|peru|egypt\s*only|nigeria\s*only|kenya\s*only|south africa\s*only)\b/i;

// Title-level country, US state/city, regional code, or non-Moroccan-language restrictions (often hidden on WWR/Jobicy "Anywhere" feeds)
const TITLE_GEO_OR_LANG_EXCLUSION_RE = /\b(us\s*only|usa\s*only|uk\s*only|eu\s*only|canada\s*only|uki\b|dach\b|benelux\b|nordics?\b|anz\b|latam\b|apac\b|mexico|brazil|argentina|colombia|chile|peru|india|philippines|pakistan|vietnam|indonesia|malaysia|singapore|japan|korea|china|taiwan|australia|new zealand|germany|austria|switzerland|netherlands|poland|romania|spain|italy|portugal|sweden|norway|denmark|finland|ireland|scotland|california|texas|oregon|florida|sacramento|new york|chicago|seattle|boston|austin|denver|atlanta|miami|london|berlin|munich|amsterdam|toronto|vancouver|sydney|melbourne|german[\s-]speaking|dutch[\s-]speaking|japanese|korean|mandarin|cantonese|swedish|norwegian|danish|finnish|polish|portuguese|russian|turkish|hindi|vietnamese|thai|tagalog|ukrainian|czech|greek|hebrew|hakha|burmese|karen|swahili|bengali|urdu|punjabi|spanish[\s-]speaking|in\s+spain|in\s+germany|in\s+france|in\s+usa|in\s+uk)\b/i;

const DESC_EXCLUSION_RE = /\b(us\s+citizens?\s+only|must\s+(be\s+)?(located|reside|based|live)\s+in\s+(the\s+)?(us|usa|united states|uk|united kingdom|canada|eu|european union|australia|germany|france)|authorized\s+to\s+work\s+in\s+the\s+(us|usa|united states|uk|canada)|us\s+work\s+authorization\s+required|only\s+accepting\s+(us|usa|uk|canada|eu)\s+(applicants|candidates)|eligible\s+to\s+work\s+in\s+the\s+(us|united states|uk|canada))\b/i;

// Heavy seniority, executive, enterprise sales, or licensed medical/legal titles excluded from entry-level / accessible section
const SENIOR_TITLE_RE = /\b(senior|sr\.?|staff|principal|lead|architect|director|vp|vice president|head of|chief|cto|cfo|coo|ceo|ciso|distinguished|fellow|evp|svp|iii|iv|v\b|manager\s+of\s+engineering|engineering\s+manager|team\s+lead|tech\s+lead|account\s+executive|enterprise\s+account|sales\s+executive|public\s+sector|attorney|lawyer|counsel|physician|doctor|nurse|therapist|pharmacist|dentist|veterinarian|patient\s+enrollment|inpatient|drg\b|health\s+educator|clinical\s+|cpa\b|licensed\s+)\b/i;
const HIGH_YEARS_RE = /\b([5-9]|1[0-5])\+?\s*(years?|yrs?|ans?)\s+(of\s+)?(experience|exp[eé]rience|proven|professional)\b/i;

// Category classifiers
const IT_ENTRY_RE = /\b(developer|engineer|programmer|software|frontend|front-end|backend|back-end|fullstack|full-stack|web\s+dev|mobile|react|node|python|java|php|laravel|wordpress|shopify|webflow|no-?code|qa\b|quality assurance|tester|testing|it\s+support|help\s*desk|helpdesk|tech(nical)?\s+support|sysadmin|devops|cloud|data\s+analyst|sql|cyber|security\s+analyst|junior\s+dev|intern(ship)?|stage)\b/i;
const SUPPORT_RE = /\b(customer\s+support|customer\s+service|customer\s+care|customer\s+success|client\s+support|chat\s+support|email\s+support|live\s+chat|support\s+(specialist|agent|representative|associate|coordinator)|billing\s+support|help\s*desk|technical\s+support|call\s+center|call\s+centre|conseiller\s+client|service\s+client)\b/i;
const AI_DATA_RE = /\b(ai\s+(trainer|tutor|annotator|rater|evaluator|reviewer)|data\s+(annotat|label|rater|eval|curator|collector)|search\s+(quality|engine)\s+rater|ads?\s+quality\s+rater|quality\s+rater|rlhf|llm\s+(trainer|evaluator|annotator)|prompt\s+(writer|evaluator)|transcription|transcriber|content\s+moderat|trust\s*(&|and)\s*safety|online\s+rater)\b/i;
const VA_ADMIN_RE = /\b(virtual\s+assistant|executive\s+assistant|administrative\s+assistant|admin\s+assistant|data\s+entry|back[\s-]?office|operations\s+(assistant|associate|coordinator|specialist)|scheduling|bookkeeping|billing\s+clerk|office\s+assistant|project\s+coordinator|research\s+assistant|recruiting\s+coordinator|hr\s+assistant|assistant(e)?\s+administrati)\b/i;
const CONTENT_SALES_RE = /\b(community\s+(manager|moderator)|social\s+media|content\s+(writer|creator|editor|moderator|specialist)|copywriter|blog\s+writer|seo\s+(assistant|specialist|writer)|translator|translation|interpreter|bilingual|french\s+speaker|arabic\s+speaker|sdr\b|bdr\b|sales\s+(development|representative|assistant|associate)|appointment\s+setter|lead\s+generation|cold\s+caller|marketing\s+(assistant|coordinator|associate)|video\s+editor|graphic\s+design)\b/i;
const BILINGUAL_BONUS_RE = /\b(french|fran[çc]ais|arabic|arabe|bilingual|multilingual|francophone)\b/i;
const ENTRY_SIGNAL_RE = /\b(entry[\s-]?level|junior|jr\.?|intern(ship)?|trainee|graduate|apprentice|no\s+experience|0[\s-]2\s+years?|1[\s-]2\s+years?|beginner|associate|assistant|specialist|agent|representative|coordinator|rater|annotator|moderator|tester|clerk|operator)\b/i;

/**
 * Check if a remote job genuinely accepts applicants based in Morocco
 */
function checkMoroccoRemoteEligibility(job = {}) {
  const loc = String(job.location || '').trim();
  const title = String(job.title || '').trim();
  const desc = String(job.description || job.descriptionSnippet || '').slice(0, 1800);
  const locLower = loc.toLowerCase();

  // Reject explicit US/EU/UK-only restrictions in description
  if (DESC_EXCLUSION_RE.test(desc)) {
    return { eligible: false, badge: '' };
  }

  // Reject explicit geo-only or non-Morocco country/state/language titles
  if (TITLE_GEO_OR_LANG_EXCLUSION_RE.test(title)) {
    return { eligible: false, badge: '' };
  }

  // Explicitly Morocco / Africa / MENA
  if (/\b(morocco|maroc|casablanca|rabat|north africa|mena|africa)\b/i.test(locLower)) {
    return { eligible: true, badge: 'Morocco / Africa Remote', scope: 'morocco' };
  }

  // Explicitly Worldwide / Anywhere / Global
  if (/\b(worldwide|anywhere|global|international|work from anywhere)\b/i.test(locLower)) {
    // Watch out for "Worldwide (except ...)" — rare, safe unless Morocco excluded
    if (/except[^.;]*morocco/i.test(locLower)) return { eligible: false, badge: '' };
    return { eligible: true, badge: 'Worldwide (Morocco OK)', scope: 'worldwide' };
  }

  // Explicitly EMEA or Europe/Africa or UTC+0/+1/GMT/CET
  if (/\b(emea|europe\s*[\/,&-]\s*africa|utc\s*[+-]?\s*[01]|gmt\s*[+-]?\s*[01]|cet)\b/i.test(locLower) && !/\beu\s+only\b/i.test(locLower)) {
    return { eligible: true, badge: 'EMEA / Timezone OK', scope: 'emea' };
  }

  // Generic "Remote" with no country restriction listed
  if (!loc || /^remote(\s*\(?\s*(worldwide|anywhere|global)?\s*\)?)?$/i.test(locLower)) {
    if (GEO_EXCLUSION_LOC_RE.test(title)) return { eligible: false, badge: '' };
    return { eligible: true, badge: 'Worldwide (Morocco OK)', scope: 'worldwide' };
  }

  // Reject single-country or non-Morocco regional restrictions
  if (GEO_EXCLUSION_LOC_RE.test(locLower)) {
    return { eligible: false, badge: '' };
  }

  // Reject pure "Europe" unless paired with EMEA/Africa/Worldwide
  if (/^\s*europe\s*$/i.test(locLower) || /\beurope\s+only\b/i.test(locLower)) {
    return { eligible: false, badge: '' };
  }

  // Fallback check for any positive Morocco signal
  if (MOROCCO_POSITIVE_LOC_RE.test(locLower)) {
    return { eligible: true, badge: 'EMEA / Global OK', scope: 'emea' };
  }

  return { eligible: false, badge: '' };
}

/**
 * Filter for Entry-Level IT OR No-Strict-Requirement / Accessible Remote roles
 */
function classifyRemoteAccessibility(job = {}, sourceHint = '') {
  const title = String(job.title || '').trim();
  const desc = String(job.description || job.descriptionSnippet || '');
  const tagsStr = Array.isArray(job.tags) ? job.tags.join(' ') : '';
  const combined = `${title} ${tagsStr}`;
  const fullText = `${title} ${tagsStr} ${desc.slice(0, 1200)}`;

  // Filter out Senior / Staff / Principal / Lead / Director / 5+ years roles
  if (SENIOR_TITLE_RE.test(title)) {
    // Allow "Community Manager" / "Social Media Manager" if not Senior
    const isAccessibleManager = /\b(community\s+manager|social\s+media\s+manager|account\s+manager)\b/i.test(title) && !/\b(senior|sr\.?|head|director|lead)\b/i.test(title);
    if (!isAccessibleManager) {
      return { accepted: false };
    }
  }
  if (Array.isArray(job.seniority) && job.seniority.length > 0) {
    const senStr = job.seniority.join(' ').toLowerCase();
    if (/(senior|lead|executive|director|principal|staff)/.test(senStr) && !/(entry|junior|intern)/.test(senStr)) {
      return { accepted: false };
    }
  }
  if (job.jobLevel && /senior|executive|director|lead/i.test(String(job.jobLevel))) {
    return { accepted: false };
  }
  if (HIGH_YEARS_RE.test(desc.slice(0, 1500))) {
    return { accepted: false };
  }

  // Identify category & track
  const isAiData = AI_DATA_RE.test(combined) || AI_DATA_RE.test(desc.slice(0, 500));
  const isSupport = SUPPORT_RE.test(combined) || sourceHint === 'support';
  const isVaAdmin = VA_ADMIN_RE.test(combined);
  const isContentSales = CONTENT_SALES_RE.test(combined) || sourceHint === 'sales';
  const isIt = IT_ENTRY_RE.test(combined) || sourceHint === 'it';
  const hasBilingualBonus = BILINGUAL_BONUS_RE.test(fullText);
  const hasEntrySignal = ENTRY_SIGNAL_RE.test(fullText) || /\b(junior|intern|entry|any)\b/i.test(String(job.jobLevel || ''));

  let remoteCategory = '';
  let remoteTrack = 'no-exp'; // 'it-entry' | 'no-exp'
  let accessibilityBadge = 'Entry / No-Degree Friendly';

  if (isAiData) {
    remoteCategory = 'ai-data';
    remoteTrack = 'no-exp';
    accessibilityBadge = 'No-Degree · AI / Data Rater';
  } else if (isSupport && !/\b(software\s+engineer|developer|devops)\b/i.test(title)) {
    remoteCategory = 'support';
    remoteTrack = 'no-exp';
    accessibilityBadge = hasBilingualBonus ? 'Support · FR/EN/AR Bonus' : 'No-Degree · Customer Support';
  } else if (isVaAdmin) {
    remoteCategory = 'va-admin';
    remoteTrack = 'no-exp';
    accessibilityBadge = 'No-Degree · VA & Admin';
  } else if (isContentSales && !/\b(software\s+engineer|developer|backend|frontend)\b/i.test(title)) {
    remoteCategory = 'content-sales';
    remoteTrack = 'no-exp';
    accessibilityBadge = hasBilingualBonus ? 'Bilingual · Content / Sales' : 'Accessible · Content / Sales';
  } else if (isIt) {
    // For IT roles, keep junior/intern/QA/support/no-code/entry-friendly (exclude specialized mid-heavy roles if no entry signal and clearly specialized)
    const isHeavySpecialist = /\b(blockchain|rust\s+core|compiler|kernel|quant|staff|architect|mlops\s+engineer|site\s+reliability)\b/i.test(title);
    if (isHeavySpecialist && !hasEntrySignal) return { accepted: false };
    remoteCategory = 'it-entry';
    remoteTrack = 'it-entry';
    accessibilityBadge = /\b(intern|stage|pfe|trainee)\b/i.test(title)
      ? 'Remote Tech Internship'
      : (/\b(qa|tester|helpdesk|it\s+support|wordpress|webflow|no-?code)\b/i.test(title)
          ? 'Accessible IT · Low Barrier'
          : 'Junior / Entry IT Remote');
  } else if (hasEntrySignal || sourceHint === 'other') {
    remoteCategory = 'va-admin';
    remoteTrack = 'no-exp';
    accessibilityBadge = 'Accessible Remote Role';
  } else {
    return { accepted: false };
  }

  return {
    accepted: true,
    remoteTrack,
    remoteCategory,
    accessibilityBadge,
    hasBilingualBonus,
    entryPriority: (hasEntrySignal ? 2 : 0) + (hasBilingualBonus ? 2 : 0) + (remoteTrack === 'no-exp' ? 1 : 1)
  };
}

async function fetchWwrRemoteMorocco(httpGet) {
  const results = [];
  await Promise.allSettled(
    WWR_FEEDS.map(async ({ url, hint }) => {
      try {
        const res = await httpGet(url, { responseType: 'text' });
        const $ = cheerio.load(res.data || '', { xmlMode: true });
        $('item').each((_, el) => {
          const item = $(el);
          const rawTitle = item.find('title').text().trim();
          const colonIdx = rawTitle.indexOf(':');
          const company = colonIdx > 0 ? rawTitle.slice(0, colonIdx).trim() : 'Remote Company';
          const title = colonIdx > 0 ? rawTitle.slice(colonIdx + 1).trim() : rawTitle;
          const link = item.find('link').text().trim();
          const region = item.find('region').text().trim() || 'Anywhere in the World';
          const desc = item.find('description').text().trim();
          const pubDate = item.find('pubDate').text().trim();
          const category = item.find('category').text().trim();
          if (!title || !link) return;

          results.push({
            raw: {
              title,
              company,
              location: region,
              url: link,
              datePosted: pubDate,
              source: 'WeWorkRemotely',
              remote: true,
              tags: ['remote', 'wwr', ...(category ? [category] : [])],
              description: desc
            },
            hint
          });
        });
      } catch (err) {
        logger.debug({ url, err: err.message }, 'WWR remote-ma feed skipped');
      }
    })
  );
  return results;
}

async function fetchJobicyRemoteMorocco(httpGet) {
  const results = [];
  const urls = [
    'https://jobicy.com/api/v2/remote-jobs?count=50&geo=anywhere',
    'https://jobicy.com/api/v2/remote-jobs?count=30&geo=emea'
  ];
  await Promise.allSettled(
    urls.map(async (url) => {
      try {
        const res = await httpGet(url, { responseType: 'json' });
        const items = res.data?.jobs || [];
        for (const item of items) {
          if (!item.jobTitle || !item.url) continue;
          const salary = item.annualSalaryMin
            ? `$${Number(item.annualSalaryMin).toLocaleString()}${item.annualSalaryMax ? ` - $${Number(item.annualSalaryMax).toLocaleString()}` : ''} ${item.salaryCurrency || 'USD'}`
            : '';
          const industries = Array.isArray(item.jobIndustry) ? item.jobIndustry : (Array.isArray(item.jobIndustries) ? item.jobIndustries : []);
          const geo = Array.isArray(item.jobGeo) ? item.jobGeo.join(', ') : String(item.jobGeo || 'Anywhere');
          const indLower = industries.join(' ').toLowerCase();
          const hint = /support/.test(indLower) ? 'support' : (/dev|eng|tech|data/.test(indLower) ? 'it' : (/sales|market|copy|writ/.test(indLower) ? 'sales' : 'other'));
          results.push({
            raw: {
              id: `jobicy-ma-${item.id}`,
              title: item.jobTitle,
              company: item.companyName || 'Remote Company',
              location: geo,
              url: item.url,
              datePosted: item.pubDate,
              logo: item.companyLogo || '',
              source: 'Jobicy',
              remote: true,
              salary,
              jobLevel: item.jobLevel || '',
              tags: ['remote', ...industries.slice(0, 3)],
              description: item.jobDescription || item.jobExcerpt || ''
            },
            hint
          });
        }
      } catch (err) {
        logger.debug({ url, err: err.message }, 'Jobicy remote-ma fetch skipped');
      }
    })
  );
  return results;
}

async function fetchRemotiveRemoteMorocco(httpGet) {
  const results = [];
  await Promise.allSettled(
    REMOTIVE_CATS.map(async (cat) => {
      try {
        const res = await httpGet(`https://remotive.com/api/remote-jobs?category=${cat}&limit=25`, { responseType: 'json' });
        const items = res.data?.jobs || [];
        const hint = cat === 'customer-support' ? 'support' : (cat === 'software-dev' || cat === 'qa' ? 'it' : (cat === 'sales' || cat === 'writing' ? 'sales' : 'other'));
        for (const j of items) {
          if (!j.title || !j.url) continue;
          results.push({
            raw: {
              id: `remotive-ma-${j.id}`,
              title: j.title,
              company: j.company_name || 'Remote Company',
              location: j.candidate_required_location || 'Worldwide',
              url: j.url,
              datePosted: j.publication_date,
              logo: j.company_logo || '',
              source: 'Remotive',
              remote: true,
              salary: j.salary || '',
              tags: Array.isArray(j.tags) ? j.tags.slice(0, 6) : [cat],
              description: j.description || ''
            },
            hint
          });
        }
      } catch (err) {
        logger.debug({ cat, err: err.message }, 'Remotive remote-ma fetch skipped');
      }
    })
  );
  return results;
}

async function fetchRemoteOkRemoteMorocco(httpGet) {
  const results = [];
  try {
    const res = await httpGet('https://remoteok.com/api', { responseType: 'json' });
    const items = Array.isArray(res.data) ? res.data.slice(1) : [];
    for (const item of items) {
      if (!item.position) continue;
      const salary = item.salary_min
        ? `$${Number(item.salary_min).toLocaleString()}${item.salary_max ? ` - $${Number(item.salary_max).toLocaleString()}` : ''} USD`
        : '';
      results.push({
        raw: {
          id: `remoteok-ma-${item.id}`,
          title: item.position,
          company: item.company || 'Remote Company',
          location: item.location || 'Worldwide',
          url: item.url || `https://remoteok.com/l/${item.id}`,
          datePosted: item.date,
          logo: item.company_logo || item.logo || '',
          source: 'RemoteOK',
          remote: true,
          salary,
          tags: Array.isArray(item.tags) ? item.tags.slice(0, 6) : ['remote'],
          description: item.description || ''
        },
        hint: ''
      });
    }
  } catch (err) {
    logger.debug({ err: err.message }, 'RemoteOK remote-ma fetch skipped');
  }
  return results;
}

async function fetchHimalayasRemoteMorocco(httpGet) {
  const results = [];
  try {
    const res = await httpGet('https://himalayas.app/jobs/api?limit=50', { responseType: 'json' });
    const items = res.data?.jobs || [];
    for (const item of items) {
      if (!item.title) continue;
      const loc = Array.isArray(item.locationRestrictions) && item.locationRestrictions.length > 0
        ? item.locationRestrictions.join(', ')
        : 'Worldwide';
      const salary = item.minSalary
        ? `$${Number(item.minSalary).toLocaleString()}${item.maxSalary ? ` - $${Number(item.maxSalary).toLocaleString()}` : ''} ${item.currency || 'USD'}`
        : '';
      results.push({
        raw: {
          id: `himalayas-ma-${item.guid || item.slug || Math.random().toString(36).slice(2, 8)}`,
          title: item.title,
          company: item.companyName || 'Remote Startup',
          location: loc,
          url: item.applicationLink || item.applicationUrl || `https://himalayas.app/jobs/${item.slug || ''}`,
          datePosted: item.pubDate ? new Date(item.pubDate * 1000).toISOString() : item.publishedAt,
          logo: item.companyLogo || '',
          source: 'Himalayas',
          remote: true,
          salary,
          seniority: item.seniority || [],
          tags: [...(item.categories || []).slice(0, 2), ...(item.skills || []).slice(0, 4)],
          description: item.description || item.excerpt || ''
        },
        hint: ''
      });
    }
  } catch (err) {
    logger.debug({ err: err.message }, 'Himalayas remote-ma fetch skipped');
  }
  return results;
}

async function fetchWorkingNomadsRemoteMorocco(httpGet) {
  const results = [];
  try {
    const res = await httpGet('https://www.workingnomads.com/api/exposed_jobs/', { responseType: 'json' });
    const items = Array.isArray(res.data) ? res.data : [];
    for (const item of items) {
      if (!item.title || !item.url) continue;
      const cat = String(item.category_name || '').toLowerCase();
      const hint = /support/.test(cat) ? 'support' : (/dev|sys|data/.test(cat) ? 'it' : (/sales|market|writ/.test(cat) ? 'sales' : 'other'));
      results.push({
        raw: {
          title: item.title,
          company: item.company_name || 'Remote Company',
          location: item.location || 'Worldwide',
          url: item.url,
          datePosted: item.pub_date,
          source: 'WorkingNomads',
          remote: true,
          tags: String(item.tags || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 6),
          description: item.description || ''
        },
        hint
      });
    }
  } catch (err) {
    logger.debug({ err: err.message }, 'WorkingNomads remote-ma fetch skipped');
  }
  return results;
}

function filterAndClassifyRawItems(rawEntries = []) {
  const seen = new Set();
  const eligibleJobs = [];

  for (const entry of rawEntries) {
    const raw = entry.raw || entry;
    const hint = entry.hint || '';
    if (!raw.title || !raw.url) continue;

    const geoCheck = checkMoroccoRemoteEligibility(raw);
    if (!geoCheck.eligible) continue;

    const accessCheck = classifyRemoteAccessibility(raw, hint);
    if (!accessCheck.accepted) continue;

    const normalized = createJob({
      ...raw,
      remote: true,
      experienceLevel: accessCheck.remoteTrack === 'it-entry' && /\b(intern|stage|pfe)\b/i.test(raw.title)
        ? 'Internship'
        : 'Entry Level / Junior'
    });

    const fp = normalized.fingerprint || generateFingerprint({
      company: normalized.company,
      title: normalized.title,
      location: normalized.location
    });
    if (seen.has(fp)) continue;
    seen.add(fp);

    if (normalized.postedAt && !shouldIngest(normalized)) continue;

    eligibleJobs.push({
      ...normalized,
      moroccoBadge: geoCheck.badge,
      moroccoScope: geoCheck.scope,
      remoteTrack: accessCheck.remoteTrack,
      remoteCategory: accessCheck.remoteCategory,
      accessibilityBadge: accessCheck.accessibilityBadge,
      hasBilingualBonus: accessCheck.hasBilingualBonus,
      entryPriority: accessCheck.entryPriority
    });
  }

  // Sort: fresh parsed dates first, then entry/bilingual priority, then newest date
  eligibleJobs.sort((a, b) => {
    const timeA = a.postedAt ? new Date(a.postedAt).getTime() : 0;
    const timeB = b.postedAt ? new Date(b.postedAt).getTime() : 0;
    const freshA = a.isFresh ? 1 : 0;
    const freshB = b.isFresh ? 1 : 0;
    if (freshA !== freshB) return freshB - freshA;
    if (Math.abs(timeB - timeA) > 48 * 3600 * 1000) return timeB - timeA;
    if ((b.entryPriority || 0) !== (a.entryPriority || 0)) return (b.entryPriority || 0) - (a.entryPriority || 0);
    return timeB - timeA;
  });

  return eligibleJobs;
}

async function searchRemoteMoroccoEntryJobs(options = {}) {
  const {
    track = 'all', // 'all' | 'it-entry' | 'no-exp' | 'support' | 'ai-data' | 'va-admin' | 'content-sales'
    keywords = '',
    freshOnly = false,
    limit = 80,
    forceRefresh = false,
    deps = {}
  } = options;

  let allJobs = null;
  let fromCache = false;

  if (!forceRefresh && !deps.httpGet && cachedResult && (Date.now() - cachedAt) < CACHE_TTL_MS) {
    allJobs = cachedResult;
    fromCache = true;
  } else {
    const httpGet = deps.httpGet || ((url, cfg = {}) => axios.get(url, {
      timeout: 8500,
      headers: HTTP_HEADERS,
      ...cfg
    }));

    const batches = await Promise.all([
      fetchWwrRemoteMorocco(httpGet),
      fetchJobicyRemoteMorocco(httpGet),
      fetchRemotiveRemoteMorocco(httpGet),
      fetchRemoteOkRemoteMorocco(httpGet),
      fetchHimalayasRemoteMorocco(httpGet),
      fetchWorkingNomadsRemoteMorocco(httpGet)
    ]);

    const combined = batches.flat();
    allJobs = filterAndClassifyRawItems(combined);

    if (!deps.httpGet) {
      cachedResult = allJobs;
      cachedAt = Date.now();
    }
  }

  // Compute full stats BEFORE track filter so all pill counters stay accurate
  const stats = {
    total: allJobs.length,
    itEntryCount: allJobs.filter(j => j.remoteTrack === 'it-entry').length,
    noExpCount: allJobs.filter(j => j.remoteTrack === 'no-exp').length,
    worldwideCount: allJobs.filter(j => j.moroccoScope === 'worldwide').length,
    emeaCount: allJobs.filter(j => j.moroccoScope === 'emea' || j.moroccoScope === 'morocco').length,
    bilingualCount: allJobs.filter(j => j.hasBilingualBonus).length,
    byCategory: {
      itEntry: allJobs.filter(j => j.remoteCategory === 'it-entry').length,
      support: allJobs.filter(j => j.remoteCategory === 'support').length,
      aiData: allJobs.filter(j => j.remoteCategory === 'ai-data').length,
      vaAdmin: allJobs.filter(j => j.remoteCategory === 'va-admin').length,
      contentSales: allJobs.filter(j => j.remoteCategory === 'content-sales').length
    }
  };

  let filtered = allJobs;
  if (track && track !== 'all') {
    if (track === 'it-entry' || track === 'no-exp') {
      filtered = filtered.filter(j => j.remoteTrack === track);
    } else {
      filtered = filtered.filter(j => j.remoteCategory === track);
    }
  }

  if (freshOnly) {
    filtered = filtered.filter(j => j.isFresh);
  }

  const kw = String(keywords || '').trim().toLowerCase();
  if (kw) {
    filtered = filtered.filter(j =>
      `${j.title} ${j.company} ${j.location} ${(j.tags || []).join(' ')} ${j.descriptionSnippet || ''}`.toLowerCase().includes(kw)
    );
  }

  return {
    success: true,
    jobs: filtered.slice(0, Number(limit) || 80),
    stats,
    fromCache
  };
}

module.exports = {
  checkMoroccoRemoteEligibility,
  classifyRemoteAccessibility,
  filterAndClassifyRawItems,
  searchRemoteMoroccoEntryJobs
};
