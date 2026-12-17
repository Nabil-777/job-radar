const dns = require('dns').promises;
const axios = require('axios');
const cheerio = require('cheerio');
const { db } = require('../db/database');
const { logger } = require('../utils/logger');
const { extractTaxonomySkills, normalizeSkillName } = require('../utils/skillTaxonomy');
const { calculateMatchScore } = require('./matchingEngine');
const { callLlmJson } = require('./llmClient');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  'Cache-Control': 'no-cache',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Upgrade-Insecure-Requests': '1'
};

// Curated directory of top Moroccan ESNs, banks, telecoms, startups & global tech hubs
const KNOWN_COMPANIES = [
  { match: ['capgemini'], domain: 'capgemini.com', careersUrl: 'https://www.capgemini.com/ma-en/careers/', summary: 'Global IT consulting, engineering, and digital transformation leader with major nearshore hubs in Casablanca and Rabat.' },
  { match: ['alten'], domain: 'alten.ma', careersUrl: 'https://www.alten.ma/carrieres/', summary: 'Engineering and IT services leader in Morocco (Rabat, Fès, Casablanca, Tétouan) focusing on software, automotive, and telecom.' },
  { match: ['sofrecom'], domain: 'sofrecom.com', careersUrl: 'https://www.sofrecom.com/fr/carrieres/nos-offres.html', summary: 'Orange Group consulting and software engineering subsidiary operating major tech delivery centers in Casablanca and Rabat.' },
  { match: ['sqli'], domain: 'sqli.com', careersUrl: 'https://www.sqli.com/fr/maroc/carrieres', summary: 'European digital experience and e-commerce engineering group with large Moroccan delivery centers in Rabat, Casablanca, and Oujda.' },
  { match: ['cgi'], domain: 'cgi.com', careersUrl: 'https://www.cgi.com/fr/carrieres-maroc', summary: 'Global IT and business consulting firm delivering enterprise software, cloud, and data projects from Casablanca, Rabat, and Fès.' },
  { match: ['dxc'], domain: 'dxc.com', careersUrl: 'https://careers.dxc.com/', summary: 'Fortune 500 enterprise IT services company (DXC Technology / CDG) with major delivery centers in Technopolis Rabat and Casablanca.' },
  { match: ['inetum'], domain: 'inetum.com', careersUrl: 'https://www.inetum.com/fr/carrieres', summary: 'Agile IT services and digital solutions group with a strong nearshore software engineering presence in Casablanca.' },
  { match: ['sopra steria', 'soprasteria'], domain: 'soprasteria.com', careersUrl: 'https://www.soprasteria.ma/carrieres', summary: 'Major European tech consulting and software development group operating delivery teams in Casablanca and Rabat.' },
  { match: ['atos', 'eviden'], domain: 'eviden.com', careersUrl: 'https://atos.net/fr/carrieres', summary: 'Global digital, cloud, cybersecurity, and big data services group with engineering hubs in Casablanca and Rabat.' },
  { match: ['oracle'], domain: 'oracle.com', careersUrl: 'https://www.oracle.com/ma/corporate/careers/', summary: 'Global cloud infrastructure and enterprise database leader with Oracle Labs R&D center in Casablanca.' },
  { match: ['deloitte'], domain: 'deloitte.com', careersUrl: 'https://www2.deloitte.com/ma/fr/careers.html', summary: 'Big Four advisory, cybersecurity, cloud, and digital transformation consultancy with Moroccan Cyber & Tech centers.' },
  { match: ['pwc'], domain: 'pwc.com', careersUrl: 'https://www.pwc.com/ma/fr/carrieres.html', summary: 'Global consulting and tech advisory network offering cloud, data, and software engineering roles in Morocco.' },
  { match: ['ey', 'ernst & young'], domain: 'ey.com', careersUrl: 'https://www.ey.com/fr_ma/careers', summary: 'Global assurance, tech consulting, cybersecurity, and data analytics firm operating across Morocco.' },
  { match: ['kpmg'], domain: 'kpmg.com', careersUrl: 'https://kpmg.com/ma/fr/home/careers.html', summary: 'Audit, advisory, and digital risk/tech consulting firm in Morocco.' },
  { match: ['ocp', 'ocp solutions', 'ocp digital'], domain: 'ocpgroup.ma', careersUrl: 'https://www.ocpgroup.ma/careers', summary: 'Global phosphate and green energy industrial leader driving large-scale AI, IoT, and digital transformation programs in Morocco.' },
  { match: ['um6p', '1337'], domain: 'um6p.ma', careersUrl: 'https://um6p.ma/en/careers', summary: 'Mohammed VI Polytechnic University in Benguerir — applied research, AI, deep-tech incubators, and engineering innovation hub.' },
  { match: ['attijariwafa'], domain: 'attijariwafabank.com', careersUrl: 'https://recrutement.attijariwafabank.com/', summary: 'Leading Pan-African banking group based in Casablanca investing heavily in core banking, cloud, and fintech platforms.' },
  { match: ['bank of africa', 'bmce'], domain: 'bankofafrica.ma', careersUrl: 'https://www.bankofafrica.ma/fr/carrieres', summary: 'Major Moroccan and Pan-African banking group with internal IT and digital banking engineering teams.' },
  { match: ['banque populaire', 'bcp', 'gbp'], domain: 'groupebcp.com', careersUrl: 'https://www.groupebcp.com/fr/carrieres', summary: 'Groupe Banque Centrale Populaire — major Moroccan financial institution with large internal IT systems teams.' },
  { match: ['inwi'], domain: 'inwi.ma', careersUrl: 'https://www.inwi.ma/carrieres', summary: 'Major Moroccan telecom, cloud, and sovereign datacenter operator based in Casablanca.' },
  { match: ['orange maroc'], domain: 'orange.ma', careersUrl: 'https://www.orange.ma/A-propos/Carrieres', summary: 'Leading telecom operator and digital services provider in Morocco.' },
  { match: ['maroc telecom', 'iam'], domain: 'iam.ma', careersUrl: 'https://www.iam.ma/groupe-maroc-telecom/carrieres/index.aspx', summary: 'Historic Moroccan telecommunications operator with nationwide network and IT operations.' },
  { match: ['hps', 'hps worldwide'], domain: 'hps-worldwide.com', careersUrl: 'https://www.hps-worldwide.com/careers', summary: 'Moroccan multinational fintech leader building the PowerCARD electronic payment platform used in 90+ countries.' },
  { match: ['s2m'], domain: 's2mworldwide.com', careersUrl: 'https://www.s2mworldwide.com/careers/', summary: 'Casablanca-based payment solutions and banking software engineering company.' },
  { match: ['involys'], domain: 'involys.com', careersUrl: 'https://www.involys.com/carrieres/', summary: 'Moroccan ERP and public-sector software editor based in Casablanca.' },
  { match: ['omnidata'], domain: 'omnidata.ma', careersUrl: 'https://www.omnidata.ma/carrieres/', summary: 'Moroccan systems integrator and software engineering firm specializing in Java, .NET, Oracle, and cloud solutions.' },
  { match: ['munisys'], domain: 'munisys.net.ma', careersUrl: 'https://www.munisys.net.ma/carrieres/', summary: 'Moroccan IT infrastructure, cybersecurity, and enterprise integration leader.' },
  { match: ['intelcia'], domain: 'intelcia.com', careersUrl: 'https://www.intelcia.com/fr/carrieres', summary: 'Global outsourcing and IT solutions group headquartered in Casablanca with an expanding IT Solutions division.' },
  { match: ['chari'], domain: 'chari.ma', careersUrl: 'https://chari.ma/', summary: 'YC-backed Moroccan B2B e-commerce and fintech startup serving traditional retailers across North & West Africa.' },
  { match: ['yassir'], domain: 'yassir.com', careersUrl: 'https://yassir.com/careers', summary: 'Maghreb super-app for mobility, delivery, and fintech with strong distributed product engineering teams.' },
  { match: ['avito'], domain: 'avito.ma', careersUrl: 'https://www.avito.ma/', summary: 'Morocco\'s largest classifieds and digital marketplace platform in Casablanca.' },
  { match: ['mubawab'], domain: 'mubawab.ma', careersUrl: 'https://www.mubawab.ma/', summary: 'Leading real-estate proptech platform in Morocco and Tunisia.' },
  { match: ['glovo'], domain: 'glovoapp.com', careersUrl: 'https://jobs.glovoapp.com/', summary: 'Multi-category delivery tech company with product, operations, and engineering hubs across Europe and Morocco.' },
  { match: ['jumia'], domain: 'jumia.com', careersUrl: 'https://group.jumia.com/careers', summary: 'Pan-African e-commerce, logistics, and fintech platform with engineering teams in Morocco, Egypt, and Portugal.' },
  { match: ['leyton'], domain: 'leyton.com', careersUrl: 'https://www.leyton.com/careers/', summary: 'International consulting firm with a major Casablanca tech & innovation delivery center.' },
  { match: ['axians'], domain: 'axians.ma', careersUrl: 'https://www.axians.ma/carrieres/', summary: 'VINCI Energies ICT brand specializing in networks, cybersecurity, cloud, and data solutions in Morocco.' },
  { match: ['safran'], domain: 'safran-group.com', careersUrl: 'https://www.safran-group.com/jobs', summary: 'Global aerospace and defense engineering group with major Moroccan industrial and software engineering sites.' },
  { match: ['stellantis'], domain: 'stellantis.com', careersUrl: 'https://careers.stellantis.com/', summary: 'Global automotive group with the Africa Technical Center (ATC) in Casablanca and Kenitra plant.' },
  { match: ['renault'], domain: 'renaultgroup.com', careersUrl: 'https://www.renaultgroup.com/talents/', summary: 'Major automotive group with engineering, IT, and industrial hubs in Tangier and Casablanca.' },
  { match: ['cdg', 'caisse de depot'], domain: 'cdg.ma', careersUrl: 'https://www.cdg.ma/fr/carrieres', summary: 'Caisse de Dépôt et de Gestion — major Moroccan public financial and institutional group.' },
  { match: ['akkodis', 'akka', 'modis'], domain: 'akkodis.com', careersUrl: 'https://www.akkodis.com/en/careers', summary: 'Global smart industry, R&D, and software engineering consultancy with hubs in Casablanca and Rabat.' },
  { match: ['expleo'], domain: 'expleo.com', careersUrl: 'https://expleo.com/global/en/careers/', summary: 'Engineering, quality, and QA automation services leader with strong Moroccan delivery centers.' },
  { match: ['talan'], domain: 'talan.com', careersUrl: 'https://www.talan.com/nous-rejoindre/', summary: 'International innovation and tech consulting group specializing in data, cloud, and software engineering.' },
  { match: ['devoteam'], domain: 'devoteam.com', careersUrl: 'https://www.devoteam.com/careers/', summary: 'Cloud, cybersecurity, AI, and ServiceNow consulting leader operating across EMEA and Morocco.' },
  { match: ['sii', 'groupe sii'], domain: 'sii-group.com', careersUrl: 'https://sii-group.com/fr-MA', summary: 'Engineering and digital services group with delivery centers in Casablanca and Rabat.' },
  { match: ['sews', 'sumitomo'], domain: 'sews-e.com', careersUrl: 'https://www.sews-e.com/', summary: 'Sumitomo Electric Wiring Systems — automotive electrical engineering and industrial IT centers across Morocco.' },
  { match: ['yazaki'], domain: 'yazaki-europe.com', careersUrl: 'https://www.yazaki-europe.com/careers', summary: 'Global automotive systems supplier operating major engineering and manufacturing plants in Morocco.' },
  { match: ['lear'], domain: 'lear.com', careersUrl: 'https://jobs.lear.com/', summary: 'Global automotive electronics & software supplier with major engineering hubs in Rabat Technopolis and Tangier.' },
  { match: ['aptiv'], domain: 'aptiv.com', careersUrl: 'https://jobs.aptiv.com/', summary: 'Mobility architecture and embedded software technology company with Moroccan engineering sites.' },
  { match: ['ark-x', 'arkx'], domain: 'arkx.group', careersUrl: 'https://arkx.group/', summary: 'Moroccan tech talent accelerator and software engineering studio.' },
  { match: ['naps'], domain: 'naps.ma', careersUrl: 'https://naps.ma/', summary: 'Moroccan fintech payment institution (M2M Group) offering mobile wallets and payment gateways.' },
  { match: ['m2m'], domain: 'm2mgroup.com', careersUrl: 'https://www.m2mgroup.com/careers/', summary: 'Casablanca-based payment systems, smart card, and e-government software group.' }
];

