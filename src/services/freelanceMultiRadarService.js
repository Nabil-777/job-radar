const axios = require('axios');
const crypto = require('crypto');
const { extractTaxonomySkills } = require('../utils/skillTaxonomy');

function shortStableHash(input) {
  return crypto.createHash('sha1').update(String(input || '')).digest('hex').slice(0, 12);
}
const {
  fetchFreelancerProjects,
  scoreFreelanceOpportunity,
  extractCandidateProfileFacts
} = require('./freelanceService');

const MULTI_CACHE = new Map();
const MULTI_CACHE_TTL_MS = 90 * 1000;

const US_ONLY_RE = /\b(us\s*only|usa\s*only|united\s*states\s*only|u\.s\.\s*only|canada\s*only|uk\s*only|philippines\s*only|india\s*only|must\s*reside\s*in\s*the\s*us|us\s*work\s*authorization|us\s*citizens?\s*only)\b/i;
const MOROCCO_OK_RE = /\b(worldwide|anywhere|global|emea|africa|europe|morocco|maroc|remote|international|utc|cet|gmt)\b/i;

function decodeHtmlEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatAgeLabel(ageMinutes) {
  if (ageMinutes === null || ageMinutes === undefined || Number.isNaN(ageMinutes)) return 'Recent';
  if (ageMinutes < 2) return 'Just now';
  if (ageMinutes < 60) return `${Math.round(ageMinutes)}m ago`;
  const hrs = Math.floor(ageMinutes / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function parseCodeurBudgetEur(text = '') {
  const clean = String(text).replace(/\u00A0|\s+/g, ' ');
  const range = clean.match(/Budget\s*:\s*([\d\s]+)\s*€\s*(?:à|-)\s*([\d\s]+)\s*€/i);
  if (range) {
    const min = Number(range[1].replace(/\s/g, '')) || 0;
    const max = Number(range[2].replace(/\s/g, '')) || min;
    return { min, max, label: `${min.toLocaleString('fr-FR')}€ - ${max.toLocaleString('fr-FR')}€` };
  }
  const less = clean.match(/Budget\s*:\s*Moins\s+de\s+([\d\s]+)\s*€/i);
  if (less) {
    const max = Number(less[1].replace(/\s/g, '')) || 500;
    return { min: Math.round(max * 0.4), max, label: `< ${max}€` };
  }
  const more = clean.match(/Budget\s*:\s*Plus\s+de\s+([\d\s]+)\s*€/i);
  if (more) {
    const min = Number(more[1].replace(/\s/g, '')) || 10000;
    return { min, max: Math.round(min * 1.5), label: `> ${min.toLocaleString('fr-FR')}€` };
  }
  return { min: 300, max: 1200, label: 'Devis sur mesure (EUR)' };
}

/**
 * Account-Aware Win Probability Engine:
 * Evaluates a candidate's realistic % chance to actually WIN an opportunity based on:
 * - Their linked platform account stage (new = 0 reviews, growing = 1-5 reviews, established = 5+)
 * - Competition density & freshness window
 * - Real CV stack overlap & proof
 * - Morocco / Francophone / 1337 unfair advantage
 */
function computeAccountWinChance(project, { profile = {}, connectedAccounts = [] } = {}) {
  const facts = extractCandidateProfileFacts(profile);
  const accMap = new Map(connectedAccounts.map(a => [a.platform, a]));
  const platformKey = project.platform || 'freelancer';
  const linkedAcc = accMap.get(platformKey) || null;
  const isLinkedPlatform = Boolean(linkedAcc);

  // Determine effective account maturity ('new' | 'growing' | 'established')
  const stageFromAcc = linkedAcc?.meta?.accountStage;
  const reviewsFromAcc = Number(linkedAcc?.meta?.reviewsCount) || 0;
  let accountStage = stageFromAcc || (reviewsFromAcc >= 5 ? 'established' : reviewsFromAcc >= 1 ? 'growing' : 'new');
  if (!['new', 'growing', 'established'].includes(accountStage)) accountStage = 'new';

  const whyYouCanWin = [];
  const whyRisky = [];

  // Start from skill + base deal fit
  const matchedCount = (project.matchedSkills || []).length;
  const missingCount = (project.missingSkills || []).length;
  const totalSkills = matchedCount + missingCount;
  const stackRatio = totalSkills > 0 ? matchedCount / totalSkills : 0.55;

  let prob = 30 + Math.round(stackRatio * 28);
  if (matchedCount >= 3) {
    whyYouCanWin.push(`Strong stack match (${project.matchedSkills.slice(0, 4).join(', ')})`);
  } else if (matchedCount >= 1) {
    whyYouCanWin.push(`Direct stack overlap (${project.matchedSkills.slice(0, 3).join(', ')})`);
  } else if (missingCount >= 3) {
    prob -= 12;
    whyRisky.push(`Low direct stack match — needs ramp-up on ${project.missingSkills.slice(0, 3).join(', ')}`);
  }

  // Platform & Account-Stage Dynamics
  const isNoReviewGateChannel = ['codeur', 'hn_freelance', 'remote_contract', 'github_bounty'].includes(platformKey);
  const bidCount = typeof project.bidCount === 'number' ? project.bidCount : null;
  const usdMax = Number(project.budgetUsdMax) || 0;
  const ageMin = typeof project.ageMinutes === 'number' ? project.ageMinutes : null;

  if (isNoReviewGateChannel) {
    prob += platformKey === 'github_bounty' ? 16 : 14;
    if (platformKey === 'codeur') {
      whyYouCanWin.push('French SME marketplace (Codeur.com) — far less global spam & high Morocco/FR acceptance');
    } else if (platformKey === 'github_bounty') {
      if (bidCount !== null && bidCount <= 3) {
        prob += 10;
        whyYouCanWin.push(`Open GitHub Paid Bounty (${bidCount} comments) — 0 Connects, 0-review barrier, paid on PR merge!`);
      } else {
        whyYouCanWin.push('Open GitHub Paid Bounty — judged purely on code quality (1337 advantage), zero Connects cost');
      }
    } else if (platformKey === 'hn_freelance') {
      whyYouCanWin.push('Direct founder post (Ask HN) — zero 0-review gate, judged directly on GitHub & pitch');
    } else {
      whyYouCanWin.push('Direct remote contract — judged on engineering proof, not marketplace review count');
    }
  } else {
    // Marketplace with bidding & review bias (Freelancer.com, Upwork, Fiverr)
    if (accountStage === 'new') {
      if (bidCount !== null) {
        if (bidCount <= 6) {
          prob += 20;
          whyYouCanWin.push(`0-review sweet spot: only ${bidCount} bid(s) so far — you can stand out easily`);
        } else if (bidCount <= 14) {
          prob += 10;
          whyYouCanWin.push(`Manageable competition (${bidCount} bids)`);
        } else if (bidCount >= 28) {
          prob -= 22;
          whyRisky.push(`Too crowded (${bidCount} bids) for a 0-review account`);
        } else {
          prob -= 8;
          whyRisky.push(`${bidCount} bids already — pitch must diagnose a specific bug in line 1`);
        }
      }
      if (usdMax > 0 && usdMax >= 45 && usdMax <= 750) {
        prob += 12;
        whyYouCanWin.push(`Ideal starter budget (~$${usdMax}) — fastest path to your first 5-star reviews`);
      } else if (usdMax > 3500) {
        prob -= 15;
        whyRisky.push(`High-ticket enterprise budget (~$${usdMax}) — buyers usually pick 5+ review profiles first`);
      } else if (usdMax > 0 && usdMax < 30) {
        prob -= 12;
        whyRisky.push(`Very low budget (~$${usdMax}) — race-to-the-bottom risk`);
      }
    } else if (accountStage === 'growing') {
      if (bidCount !== null && bidCount <= 15) {
        prob += 14;
        whyYouCanWin.push(`Low competition (${bidCount} bids) + your Growing profile credibility`);
      } else if (bidCount !== null && bidCount >= 35) {
        prob -= 14;
        whyRisky.push(`Heavy competition (${bidCount} bids)`);
      }
      if (usdMax >= 150 && usdMax <= 2500) {
        prob += 10;
        whyYouCanWin.push(`Strong mid-tier budget match (~$${usdMax})`);
      }
    } else {
      // Established 5+ reviews
      prob += 10;
      whyYouCanWin.push('Established account reputation boosts shortlist odds');
      if (bidCount !== null && bidCount <= 20) prob += 8;
    }
  }

  // Freshness First-Mover Boost
  if (ageMin !== null) {
    if (ageMin <= 30) {
      prob += 15;
      whyYouCanWin.push(`First-mover window (${formatAgeLabel(ageMin)}) — early replies win 3x more often`);
    } else if (ageMin <= 180) {
      prob += 8;
      whyYouCanWin.push(`Fresh listing (${formatAgeLabel(ageMin)})`);
    } else if (ageMin > 4320) {
      prob -= 10;
      whyRisky.push(`Older post (${formatAgeLabel(ageMin)}) — may already be in interviews`);
    }
  }

  // Francophone / 1337 Morocco Advantage
  const isFrenchBrief = /\b(développement|application|site web|création|refonte|mission|projet|devis|français|francophone)\b/i.test(
    `${project.title || ''} ${project.description || ''}`
  );
  const speaksFrench = facts.spokenLanguages.some(l => /fr/i.test(l));
  if (isFrenchBrief && speaksFrench) {
    prob += 10;
    whyYouCanWin.push(`Francophone client + GMT+1 timezone${facts.is42Or1337 ? ' + 1337 (Réseau 42) prestige' : ''}`);
  }

  // Payment verified / client hire rate signals (when available)
  if (project.paymentVerified === false) {
    prob -= 14;
    whyRisky.push('Payment method unverified');
  }

  // Linked account boost indicator
  if (isLinkedPlatform && linkedAcc?.hasToken && platformKey === 'freelancer') {
    whyYouCanWin.push('Official Freelancer.com OAuth API connected — 1-click instant bid ready');
  }

  const winChancePct = Math.max(8, Math.min(94, Math.round(prob)));
  const winTier = winChancePct >= 66 ? 'HIGH' : (winChancePct >= 46 ? 'MEDIUM' : 'LOW');

  let bestMove = 'Draft a 2-line diagnostic pitch and send within 10 minutes.';
  if (platformKey === 'freelancer' && linkedAcc?.hasToken) {
    bestMove = 'Review the Milestone Sniper Bid and submit via Official Freelancer.com API right now.';
  } else if (platformKey === 'github_bounty') {
    bestMove = 'Comment your technical approach on the GitHub issue, fork the repo, and open a clean PR to claim the USD bounty.';
  } else if (platformKey === 'codeur') {
    bestMove = 'Envoie un devis clair en 3 jalons (30/40/30) en mettant en avant 1337 + un lien GitHub/démo.';
  } else if (platformKey === 'hn_freelance') {
    bestMove = 'Email or reply directly to the founder with 1 relevant production project + GitHub link.';
  } else if (winTier === 'LOW') {
    bestMove = 'Skip or save Connects — focus on HIGH CHANCE (66%+) opportunities first.';
  }

  return {
    winChancePct,
    winTier,
    accountStageUsed: accountStage,
    isLinkedPlatform,
    whyYouCanWin: whyYouCanWin.slice(0, 4),
    whyRisky: whyRisky.slice(0, 3),
    bestMove
  };
}

/**
 * Fetch live French Freelance projects from Codeur.com public RSS feeds (Développement + Web)
 */
async function fetchCodeurProjects({ query = '', profile = {}, httpClient = axios } = {}) {
  const feeds = [
    'https://www.codeur.com/projects/c/developpement.rss',
    'https://www.codeur.com/projects/c/web.rss'
  ];
  const results = await Promise.allSettled(
    feeds.map(url => httpClient.get(url, {
      headers: { 'User-Agent': 'JobRadar-FreelanceRadar/2.0' },
      timeout: 8000
    }))
  );

  const seen = new Set();
  const items = [];
  const nowMs = Date.now();
  const qLower = String(query || '').trim().toLowerCase();
  const qTokens = qLower ? qLower.split(/[\s,]+/).filter(t => t.length >= 2) : [];

  for (const r of results) {
    if (r.status !== 'fulfilled' || typeof r.value?.data !== 'string') continue;
    const rawItems = r.value.data.match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const block of rawItems) {
      const title = decodeHtmlEntities((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const link = decodeHtmlEntities((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
      const guid = decodeHtmlEntities((block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i) || [])[1] || link);
      const pubDate = decodeHtmlEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
      const descRaw = decodeHtmlEntities((block.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '');
      if (!title || !link || seen.has(guid)) continue;
      seen.add(guid);

      // Keep IT / Web / Dev / SaaS / Automation / API / E-commerce projects; skip pure offline/print/teleprospection
      const combined = `${title} ${descRaw}`;
      if (/\b(téléprospect|flyer|brochure|logo\s*seul|voix\s*off|traduction\s*juridique|plombier|architecte\s*d'intérieur)\b/i.test(combined)) {
        continue;
      }
      if (qTokens.length && !qTokens.some(tok => combined.toLowerCase().includes(tok))) {
        continue;
      }

      const budget = parseCodeurBudgetEur(descRaw);
      const eurToUsd = 1.08;
      const pubMs = pubDate ? Date.parse(pubDate) : nowMs;
      const ageMinutes = Number.isFinite(pubMs) ? Math.max(0, Math.round((nowMs - pubMs) / 60000)) : 60;
      const cleanDesc = descRaw.replace(/Voir ce projet sur Codeur/gi, '').trim();
      const extracted = extractTaxonomySkills(combined).allDetected || [];
      const catMatch = descRaw.match(/Catégories\s*:\s*([^.]+)/i);
      const cats = catMatch ? catMatch[1].split(',').map(s => s.trim()).filter(Boolean).slice(0, 4) : [];
      const skills = [...new Set([...extracted, ...cats])].slice(0, 8);

      const baseProject = {
        id: `codeur_${guid.replace(/\W+/g, '').slice(-12)}`,
        externalProjectId: Number(guid) || null,
        platform: 'codeur',
        platformLabel: 'Codeur.com (FR)',
        title,
        description: cleanDesc,
        type: 'fixed',
        currencyCode: 'EUR',
        currencySign: '€',
        exchangeRate: eurToUsd,
        budgetMin: budget.min,
        budgetMax: budget.max,
        budgetUsdMin: Math.round(budget.min * eurToUsd),
        budgetUsdMax: Math.round(budget.max * eurToUsd),
        budgetLabel: budget.label,
        bidCount: null,
        bidAvg: 0,
        bidAvgUsd: 0,
        submittedAt: Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : new Date().toISOString(),
        ageMinutes,
        ageLabel: formatAgeLabel(ageMinutes),
        skills: skills.length ? skills : ['Full-Stack', 'Web', 'API'],
        url: link
      };

      const scoring = scoreFreelanceOpportunity(baseProject, profile);
      items.push({ ...baseProject, ...scoring, suggestedBidLabel: scoring.suggestedBid.label });
    }
  }
  return items.slice(0, 20);
}

/**
 * Fetch open, unrewarded Paid Open-Source Bounties (Algora 💎 Bounty) via Official GitHub REST API
 * Huge High-Win-Chance channel for 1337/42 developers with 0 marketplace reviews!
 */
async function fetchGitHubPaidBounties({ query = '', profile = {}, httpClient = axios } = {}) {
  try {
    const qExtra = String(query || '').trim();
    const ghQuery = `label:"💎 Bounty" is:issue is:open -label:"💰 Rewarded"${qExtra ? ` ${qExtra}` : ''}`;
    const res = await httpClient.get('https://api.github.com/search/issues', {
      params: { q: ghQuery, sort: 'updated', order: 'desc', per_page: 14 },
      headers: {
        'User-Agent': 'JobRadar-FreelanceHub/2.0',
        Accept: 'application/vnd.github+json'
      },
      timeout: 8000
    });
    const items = res.data?.items || [];
    const nowMs = Date.now();
    const bounties = [];
    const perRepoCount = new Map();

    for (const it of items) {
      if ((it.comments || 0) > 25) continue; // skip heavily contested old threads
      const repoName = String(it.repository_url || '').split('/repos/')[1] || 'GitHub Open-Source';
      const seenRepo = perRepoCount.get(repoName) || 0;
      if (seenRepo >= 2) continue; // keep feed diverse across distinct repositories
      perRepoCount.set(repoName, seenRepo + 1);
      const bodyClean = decodeHtmlEntities(it.body || '').slice(0, 1400);
      const combined = `${it.title || ''} ${bodyClean}`;
      const amountMatch = combined.match(/\$\s?(\d{2,5}(?:,\d{3})?)/);
      const usdAmount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 150;
      const skills = [...new Set([
        ...(extractTaxonomySkills(combined).allDetected || []),
        ...(it.labels || []).map(l => l.name).filter(n => n && !/bounty|reward|good first|enhancement|bug/i.test(n)).slice(0, 3)
      ])].slice(0, 7);

      const updatedMs = it.updated_at ? Date.parse(it.updated_at) : nowMs;
      const ageMinutes = Number.isFinite(updatedMs) ? Math.max(0, Math.round((nowMs - updatedMs) / 60000)) : 240;

      const baseProject = {
        id: `ghb_${it.id}`,
        externalProjectId: null,
        platform: 'github_bounty',
        platformLabel: 'GitHub Paid Bounty',
        title: `[${repoName}] ${String(it.title || '').trim()}`,
        description: bodyClean || `Paid open-source GitHub issue on ${repoName}. Fork, solve cleanly, and submit a PR to earn the bounty.`,
        type: 'fixed',
        currencyCode: 'USD',
        currencySign: '$',
        exchangeRate: 1,
        budgetMin: usdAmount,
        budgetMax: usdAmount,
        budgetUsdMin: usdAmount,
        budgetUsdMax: usdAmount,
        budgetLabel: amountMatch ? `$${usdAmount} USD Bounty (Paid on PR Merge)` : 'Paid USD Bounty (Algora)',
        bidCount: Number(it.comments) || 0,
        bidAvg: usdAmount,
        bidAvgUsd: usdAmount,
        submittedAt: it.created_at || new Date(updatedMs).toISOString(),
        ageMinutes,
        ageLabel: formatAgeLabel(ageMinutes),
        skills: skills.length ? skills : ['Git', 'Open Source', 'Full-Stack'],
        url: it.html_url
      };
      const scoring = scoreFreelanceOpportunity(baseProject, profile);
      bounties.push({ ...baseProject, ...scoring, suggestedBidLabel: `$${usdAmount} USD (PR Bounty)` });
    }
    return bounties.slice(0, 12);
  } catch {
    return [];
  }
}

/**
 * Fetch direct startup founder freelance/contract posts strictly inside official
 * "Ask HN: Who is hiring?" / "SEEKING FREELANCER" threads via HN Algolia API.
 */
async function fetchHnFreelanceLeads({ query = '', profile = {}, httpClient = axios } = {}) {
  const sinceSec = Math.floor(Date.now() / 1000) - 45 * 24 * 3600;
  const searchQueries = String(query || '').trim()
    ? [`"SEEKING FREELANCER" ${query}`, `"REMOTE" "contract" ${query}`]
    : ['"SEEKING FREELANCER"', '"Ask HN: Who is hiring" "REMOTE" "contract"'];

  try {
    const settled = await Promise.allSettled(
      searchQueries.map(q =>
        httpClient.get('https://hn.algolia.com/api/v1/search_by_date', {
          params: {
            query: q,
            tags: 'comment',
            numericFilters: `created_at_i>${sinceSec}`,
            hitsPerPage: 15
          },
          timeout: 8000
        })
      )
    );

    const seen = new Set();
    const nowMs = Date.now();
    const leads = [];

    for (const r of settled) {
      if (r.status !== 'fulfilled') continue;
      for (const h of r.value?.data?.hits || []) {
        if (seen.has(h.objectID)) continue;
        seen.add(h.objectID);
        // Strictly restrict to official Ask HN Hiring / Freelancer threads!
        if (!/who is hiring|freelancer|seeking freelancer/i.test(String(h.story_title || ''))) continue;

        const text = decodeHtmlEntities(h.comment_text || '');
        if (text.length < 80) continue;
        if (/\b(seeking\s+work|available\s+for\s+hire|for\s+hire)\b/i.test(text.slice(0, 140))) continue;
        if (US_ONLY_RE.test(text)) continue;

        const firstLine = text.split(/[|\n]/).slice(0, 2).join(' · ').trim().slice(0, 105) || 'Startup Freelance / Contract Developer';
        const skills = (extractTaxonomySkills(text).allDetected || []).slice(0, 8);
        const createdMs = (h.created_at_i || Math.floor(nowMs / 1000)) * 1000;
        const ageMinutes = Math.max(0, Math.round((nowMs - createdMs) / 60000));
        const baseProject = {
          id: `hn_${h.objectID}`,
          externalProjectId: null,
          platform: 'hn_freelance',
          platformLabel: 'Startup Direct (HN)',
          title: firstLine,
          description: text.slice(0, 1400),
          type: 'hourly',
          currencyCode: 'USD',
          currencySign: '$',
          exchangeRate: 1,
          budgetMin: 35,
          budgetMax: 85,
          budgetUsdMin: 35,
          budgetUsdMax: 85,
          budgetLabel: 'Direct Startup Rate (Negotiable)',
          bidCount: null,
          bidAvg: 0,
          bidAvgUsd: 0,
          submittedAt: new Date(createdMs).toISOString(),
          ageMinutes,
          ageLabel: formatAgeLabel(ageMinutes),
          skills: skills.length ? skills : ['Remote', 'Full-Stack', 'Contract'],
          url: `https://news.ycombinator.com/item?id=${h.objectID}`
        };
        const scoring = scoreFreelanceOpportunity(baseProject, profile);
        leads.push({ ...baseProject, ...scoring, suggestedBidLabel: scoring.suggestedBid.label });
      }
    }
    return leads.slice(0, 10);
  } catch {
    return [];
  }
}

/**
 * Fetch Morocco-eligible Remote Contract / Freelance Tech roles from Remotive + Himalayas + WorkingNomads
 */
async function fetchRemoteContractLeads({ query = '', profile = {}, httpClient = axios } = {}) {
  const [rem, him, wn] = await Promise.allSettled([
    httpClient.get('https://remotive.com/api/remote-jobs?limit=60', { timeout: 8000 }),
    httpClient.get('https://himalayas.app/jobs/api?limit=50', { timeout: 8000 }),
    httpClient.get('https://www.workingnomads.com/api/exposed_jobs/', { timeout: 8000 })
  ]);

  const qLower = String(query || '').trim().toLowerCase();
  const qTokens = qLower ? qLower.split(/[\s,]+/).filter(t => t.length >= 2) : [];
  const raw = [];

  if (rem.status === 'fulfilled') {
    for (const j of rem.value?.data?.jobs || []) {
      if (!/contract|freelance|part/i.test(j.job_type || '')) continue;
      raw.push({
        id: `remc_${j.id}`,
        title: j.title,
        company: j.company_name,
        location: j.candidate_required_location || 'Worldwide',
        description: decodeHtmlEntities(j.description || ''),
        url: j.url,
        postedAt: j.publication_date,
        budgetLabel: j.salary || 'Remote Contract',
        tags: j.tags || []
      });
    }
  }
  if (him.status === 'fulfilled') {
    for (const j of him.value?.data?.jobs || []) {
      if (!/contract|freelance|part/i.test(j.employmentType || '')) continue;
      raw.push({
        id: `himc_${shortStableHash(j.guid || j.applicationLink || j.title)}`,
        title: j.title,
        company: j.companyName,
        location: Array.isArray(j.locationRestrictions) && j.locationRestrictions.length ? j.locationRestrictions.join(', ') : 'Worldwide',
        description: decodeHtmlEntities(j.description || j.excerpt || ''),
        url: j.applicationLink || j.guid,
        postedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : new Date().toISOString(),
        budgetLabel: j.minSalary ? `$${j.minSalary}-${j.maxSalary || j.minSalary}` : 'Remote Contract',
        tags: j.categories || []
      });
    }
  }
  if (wn.status === 'fulfilled' && Array.isArray(wn.value?.data)) {
    for (const j of wn.value.data) {
      if (!/contract|freelance|part/i.test(`${j.title || ''} ${j.description || ''}`)) continue;
      raw.push({
        id: `wnc_${shortStableHash(`${j.url || ''}|${j.title || ''}|${j.company_name || ''}`)}`,
        title: j.title,
        company: j.company_name,
        location: j.location || 'Worldwide',
        description: decodeHtmlEntities(j.description || ''),
        url: j.url,
        postedAt: j.pub_date,
        budgetLabel: 'Remote Contract',
        tags: String(j.tags || '').split(',').map(s => s.trim()).filter(Boolean)
      });
    }
  }

  const nowMs = Date.now();
  const leads = [];
  for (const item of raw) {
    const loc = String(item.location || '');
    const fullText = `${item.title} ${item.company} ${loc} ${item.description}`;
    if (US_ONLY_RE.test(loc) || US_ONLY_RE.test(fullText.slice(0, 600))) continue;
    if (loc && !MOROCCO_OK_RE.test(loc) && /\b(united states|usa|us|uk|united kingdom|canada|philippines|australia|germany|latam|brazil)\b/i.test(loc)) {
      continue;
    }
    if (qTokens.length && !qTokens.some(tok => fullText.toLowerCase().includes(tok))) continue;

    const skills = [...new Set([...(item.tags || []), ...(extractTaxonomySkills(fullText).allDetected || [])])].slice(0, 8);
    const pubMs = item.postedAt ? Date.parse(item.postedAt) : nowMs;
    const ageMinutes = Number.isFinite(pubMs) ? Math.max(0, Math.round((nowMs - pubMs) / 60000)) : 360;

    const baseProject = {
      id: item.id,
      externalProjectId: null,
      platform: 'remote_contract',
      platformLabel: 'Remote Contract (MA OK)',
      title: `${item.title}${item.company ? ` — ${item.company}` : ''}`,
      description: item.description.slice(0, 1400),
      type: 'hourly',
      currencyCode: 'USD',
      currencySign: '$',
      exchangeRate: 1,
      budgetMin: 25,
      budgetMax: 60,
      budgetUsdMin: 25,
      budgetUsdMax: 60,
      budgetLabel: item.budgetLabel,
      bidCount: null,
      bidAvg: 0,
      bidAvgUsd: 0,
      submittedAt: Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : new Date().toISOString(),
      ageMinutes,
      ageLabel: formatAgeLabel(ageMinutes),
      skills: skills.length ? skills : ['Remote', 'Contract'],
      url: item.url
    };
    const scoring = scoreFreelanceOpportunity(baseProject, profile);
    leads.push({ ...baseProject, ...scoring, suggestedBidLabel: scoring.suggestedBid.label });
  }
  return leads.slice(0, 12);
}

/**
 * Build dynamic "Zero-Waste High-Win-Chance" Direct Sniper Search Launchers for login-walled
 * platforms (Upwork, Fiverr Briefs, Malt, ComeUp) pre-filtered by candidate's real stack & account stage.
 */
function buildSmartPlatformLaunchers({ profile = {}, connectedAccounts = [] } = {}) {
  const facts = extractCandidateProfileFacts(profile);
  const accMap = new Map(connectedAccounts.map(a => [a.platform, a]));
  const topTech = facts.skills
    .filter(s => /^(next\.js|nestjs|react|node\.js|typescript|docker|postgresql|keycloak|python|api|tailwind|mongodb)/i.test(s))
    .slice(0, 4);
  const queryStack = topTech.length ? topTech.join(' OR ') : 'Next.js OR React OR Node.js OR Docker';

  const upworkAcc = accMap.get('upwork');
  const upworkStage = upworkAcc?.meta?.accountStage || 'new';
  const upworkParams = new URLSearchParams({
    q: queryStack,
    sort: 'recency',
    payment_verified: '1',
    proposals: upworkStage === 'established' ? '0-4,5-9,10-14' : '0-4,5-9'
  });
  if (upworkStage === 'new') {
    upworkParams.set('t', '1'); // Fixed-price quick wins for first 3-5 reviews
    upworkParams.set('amount', '50-99,100-499,500-999');
  }

  const maltAcc = accMap.get('malt');
  const fiverrAcc = accMap.get('fiverr');
  const comeupAcc = accMap.get('comeup');
  const codeurAcc = accMap.get('codeur');
  const flAcc = accMap.get('freelancer');

  return [
    {
      platform: 'upwork',
      name: 'Upwork High-Win Sniper',
      linked: Boolean(upworkAcc),
      stage: upworkStage,
      url: `https://www.upwork.com/nx/search/jobs/?${upworkParams.toString()}`,
      filterSummary: upworkStage === 'new'
        ? `Payment Verified · 0-9 Proposals · Fixed $50-$999 · Newest · (${topTech.slice(0, 3).join(', ')})`
        : `Payment Verified · <15 Proposals · Newest · (${topTech.slice(0, 3).join(', ')})`,
      badge: 'Pre-Filtered Low Competition'
    },
    {
      platform: 'fiverr',
      name: 'Fiverr Buyer Briefs Inbox',
      linked: Boolean(fiverrAcc),
      stage: fiverrAcc?.meta?.accountStage || 'new',
      url: 'https://www.fiverr.com/seller_dashboard',
      filterSummary: 'Check Briefs & Inbox (under 5 min reply keeps Success Score high)',
      badge: 'Briefs & Inbound'
    },
    {
      platform: 'malt',
      name: 'Malt.fr EU Missions (FR)',
      linked: Boolean(maltAcc),
      stage: maltAcc?.meta?.accountStage || 'new',
      url: 'https://www.malt.fr/dashboard',
      filterSummary: 'Toggle "Disponible" weekly — EU clients paying 260€-380€/day',
      badge: 'EU Francophone High Rate'
    },
    {
      platform: 'codeur',
      name: 'Codeur.com Live FR Projects',
      linked: Boolean(codeurAcc),
      stage: codeurAcc?.meta?.accountStage || 'new',
      url: 'https://www.codeur.com/projects?c=developpement',
      filterSummary: 'Live feed ALREADY streaming below inside JobRadar!',
      badge: 'Live In Radar Below'
    },
    {
      platform: 'freelancer',
      name: 'Freelancer.com Official API',
      linked: Boolean(flAcc),
      stage: flAcc?.meta?.accountStage || 'new',
      url: 'https://www.freelancer.com/search/projects',
      filterSummary: flAcc?.hasToken ? 'Official OAuth API live — 1-click bid directly below!' : 'Live feed streaming below — add OAuth token for 1-click bidding',
      badge: flAcc?.hasToken ? 'OAuth API Live' : 'Live In Radar Below'
    },
    {
      platform: 'comeup',
      name: 'ComeUp (FR Micro-Services)',
      linked: Boolean(comeupAcc),
      stage: comeupAcc?.meta?.accountStage || 'new',
      url: 'https://comeup.com/fr/dashboard',
      filterSummary: 'French Fiverr alternative — ideal for Next.js/Docker micro-services',
      badge: 'FR Micro-Services'
    }
  ];
}

/**
 * Unified Multi-Platform High-Win-Chance Opportunity Hunter!
 * Aggregates Freelancer.com + Codeur.com (FR) + Remote Contracts + HN Startup Direct + Ingested Leads,
 * computes realistic Account-Aware Win Probability (%) for EVERY opportunity, and ranks highest odds first!
 */
async function fetchMultiPlatformOpportunities({
  query = '',
  platform = 'all',
  onlyHighChance = false,
  onlyLinked = false,
  maxBids = null,
  maxAgeMin = null,
  minBudgetUsd = null,
  limit = 40,
  environment = 'production',
  profile = {},
  connectedAccounts = [],
  ingestedLeads = [],
  forceRefresh = false,
  httpClient = axios
} = {}) {
  const cacheKey = `${platform}:${String(query || '').toLowerCase()}:${environment}`;
  let combinedRaw = null;

  if (!forceRefresh && MULTI_CACHE.has(cacheKey)) {
    const cached = MULTI_CACHE.get(cacheKey);
    if (Date.now() - cached.ts < MULTI_CACHE_TTL_MS) {
      combinedRaw = cached.items;
    }
  }

  if (!combinedRaw) {
    const tasks = [];
    if (platform === 'all' || platform === 'freelancer') {
      tasks.push(
        fetchFreelancerProjects({ query, limit: 22, environment, profile, forceRefresh, httpClient })
          .then(r => r.projects || [])
          .catch(() => [])
      );
    }
    if (platform === 'all' || platform === 'codeur') {
      tasks.push(fetchCodeurProjects({ query, profile, httpClient }).catch(() => []));
    }
    if (platform === 'all' || platform === 'github_bounty') {
      tasks.push(fetchGitHubPaidBounties({ query, profile, httpClient }).catch(() => []));
    }
    if (platform === 'all' || platform === 'remote_contract') {
      tasks.push(fetchRemoteContractLeads({ query, profile, httpClient }).catch(() => []));
    }
    if (platform === 'all' || platform === 'hn_freelance') {
      tasks.push(fetchHnFreelanceLeads({ query, profile, httpClient }).catch(() => []));
    }

    const settled = await Promise.all(tasks);
    combinedRaw = settled.flat();
    MULTI_CACHE.set(cacheKey, { ts: Date.now(), items: combinedRaw });
  }

  // Merge user-ingested leads (e.g. forwarded Upwork / Malt / Fiverr alerts via webhook)
  const nowMs = Date.now();
  const formattedIngested = (ingestedLeads || []).map((row) => {
    let skills = [];
    try { skills = row.skills_json ? JSON.parse(row.skills_json) : []; } catch {}
    const postedMs = row.posted_at ? Date.parse(row.posted_at) : Date.parse(row.created_at || '') || nowMs;
    const ageMinutes = Math.max(0, Math.round((nowMs - postedMs) / 60000));
    const base = {
      id: row.id,
      externalProjectId: null,
      platform: row.platform,
      platformLabel: `${String(row.platform).toUpperCase()} (Synced Lead)`,
      title: row.title,
      description: row.description || '',
      type: 'fixed',
      currencyCode: 'USD',
      currencySign: '$',
      exchangeRate: 1,
      budgetMin: Number(row.budget_usd_min) || 0,
      budgetMax: Number(row.budget_usd_max) || 0,
      budgetUsdMin: Number(row.budget_usd_min) || 0,
      budgetUsdMax: Number(row.budget_usd_max) || 0,
      budgetLabel: row.budget_label || 'See Brief',
      bidCount: row.bid_count ?? null,
      bidAvg: 0,
      bidAvgUsd: 0,
      paymentVerified: row.payment_verified === 1 ? true : row.payment_verified === 0 ? false : undefined,
      submittedAt: new Date(postedMs).toISOString(),
      ageMinutes,
      ageLabel: formatAgeLabel(ageMinutes),
      skills,
      url: row.url || ''
    };
    const scoring = scoreFreelanceOpportunity(base, profile);
    return { ...base, ...scoring, suggestedBidLabel: scoring.suggestedBid.label };
  }).filter(item => platform === 'all' || item.platform === platform);

  const mergedList = [...formattedIngested, ...combinedRaw];
  const seenIds = new Set();
  const allEnriched = [];
  for (let idx = 0; idx < mergedList.length; idx++) {
    const item = mergedList[idx];
    let uniqueId = String(item.id || `${item.platform || 'fl'}_${idx}`);
    if (seenIds.has(uniqueId)) {
      uniqueId = `${uniqueId}_${idx}`;
    }
    seenIds.add(uniqueId);
    const win = computeAccountWinChance(item, { profile, connectedAccounts });
    allEnriched.push({ ...item, id: uniqueId, ...win });
  }

  const linkedSet = new Set(connectedAccounts.map(a => a.platform));
  const filtered = allEnriched.filter((item) => {
    if (onlyHighChance && item.winChancePct < 66) return false;
    if (onlyLinked && linkedSet.size > 0 && !linkedSet.has(item.platform)) return false;
    if (maxBids !== null && maxBids !== undefined && item.bidCount !== null && item.bidCount > Number(maxBids)) return false;
    if (maxAgeMin !== null && maxAgeMin !== undefined && item.ageMinutes > Number(maxAgeMin)) return false;
    if (minBudgetUsd !== null && minBudgetUsd !== undefined && item.budgetUsdMax > 0 && item.budgetUsdMax < Number(minBudgetUsd)) return false;
    return true;
  });

  filtered.sort((a, b) => {
    if (b.winChancePct !== a.winChancePct) return b.winChancePct - a.winChancePct;
    if (b.dealScore !== a.dealScore) return b.dealScore - a.dealScore;
    return (a.ageMinutes ?? 9999) - (b.ageMinutes ?? 9999);
  });

  const byPlatform = {};
  for (const item of allEnriched) {
    byPlatform[item.platform] = (byPlatform[item.platform] || 0) + 1;
  }

  return {
    totalFetched: allEnriched.length,
    totalMatched: filtered.length,
    highChanceCount: allEnriched.filter(i => i.winTier === 'HIGH').length,
    byPlatform,
    launchers: buildSmartPlatformLaunchers({ profile, connectedAccounts }),
    projects: filtered.slice(0, Math.min(60, Math.max(10, Number(limit) || 40)))
  };
}

module.exports = {
  computeAccountWinChance,
  fetchCodeurProjects,
  fetchGitHubPaidBounties,
  fetchHnFreelanceLeads,
  fetchRemoteContractLeads,
  buildSmartPlatformLaunchers,
  fetchMultiPlatformOpportunities
};