const JOB_BOARD_DOMAINS = new Set([
  'rekrute.com', 'emploi.ma', 'dreamjob.ma', 'jobzyn.com', 'wetech.ma', 'talent.com',
  'linkedin.com', 'indeed.com', 'glassdoor.com', 'remoteok.com', 'remotive.com',
  'weworkremotely.com', 'himalayas.app', 'arbeitnow.com', 'jobicy.com', 'relocate.me',
  'ycombinator.com', 'news.ycombinator.com', 'simplify.jobs', 'github.com',
  'facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com', 'tiktok.com',
  'google.com', 'apple.com', 'w3.org', 'schema.org', 'sentry.io', 'wixpress.com',
  'cloudflare.com', 'googleapis.com', 'gstatic.com', 'bootstrapcdn.com', 'gravatar.com',
  'example.com', 'email.com', 'test.com'
]);

const JUNK_LOCAL_PART_RE = /^(exemple|example|nom|prenom\.nom|test|noreply|no-reply|donotreply|do-not-reply|mailer-daemon|postmaster|webmaster|abuse|privacy|dpo|rgpd|gdpr|legal|cookie|cookies|your|name|email|user|username|admin|root|security-noreply|support-noreply|press|pr|media|newsroom|comms|communications|sales|billing|invoices|accounting|finance|marketing|partnerships|partner|investor|investors|ir|help|helpdesk|support|sav|security|feedback|unsubscribe|dmca|copyright|compliance|ethics|ethique)$/i;
const ASSET_EXT_RE = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|eot|pdf|mp4|zip)$/i;
const HIRING_LOCAL_RE = /(recrut|recruit|rh|hr|career|carriere|job|talent|stage|pfe|hiring|join|people|candidat|cv|apply|embauche)/i;
const CONFIDENTIAL_COMPANY_RE = /^(entreprise confidentielle|confidentiel|confidential|anonyme|anonymous|unknown company|recrutement maroc|entreprise it au maroc|n\/a|non pr[eé]cis[eé])/i;
const GENERIC_SECTOR_RE = /^(informatique|it|tech|t[eé]l[eé]com|t[eé]l[eé]communications|banque|finance|conseil|ing[eé]nierie|digital|industrie|services)$/i;

function isSafePublicUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host === '::1' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getRootDomain(hostnameOrUrl) {
  if (!hostnameOrUrl) return '';
  try {
    const host = hostnameOrUrl.includes('://')
      ? new URL(hostnameOrUrl).hostname.toLowerCase()
      : String(hostnameOrUrl).toLowerCase().replace(/^www\./, '').split('/')[0];
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isJobBoardOrSocial(domain) {
  if (!domain) return true;
  const clean = domain.toLowerCase().replace(/^www\./, '');
  if (JOB_BOARD_DOMAINS.has(clean)) return true;
  for (const blocked of JOB_BOARD_DOMAINS) {
    if (clean.endsWith('.' + blocked)) return true;
  }
  return false;
}

function cleanHtmlToText(html) {
  if (!html) return '';
  const structured = String(html)
    .replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ');
  const decoded = cheerio.load(`<div>${structured}</div>`)('div').text();
  return decoded
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const VALID_EMAIL_TLDS = new Set([
  'com', 'ma', 'fr', 'net', 'org', 'io', 'co', 'ai', 'dev', 'tech', 'eu', 'uk', 'de', 'es', 'it',
  'nl', 'be', 'ch', 'ca', 'us', 'pt', 'se', 'no', 'dk', 'fi', 'pl', 'ie', 'at', 'lu', 'ae', 'sa',
  'tn', 'dz', 'eg', 'sn', 'ci', 'info', 'biz', 'app', 'cloud', 'group', 'digital', 'agency',
  'solutions', 'consulting', 'systems', 'software', 'edu', 'gov', 'pro', 'me', 'xyz', 'gg', 'sh', 'tv'
]);

function extractCleanEmails(text = '', html = '', options = {}) {
  const { excludeDomains = [], allowedDomain = '' } = options;
  const excluded = new Set(excludeDomains.map(d => d.toLowerCase()));
  const allowedRoot = allowedDomain ? getRootDomain(allowedDomain) : '';
  const candidates = new Set();

  // 1. mailto: hrefs from HTML (highest reliability)
  if (html) {
    const mailtoRe = /mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})/gi;
    let m;
    while ((m = mailtoRe.exec(html)) !== null) {
      candidates.add(m[1].toLowerCase().trim());
    }
  }

  // 2. Standard emails in text (reject sentence-join false positives like "reality@capgemini.Find")
  const stdRe = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.([a-z]{2,12}))\b/g;
  let m;
  while ((m = stdRe.exec(text || '')) !== null) {
    candidates.add(m[1].toLowerCase().trim());
  }

  // 3. Obfuscated emails like "recrutement [at] company [dot] ma" or "rh(at)company.ma"
  const obfRe = /\b([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\s+at\s+)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\.)\s*([a-z]{2,12})\b/gi;
  while ((m = obfRe.exec(text || '')) !== null) {
    candidates.add(`${m[1]}@${m[2]}.${m[3]}`.toLowerCase());
  }

  const valid = [];
  for (const email of candidates) {
    if (email.length > 90 || email.length < 6) continue;
    if (ASSET_EXT_RE.test(email)) continue;
    const [local, domain] = email.split('@');
    if (!local || !domain || !domain.includes('.')) continue;
    const tld = domain.split('.').pop();
    if (!tld || !VALID_EMAIL_TLDS.has(tld)) continue;
    if (JUNK_LOCAL_PART_RE.test(local)) continue;
    if (isJobBoardOrSocial(domain) || excluded.has(domain)) continue;
    if (allowedRoot && domain !== allowedRoot && !domain.endsWith('.' + allowedRoot) && !/(workablemail|greenhouse|lever|ashbyhq|smartrecruiters|breezy-mail)\./i.test(domain)) {
      continue;
    }
    // Skip hex/hash-like tracking locals (e.g. 8a7f9c1b2d3e@...)
    if (/^[0-9a-f]{16,}$/i.test(local)) continue;
    valid.push(email);
  }

  // Rank hiring emails first, then general contact emails
  valid.sort((a, b) => {
    const score = (em) => {
      const local = em.split('@')[0];
      if (HIRING_LOCAL_RE.test(local)) return 0;
      if (/^(contact|info|hello|bonjour|direction|office)$/i.test(local)) return 1;
      return 2;
    };
    return score(a) - score(b);
  });

  return valid;
}

async function defaultHttpGet(url, timeout = 6500) {
  if (!isSafePublicUrl(url)) {
    throw new Error('Blocked unsafe URL');
  }
  const res = await axios.get(url, {
    timeout,
    maxRedirects: 4,
    maxContentLength: 2 * 1024 * 1024,
    responseType: 'text',
    headers: BROWSER_HEADERS,
    validateStatus: (s) => s >= 200 && s < 400
  });
  return { status: res.status, data: String(res.data || ''), finalUrl: res.request?.res?.responseUrl || url };
}

function parseJsonLdJobPostings($) {
  const postings = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).html();
    if (!raw) return;
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      try {
        // ReKrute & some job boards emit unescaped raw newlines/tabs inside JSON-LD strings
        parsed = JSON.parse(raw.replace(/[\r\n\t]+/g, ' '));
      } catch {
        return;
      }
    }
    const items = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed]);
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const type = Array.isArray(item['@type']) ? item['@type'].join(' ') : String(item['@type'] || '');
      if (/JobPosting/i.test(type)) {
        postings.push(item);
      }
    }
  });
  return postings;
}

async function scrapeJobPosting(jobUrl, deps = {}) {
  const httpGet = deps.httpGet || defaultHttpGet;
  const result = {
    fetched: false,
    fullDescription: '',
    jsonLdCompanyName: '',
    jsonLdCompanyUrl: '',
    externalCompanyUrl: '',
    salary: '',
    employmentType: '',
    emails: []
  };

  if (!isSafePublicUrl(jobUrl)) return result;

  try {
    const { data: html, finalUrl } = await httpGet(jobUrl, 6500);
    if (!html || html.length < 200) return result;
    result.fetched = true;

    const $ = cheerio.load(html);
    const pageDomain = getRootDomain(finalUrl || jobUrl);

    // 1. Parse JSON-LD JobPosting if available
    const postings = parseJsonLdJobPostings($);
    let jsonLdDesc = '';
    if (postings.length > 0) {
      const jp = postings[0];
      if (jp.description) {
        jsonLdDesc = cleanHtmlToText(jp.description);
      }
      if (jp.hiringOrganization && typeof jp.hiringOrganization === 'object') {
        result.jsonLdCompanyName = String(jp.hiringOrganization.name || '').trim();
        const orgUrl = jp.hiringOrganization.sameAs || jp.hiringOrganization.url || '';
        if (isSafePublicUrl(orgUrl) && !isJobBoardOrSocial(getRootDomain(orgUrl))) {
          result.jsonLdCompanyUrl = orgUrl;
        }
      }
      if (jp.employmentType) {
        result.employmentType = Array.isArray(jp.employmentType) ? jp.employmentType.join(', ') : String(jp.employmentType);
      }
      if (jp.baseSalary && typeof jp.baseSalary === 'object') {
        const val = jp.baseSalary.value;
        if (val && (val.minValue || val.value)) {
          result.salary = `${val.minValue || val.value}${val.maxValue ? ` - ${val.maxValue}` : ''} ${jp.baseSalary.currency || ''}`.trim();
        }
      }
    }

    // 2. Site-specific & semantic HTML extraction
    $('script, style, noscript, svg, nav, footer, iframe').remove();
    let htmlDesc = '';
    if (pageDomain.includes('rekrute.com')) {
      const parts = [];
      $('#recruiterDescription, .blc.offers-description, .contentbloc, .col-md-12.blc').each((_, el) => {
        const txt = cleanHtmlToText($(el).html());
        if (txt.length > 40) parts.push(txt);
      });
      htmlDesc = [...new Set(parts)].join('\n\n');
    } else if (pageDomain.includes('emploi.ma')) {
      htmlDesc = cleanHtmlToText($('.job-description, .job-qualifications, .page-application-details').html() || $('main').html() || '');
    } else if (pageDomain.includes('dreamjob.ma')) {
      htmlDesc = cleanHtmlToText($('.entry-content, article').first().html() || '');
    } else {
      const selectors = [
        '[class*="job-description"]', '[id*="job-description"]',
        '[class*="jobDescription"]', '[class*="posting-page"]',
        'article', 'main', '[role="main"]'
      ];
      for (const sel of selectors) {
        const candidate = cleanHtmlToText($(sel).first().html() || '');
        if (candidate.length > 180) {
          htmlDesc = candidate;
          break;
        }
      }
      if (!htmlDesc) {
        htmlDesc = cleanHtmlToText($('body').html() || '');
      }
    }

    // Pick the richer text between JSON-LD and DOM
    const bestDesc = htmlDesc.length > jsonLdDesc.length + 120 ? htmlDesc : (jsonLdDesc || htmlDesc);
    result.fullDescription = bestDesc.slice(0, 9000);

    // 3. Look for outbound company website links in posting body
    if (!result.jsonLdCompanyUrl) {
      $('a[href^="http"]').each((_, el) => {
        if (result.externalCompanyUrl) return false;
        const href = ($(el).attr('href') || '').trim();
        const text = $(el).text().toLowerCase();
        const dom = getRootDomain(href);
        if (!dom || dom === pageDomain || isJobBoardOrSocial(dom)) return;
        if (/site|web|company|entreprise|career|carri[eè]re|apply|postuler/i.test(text) || /^https?:\/\/(www\.)?[a-z0-9-]+\.[a-z]{2,}\/?$/i.test(href)) {
          if (isSafePublicUrl(href)) result.externalCompanyUrl = href;
        }
      });
    }

    // 4. Extract direct emails from the job posting
    const foundEmails = extractCleanEmails(result.fullDescription, html, { excludeDomains: [pageDomain] });
    result.emails = foundEmails.map(email => ({
      email,
      source: 'job_posting',
      confidence: 'verified',
      category: HIRING_LOCAL_RE.test(email.split('@')[0]) ? 'hiring' : 'general',
      sourceUrl: jobUrl
    }));
  } catch (err) {
    logger.debug({ url: jobUrl, err: err.message }, 'Job detail scrape skipped/blocked');
  }

  return result;
}

function detectMailProvider(mxHost = '') {
  const h = String(mxHost).toLowerCase();
  if (h.includes('google') || h.includes('googlemail')) return 'Google Workspace';
  if (h.includes('outlook') || h.includes('protection.outlook') || h.includes('microsoft')) return 'Microsoft 365';
  if (h.includes('ovh')) return 'OVH Mail';
  if (h.includes('pphosted') || h.includes('proofpoint')) return 'Proofpoint Enterprise';
  if (h.includes('mimecast')) return 'Mimecast Enterprise';
  if (h.includes('iphmx')) return 'Cisco Secure Email';
  if (h.includes('zoho')) return 'Zoho Mail';
  if (h.includes('protonmail')) return 'Proton Mail';
  return mxHost ? 'Custom SMTP' : '';
}

async function verifyDomainMx(domain, deps = {}) {
  const resolveMx = deps.resolveMx || ((d) => dns.resolveMx(d));
  if (!domain) return { mxVerified: false, mailProvider: '', mxHost: '' };
  try {
    const records = await Promise.race([
      resolveMx(domain),
      new Promise((_, reject) => setTimeout(() => reject(new Error('MX timeout')), 3500))
    ]);
    if (Array.isArray(records) && records.length > 0) {
      records.sort((a, b) => (a.priority || 10) - (b.priority || 10));
      const mxHost = records[0].exchange || '';
      return {
        mxVerified: true,
        mxHost,
        mailProvider: detectMailProvider(mxHost)
      };
    }
  } catch {
    // domain has no MX or timed out
  }
  return { mxVerified: false, mailProvider: '', mxHost: '' };
}

function cleanCompanySearchName(companyName = '') {
  return String(companyName)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(maroc|morocco|sarl|s\.a\.r\.l|s\.a|sa|sas|sasu|inc|llc|ltd|limited|gmbh|corp|corporation|group|groupe|international|afrique|africa|maghreb)\b/gi, ' ')
    .replace(/[^\w\s&'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findCuratedCompany(companyName = '') {
  const lower = String(companyName).toLowerCase();
  for (const entry of KNOWN_COMPANIES) {
    if (entry.match.some(m => lower.includes(m))) {
      return entry;
    }
  }
  return null;
}

async function lookupClearbitDomain(companyName, deps = {}) {
  if (deps.disableExternalSearch) return null;
  const cleaned = cleanCompanySearchName(companyName);
  if (!cleaned || cleaned.length < 2) return null;
  try {
    const res = await axios.get(
      `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(cleaned)}`,
      { timeout: 4000, headers: { 'User-Agent': BROWSER_HEADERS['User-Agent'] } }
    );
    const items = Array.isArray(res.data) ? res.data : [];
    const tokens = cleaned.toLowerCase().split(/\s+/).filter(t => t.length >= 2);
    for (const item of items) {
      if (!item || !item.domain || isJobBoardOrSocial(item.domain)) continue;
      const itemName = String(item.name || '').toLowerCase();
      const itemDom = String(item.domain || '').toLowerCase();
      const matchesToken = tokens.some(t => itemName.includes(t) || itemDom.includes(t));
      if (matchesToken) {
        return { domain: getRootDomain(item.domain), name: item.name };
      }
    }
  } catch {
    // non-fatal
  }
  return null;
}

async function discoverCompanyDomain(companyName, hints = {}, deps = {}) {
  const rawName = String(companyName || '').trim();
  if (!rawName || CONFIDENTIAL_COMPANY_RE.test(rawName)) {
    return { isConfidential: true, domain: '', website: '', careersUrl: '', summary: '' };
  }

  // 1. Direct URL from job posting JSON-LD or outbound company link
  const hintUrl = hints.jsonLdCompanyUrl || hints.externalCompanyUrl || '';
  if (hintUrl && isSafePublicUrl(hintUrl)) {
    const dom = getRootDomain(hintUrl);
    if (dom && !isJobBoardOrSocial(dom)) {
      const curated = findCuratedCompany(rawName);
      return {
        isConfidential: false,
        domain: dom,
        website: `https://${dom}`,
        careersUrl: curated?.careersUrl || '',
        summary: curated?.summary || ''
      };
    }
  }

  // 2. Curated Morocco + Global Tech company directory
  const curated = findCuratedCompany(rawName);
  if (curated) {
    return {
      isConfidential: false,
      domain: curated.domain,
      website: `https://${curated.domain}`,
      careersUrl: curated.careersUrl || '',
      summary: curated.summary || ''
    };
  }

  // 3. Clearbit Company Autocomplete API
  const cb = await lookupClearbitDomain(rawName, deps);
  if (cb && cb.domain) {
    return {
      isConfidential: false,
      domain: cb.domain,
      website: `https://${cb.domain}`,
      careersUrl: '',
      summary: ''
    };
  }

  // 4. Direct DNS MX probe on clean domain slug candidates
  if (!deps.disableExternalSearch) {
    const slug = cleanCompanySearchName(rawName).toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (slug.length >= 3 && slug.length <= 28) {
      const tlds = hints.isMorocco ? ['.ma', '.com', '.io', '.co', '.fr'] : ['.com', '.io', '.co', '.ai', '.ma'];
      const probes = await Promise.all(
        tlds.map(async (tld) => {
          const dom = `${slug}${tld}`;
          const mx = await verifyDomainMx(dom, deps);
          return mx.mxVerified ? { dom, mx } : null;
        })
      );
      const hit = probes.find(Boolean);
      if (hit) {
        return {
          isConfidential: false,
          domain: hit.dom,
          website: `https://${hit.dom}`,
          careersUrl: '',
          summary: '',
          mxResult: hit.mx
        };
      }
    }
  }

  return { isConfidential: false, domain: '', website: '', careersUrl: '', summary: '' };
}

async function crawlCompanySite(domain, knownCareersUrl = '', deps = {}) {
  const httpGet = deps.httpGet || defaultHttpGet;
  const out = {
    website: domain ? `https://${domain}` : '',
    careersUrl: knownCareersUrl || '',
    contactUrl: '',
    linkedinUrl: '',
    metaDescription: '',
    emails: []
  };
  if (!domain) return out;

  const foundMap = new Map();
  const addEmails = (emails, sourceUrl) => {
    for (const email of emails) {
      if (!foundMap.has(email)) {
        foundMap.set(email, {
          email,
          source: 'company_website',
          confidence: 'verified',
          category: HIRING_LOCAL_RE.test(email.split('@')[0]) ? 'hiring' : 'general',
          sourceUrl
        });
      }
    }
  };

  let homepageHtml = '';
  let baseUrl = `https://${domain}`;
  try {
    const r = await httpGet(baseUrl, 4500);
    homepageHtml = r.data;
    baseUrl = r.finalUrl || baseUrl;
    out.website = new URL(baseUrl).origin;
  } catch {
    try {
      const r2 = await httpGet(`https://www.${domain}`, 4500);
      homepageHtml = r2.data;
      baseUrl = r2.finalUrl || `https://www.${domain}`;
      out.website = new URL(baseUrl).origin;
    } catch {
      return out;
    }
  }

  const subpagesToVisit = new Set();
  if (homepageHtml) {
    const $ = cheerio.load(homepageHtml);
    out.metaDescription = (
      $('meta[name="description"]').attr('content') ||
      $('meta[property="og:description"]').attr('content') ||
      ''
    ).trim().slice(0, 400);

    addEmails(extractCleanEmails(cleanHtmlToText(homepageHtml), homepageHtml, { allowedDomain: domain }), baseUrl);

    // Discover real links on homepage for contact / careers / legal / LinkedIn
    $('a[href]').each((_, el) => {
      const href = ($(el).attr('href') || '').trim();
      const text = $(el).text().toLowerCase().trim();
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;

      if (/linkedin\.com\/company\//i.test(href) && !out.linkedinUrl) {
        out.linkedinUrl = href.split('?')[0];
        return;
      }
      if (href.startsWith('mailto:')) {
        addEmails(extractCleanEmails('', href, { allowedDomain: domain }), baseUrl);
        return;
      }

      let abs = '';
      try {
        abs = new URL(href, out.website).toString();
      } catch {
        return;
      }
      if (getRootDomain(abs) !== domain) return;

      const combined = `${abs.toLowerCase()} ${text}`;
      if (/career|carri[eè]re|recrut|jobs|join-us|rejoindre|talents/i.test(combined)) {
        if (!out.careersUrl) out.careersUrl = abs;
        subpagesToVisit.add(abs);
      } else if (/contact|nous-contacter|mentions-legales|legal|about|a-propos/i.test(combined)) {
        if (/contact/i.test(combined) && !out.contactUrl) out.contactUrl = abs;
        subpagesToVisit.add(abs);
      }
    });
  }

  // Fallback standard paths if homepage didn't list them
  if (subpagesToVisit.size < 2) {
    subpagesToVisit.add(`${out.website}/contact`);
    subpagesToVisit.add(`${out.website}/careers`);
    subpagesToVisit.add(`${out.website}/recrutement`);
  }

  const targets = Array.from(subpagesToVisit).slice(0, 4);
  await Promise.allSettled(
    targets.map(async (pageUrl) => {
      try {
        const res = await httpGet(pageUrl, 4000);
        addEmails(extractCleanEmails(cleanHtmlToText(res.data), res.data, { allowedDomain: domain }), pageUrl);
      } catch {
        // ignore 404/403 subpages
      }
    })
  );

  out.emails = Array.from(foundMap.values()).sort((a, b) => {
    if (a.category === 'hiring' && b.category !== 'hiring') return -1;
    if (b.category === 'hiring' && a.category !== 'hiring') return 1;
    return 0;
  });

  return out;
}

function buildSuggestedHrPatterns(domain, { isMorocco = false, isIntern = false, mxVerified = false, existingEmails = [] } = {}) {
  if (!domain || !mxVerified) return [];
  const existing = new Set(existingEmails.map(e => (e.email || e).toLowerCase()));
  const locals = isMorocco
    ? (isIntern ? ['recrutement', 'stages', 'rh', 'careers'] : ['recrutement', 'rh', 'careers', 'contact'])
    : (isIntern ? ['careers', 'internships', 'jobs', 'talent'] : ['careers', 'jobs', 'talent', 'hr']);

  const patterns = [];
  for (const local of locals) {
    const email = `${local}@${domain}`;
    if (existing.has(email)) continue;
    patterns.push({
      email,
      source: 'mx_pattern',
      confidence: 'pattern_mx_verified',
      category: local === 'contact' ? 'general' : 'hiring',
      note: 'MX-verified mail domain · standard HR inbox pattern'
    });
    if (patterns.length >= 3) break;
  }
  return patterns;
}

function decodeAndStripHtml(raw) {
  let text = String(raw || '');
  // Decode HTML entities twice to handle double-encoded ATS descriptions (&amp;lt;li&amp;gt;)
  for (let i = 0; i < 2; i++) {
    text = text
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x27;/gi, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  }
  return text
    .replace(/<\/(li|p|div|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function buildDeterministicRoleAnalysis({ job, fullDescription, detectedSkills, companySummary, isMorocco }) {
  const cleanedDescription = decodeAndStripHtml(fullDescription);
  const lines = cleanedDescription
    .split(/\n+/)
    .map(l => l.replace(/^[•\-–*]\s*/, '').trim())
    .filter(l => l.length >= 25 && l.length <= 260);

  const responsibilities = [];
  const requirements = [];
  for (const line of lines) {
    if (/(bac\+|dipl[oô]me|ing[eé]nieur|master|licence|degree|years? of experience|ans? d['’]exp|fran[çc]ais|anglais|english|french|ma[îi]trise|connaissance)/i.test(line)) {
      if (requirements.length < 4) requirements.push(line);
    } else if (/(d[eé]velopp|concev|mainten|particip|build|design|implement|collaborat|int[eé]gr|optimis|deploy|architect|manage|cr[eé]er)/i.test(line)) {
      if (responsibilities.length < 4) responsibilities.push(line);
    }
  }

  const allTech = detectedSkills.allDetected || [];
  const mustHaveTech = allTech.slice(0, 10);
  const niceToHaveTech = allTech.slice(10, 16);

  return {
    mustHaveTech,
    niceToHaveTech,
    responsibilities: responsibilities.slice(0, 4),
    requirements: requirements.slice(0, 4),
    companySummary: companySummary || `${job.company || 'This company'} is hiring for ${job.title || 'an engineering role'}${job.location ? ` (${job.location})` : ''}.`,
    applicationTip: mustHaveTech.length > 0
      ? (isMorocco
          ? `Mentionne directement ton expérience concrète avec ${mustHaveTech.slice(0, 3).join(', ')} dès les 2 premières lignes de ton email.`
          : `Lead your first two sentences with a real project you shipped using ${mustHaveTech.slice(0, 3).join(', ')}.`)
      : (isMorocco
          ? `Reste direct : 1 projet concret livré + ta disponibilité pour un échange technique de 10 min.`
          : `Keep your email concise: reference one concrete shipped project and ask for a quick 10-minute intro chat.`),
    engine: 'deterministic'
  };
}

async function analyzeRoleWithAI({ job, fullDescription, detectedSkills, companySummary, isMorocco }, deps = {}) {
  const fallback = buildDeterministicRoleAnalysis({ job, fullDescription, detectedSkills, companySummary, isMorocco });
  if (deps.skipLlm || (!fullDescription || fullDescription.length < 80)) {
    return fallback;
  }

  const llmCall = deps.llmCall || callLlmJson;
  const langLabel = isMorocco ? 'French (clear, direct)' : 'English (clear, direct)';

  const systemPrompt = [
    'You are a technical recruiter analyst extracting exact job requirements from a scraped job posting.',
    'STRICT FACT RULE: Extract ONLY technologies, frameworks, libraries, databases, cloud tools, and requirements that actually appear in the provided job text. NEVER invent skills or facts.',
    'Return ONLY valid JSON matching the exact schema.'
  ].join('\n');

  const userPrompt = `JOB TITLE: ${job.title || ''}
COMPANY: ${job.company || ''}
LOCATION: ${job.location || ''}
PRE-DETECTED TECH: ${(detectedSkills.allDetected || []).join(', ') || 'None yet'}
COMPANY META: ${companySummary || 'N/A'}

FULL SCRAPED JOB POSTING:
${fullDescription.slice(0, 5000)}

Extract a concise structured JSON brief (write descriptions/tips in ${langLabel}):
{
  "mustHaveTech": ["Exact languages, frameworks, databases, DevOps tools explicitly required (max 12)"],
  "niceToHaveTech": ["Optional / plus technologies mentioned (max 6)"],
  "responsibilities": ["3 to 4 crisp, factual bullets of what the engineer will build/do"],
  "requirements": ["2 to 4 crisp bullets: degree, experience years, languages, work mode"],
  "companySummary": "1 to 2 factual sentences about what this company does",
  "applicationTip": "1 sharp, concrete tip for emailing this company about this specific role"
}`;

  try {
    const llmRes = await llmCall({
      systemPrompt,
      prompt: userPrompt,
      temperature: 0.2,
      timeoutMs: 18000,
      context: 'job-research'
    });

    if (llmRes && llmRes.data && typeof llmRes.data === 'object') {
      const d = llmRes.data;
      const mergeTech = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map(s => normalizeSkillName(String(s))).filter(Boolean))];
      const llmMust = mergeTech(d.mustHaveTech);
      const llmNice = mergeTech(d.niceToHaveTech);

      // Ensure every deterministic skill found in the ad is represented
      const seen = new Set([...llmMust, ...llmNice].map(s => s.toLowerCase()));
      for (const s of detectedSkills.allDetected || []) {
        if (!seen.has(s.toLowerCase()) && llmMust.length < 14) {
          llmMust.push(s);
          seen.add(s.toLowerCase());
        }
      }

      return {
        mustHaveTech: llmMust.length ? llmMust : fallback.mustHaveTech,
        niceToHaveTech: llmNice.length ? llmNice : fallback.niceToHaveTech,
        responsibilities: Array.isArray(d.responsibilities) && d.responsibilities.length ? d.responsibilities.slice(0, 5).map(String) : fallback.responsibilities,
        requirements: Array.isArray(d.requirements) && d.requirements.length ? d.requirements.slice(0, 5).map(String) : fallback.requirements,
        companySummary: (typeof d.companySummary === 'string' && d.companySummary.trim().length > 15) ? d.companySummary.trim() : fallback.companySummary,
        applicationTip: (typeof d.applicationTip === 'string' && d.applicationTip.trim().length > 15) ? d.applicationTip.trim() : fallback.applicationTip,
        engine: `ai:${llmRes.provider}`
      };
    }
  } catch (err) {
    logger.debug({ err: err.message }, 'AI job research fallback triggered');
  }

  return fallback;
}

function buildResearchCacheKey(job) {
  return String(job.id || job.url || `${job.company || ''}:${job.title || ''}`).trim().slice(0, 240);
}

async function researchJobAndCompany(jobInput = {}, options = {}) {
  const { forceRefresh = false, userProfile = null, deps = {} } = options;
  const cacheKey = buildResearchCacheKey(jobInput);

  // 1. Check 24h SQLite cache first
  if (!forceRefresh && cacheKey) {
    try {
      const cached = db.prepare('SELECT full_description, intel_json, updated_at FROM job_intelligence WHERE job_key = ?').get(cacheKey);
      if (cached && cached.updated_at && (Date.now() - new Date(cached.updated_at).getTime()) < CACHE_TTL_MS) {
        const intel = JSON.parse(cached.intel_json);
        const recalculatedMatch = userProfile
          ? calculateMatchScore({
              ...jobInput,
              description: cached.full_description || jobInput.description || '',
              tags: [...(jobInput.tags || []), ...(intel.techStack?.mustHave || []), ...(intel.techStack?.niceToHave || [])]
            }, userProfile)
          : null;
        return {
          ...intel,
          fromCache: true,
          ...(recalculatedMatch ? { matchAnalysis: recalculatedMatch } : {})
        };
      }
    } catch {
      // cache read non-fatal
    }
  }

  const locationStr = String(jobInput.location || '');
  const titleStr = String(jobInput.title || '');
  const isMorocco = /morocco|maroc|casablanca|rabat|tanger|tangier|marrakech|f[eè]s|agadir|oujda|benguerir|k[eé]nitra|rekrute|emploi\.ma|dreamjob/i.test(
    `${locationStr} ${jobInput.source || ''} ${jobInput.url || ''}`
  );
  const isIntern = /\b(stage|pfe|stagiaire|intern|internship|alternance)\b/i.test(
    `${titleStr} ${jobInput.contract || ''} ${jobInput.experienceLevel || ''}`
  );

  // 2. Deep-scrape the real job posting URL
  const scraped = await scrapeJobPosting(jobInput.url, deps);

  const effectiveCompany = (
    (!jobInput.company || CONFIDENTIAL_COMPANY_RE.test(jobInput.company) || GENERIC_SECTOR_RE.test(jobInput.company.trim())) && scraped.jsonLdCompanyName
      ? scraped.jsonLdCompanyName
      : (jobInput.company || '')
  ).trim();

  const fullDescription = (
    scraped.fullDescription && scraped.fullDescription.length > String(jobInput.description || '').length
      ? scraped.fullDescription
      : (jobInput.description || jobInput.descriptionSnippet || scraped.fullDescription || '')
  ).trim();

  // 3. Extract exact technologies & frameworks from the full scraped posting
  const detectedSkills = extractTaxonomySkills(
    `${titleStr}\n${fullDescription}\n${(jobInput.tags || []).join(' ')}`
  );

  // 4. Discover official company domain + verify MX + crawl company website for hiring emails
  const companyInfo = await discoverCompanyDomain(
    effectiveCompany,
    {
      jsonLdCompanyUrl: scraped.jsonLdCompanyUrl,
      externalCompanyUrl: scraped.externalCompanyUrl,
      isMorocco
    },
    deps
  );

  let mxInfo = companyInfo.mxResult || { mxVerified: false, mailProvider: '', mxHost: '' };
  let siteCrawl = { website: companyInfo.website, careersUrl: companyInfo.careersUrl, contactUrl: '', linkedinUrl: '', metaDescription: '', emails: [] };

  if (companyInfo.domain && !companyInfo.isConfidential) {
    const [mxRes, crawlRes] = await Promise.allSettled([
      companyInfo.mxResult ? Promise.resolve(companyInfo.mxResult) : verifyDomainMx(companyInfo.domain, deps),
      crawlCompanySite(companyInfo.domain, companyInfo.careersUrl, deps)
    ]);
    if (mxRes.status === 'fulfilled') mxInfo = mxRes.value;
    if (crawlRes.status === 'fulfilled') siteCrawl = crawlRes.value;
  }

  // Merge verified emails (Job Posting first, then Company Website)
  const verifiedEmailsMap = new Map();
  for (const em of [...scraped.emails, ...(siteCrawl.emails || [])]) {
    if (!verifiedEmailsMap.has(em.email)) {
      verifiedEmailsMap.set(em.email, em);
    }
  }
  const verifiedEmails = Array.from(verifiedEmailsMap.values());

  // Build transparent MX-validated HR patterns ONLY if domain has live MX records and < 2 verified hiring emails
  const verifiedHiringCount = verifiedEmails.filter(e => e.category === 'hiring').length;
  const suggestedPatterns = verifiedHiringCount < 2
    ? buildSuggestedHrPatterns(companyInfo.domain, {
        isMorocco,
        isIntern,
        mxVerified: mxInfo.mxVerified,
        existingEmails: verifiedEmails
      })
    : [];

  // 5. Run AI / deterministic role & framework analysis on the FULL scraped description
  const companyContextText = companyInfo.summary || siteCrawl.metaDescription || '';
  const analysis = await analyzeRoleWithAI(
    {
      job: { ...jobInput, company: effectiveCompany },
      fullDescription,
      detectedSkills,
      companySummary: companyContextText,
      isMorocco
    },
    deps
  );

  const linkedinPeopleQuery = effectiveCompany && !companyInfo.isConfidential
    ? `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/in ("Recruiter" OR "Talent Acquisition" OR "RH" OR "Engineering Manager") "${effectiveCompany}"${isMorocco ? ' Morocco OR Maroc' : ''}`)}`
    : '';

  const intelPayload = {
    success: true,
    jobId: jobInput.id || '',
    title: jobInput.title || '',
    location: jobInput.location || '',
    scrapedFullPage: scraped.fetched,
    fullDescription,
    salary: scraped.salary || jobInput.salary || '',
    employmentType: scraped.employmentType || jobInput.contract || '',
    techStack: {
      mustHave: analysis.mustHaveTech,
      niceToHave: analysis.niceToHaveTech,
      byCategory: detectedSkills.byCategory,
      allDetected: [...new Set([...analysis.mustHaveTech, ...analysis.niceToHaveTech, ...detectedSkills.allDetected])]
    },
    responsibilities: analysis.responsibilities,
    requirements: analysis.requirements,
    applicationTip: analysis.applicationTip,
    analysisEngine: analysis.engine,
    company: {
      name: effectiveCompany || jobInput.company || 'Confidential Company',
      isConfidential: Boolean(companyInfo.isConfidential),
      domain: companyInfo.domain || '',
      website: siteCrawl.website || companyInfo.website || '',
      careersUrl: siteCrawl.careersUrl || companyInfo.careersUrl || '',
      contactUrl: siteCrawl.contactUrl || '',
      linkedinUrl: siteCrawl.linkedinUrl || '',
      linkedinPeopleSearchUrl: linkedinPeopleQuery,
      summary: analysis.companySummary || companyContextText,
      mxVerified: Boolean(mxInfo.mxVerified),
      mailProvider: mxInfo.mailProvider || ''
    },
    emails: {
      verified: verifiedEmails,
      suggestedPatterns,
      bestEmail: verifiedEmails[0]?.email || suggestedPatterns[0]?.email || '',
      bestEmailConfidence: verifiedEmails[0]?.confidence || suggestedPatterns[0]?.confidence || ''
    },
    researchedAt: new Date().toISOString()
  };

  // 6. Persist in SQLite cache AND enrich jobs table so CV Studio & Cold Email use the full JD + exact tech!
  try {
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO job_intelligence (job_key, job_id, company, url, full_description, intel_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(job_key) DO UPDATE SET
        full_description = excluded.full_description,
        intel_json = excluded.intel_json,
        updated_at = excluded.updated_at
    `).run(cacheKey, jobInput.id || '', effectiveCompany, jobInput.url || '', fullDescription, JSON.stringify(intelPayload), nowIso);

    if (jobInput.id && fullDescription.length > 80) {
      const mergedTags = [...new Set([...(jobInput.tags || []), ...intelPayload.techStack.allDetected])];
      db.prepare(`
        UPDATE jobs
        SET description = CASE WHEN LENGTH(?) > LENGTH(COALESCE(description, '')) THEN ? ELSE description END,
            tags_json = ?
        WHERE id = ? OR external_id = ?
      `).run(fullDescription, fullDescription, JSON.stringify(mergedTags), jobInput.id, jobInput.id);
    }
  } catch (err) {
    logger.debug({ err: err.message }, 'Failed to cache job intelligence');
  }

  // 7. Recalculate real ATS match score against user's CV with full scraped stack
  const matchAnalysis = userProfile
    ? calculateMatchScore({
        ...jobInput,
        description: fullDescription,
        tags: [...(jobInput.tags || []), ...intelPayload.techStack.allDetected]
      }, userProfile)
    : null;

  return {
    ...intelPayload,
    fromCache: false,
    ...(matchAnalysis ? { matchAnalysis } : {})
  };
}

module.exports = {
  isSafePublicUrl,
  extractCleanEmails,
  scrapeJobPosting,
  discoverCompanyDomain,
  verifyDomainMx,
  crawlCompanySite,
  buildSuggestedHrPatterns,
  researchJobAndCompany,
  KNOWN_COMPANIES
};
