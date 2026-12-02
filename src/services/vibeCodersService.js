const axios = require('axios');
const crypto = require('crypto');
const { calculateMatchScore } = require('./matchingEngine');

const CACHE = {
  ts: 0,
  items: []
};
const CACHE_TTL_MS = 5 * 60 * 1000;

const VIBE_TOOL_PATTERNS = [
  { name: 'Vibe Coding', re: /\bvibe\s*cod(?:er|ing|e)\b/i, track: 'ai-coding', weight: 6 },
  { name: 'Cursor', re: /\bcursor(?:\s+ai|\s+ide)?\b/i, track: 'ai-coding', weight: 5 },
  { name: 'Claude Code', re: /\bclaude\s*code\b/i, track: 'ai-coding', weight: 6 },
  { name: 'Windsurf', re: /\bwindsurf(?:\s+ide)?\b/i, track: 'ai-coding', weight: 5 },
  { name: 'Lovable', re: /\blovable(?:\.dev)?\b/i, track: 'ai-coding', weight: 6 },
  { name: 'Bolt.new', re: /\bbolt\.new\b/i, track: 'ai-coding', weight: 6 },
  { name: 'v0.dev', re: /\bv0(?:\.dev)?\b/i, track: 'ai-coding', weight: 5 },
  { name: 'Replit', re: /\breplit(?:\s+agent)?\b/i, track: 'ai-coding', weight: 4 },
  { name: 'GitHub Copilot', re: /\b(?:github\s+)?copilot\b/i, track: 'ai-coding', weight: 3 },
  { name: 'Devin', re: /\bdevin\s+ai\b/i, track: 'ai-coding', weight: 5 },
  { name: 'AI-Native', re: /\bai[\s-]native|ai[\s-]first\s+(?:engineer|developer|builder)|ai[\s-]assisted\s+(?:coding|development)\b/i, track: 'ai-coding', weight: 5 },
  { name: 'Rapid Prototyping', re: /\brapid\s+prototyp(?:e|ing)|0[\s-]*to[\s-]*1\s+(?:mvp|product|builder)|founding\s+(?:product\s+)?engineer\b/i, track: 'ai-coding', weight: 3 },
  { name: 'Supabase', re: /\bsupabase\b/i, track: 'ai-coding', weight: 3 },
  { name: 'Vercel AI SDK', re: /\bvercel(?:\s+ai\s+sdk)?\b/i, track: 'ai-coding', weight: 2 },

  { name: 'AI Agents', re: /\b(?:ai\s+agents?|agentic(?:\s+ai|\s+workflow)?|multi[\s-]agent|autonomous\s+agent)\b/i, track: 'ai-agents', weight: 5 },
  { name: 'Prompt Engineering', re: /\bprompt\s+engineer(?:ing)?\b/i, track: 'ai-agents', weight: 5 },
  { name: 'LangChain', re: /\blangchain|langgraph\b/i, track: 'ai-agents', weight: 4 },
  { name: 'CrewAI', re: /\bcrewai|autogen\b/i, track: 'ai-agents', weight: 5 },
  { name: 'RAG / LLM', re: /\b(?:rag\s+pipeline|llm\s+app|openai\s+api|anthropic|claude\s+api|gemini\s+api|ai\s+chatbot)\b/i, track: 'ai-agents', weight: 4 },
  { name: 'Voice AI', re: /\b(?:vapi|retell\s*ai|voiceflow|elevenlabs|voice\s+ai\s+agent)\b/i, track: 'ai-agents', weight: 5 },
  { name: 'MCP', re: /\bmodel\s+context\s+protocol|\bmcp\s+server\b/i, track: 'ai-agents', weight: 5 },

  { name: 'n8n', re: /\bn8n\b/i, track: 'automation', weight: 6 },
  { name: 'Make.com', re: /\bmake\.com|integromat\b/i, track: 'automation', weight: 5 },
  { name: 'Zapier', re: /\bzapier\b/i, track: 'automation', weight: 4 },
  { name: 'AI Automation', re: /\bai\s+automation|workflow\s+automation|process\s+automation|automation\s+(?:engineer|specialist|builder)\b/i, track: 'automation', weight: 5 },

  { name: 'Webflow', re: /\bwebflow\b/i, track: 'nocode-mvp', weight: 4 },
  { name: 'Framer', re: /\bframer\b/i, track: 'nocode-mvp', weight: 4 },
  { name: 'Bubble', re: /\bbubble\.io|\bbubble\s+(?:dev|developer|app|mvp)\b/i, track: 'nocode-mvp', weight: 5 },
  { name: 'FlutterFlow', re: /\bflutterflow\b/i, track: 'nocode-mvp', weight: 5 },
  { name: 'No-Code / Low-Code', re: /\bno[\s-]?code|low[\s-]?code|retool|airtable|softr|glide\b/i, track: 'nocode-mvp', weight: 5 }
];

// Exclude non-builder jobs that mention AI only tangentially (e.g. Canva flyers, content reviewers, medical, legal)
const EXCLUDE_NON_BUILDER_RE = /\b(canva\s+content|social\s+media\s+manager|gestione\s+social|content\s+reviewer|téléprospect|telemarketer|cold\s+caller|nurse|physician|therapist|accountant|attorney|lawyer|paralegal|real\s+estate\s+agent|data\s+entry\s+clerk|voice\s+actor|translator)\b/i;
const BUILDER_INTENT_RE = /\b(engineer|developer|développeur|builder|architect|prototyp|mvp|saas|app|application|web|full[\s-]?stack|frontend|backend|automation|automatisation|agent|workflow|bot|chatbot|script|api|integration|no[\s-]?code|low[\s-]?code|webflow|framer|bubble|n8n|zapier|make\.com|cursor|lovable|supabase|prompt|ai\s+product)\b/i;

const US_ONLY_RE = /\b(us\s*only|usa\s*only|united\s*states\s*only|u\.s\.\s*only|north\s*america\s*only|canada\s*only|uk\s*only|eu\s*only|europe\s*only|must\s*reside\s*in\s*the\s*us|us\s*citizens?\s*only|philippines\s*only)\b/i;
const WORLDWIDE_MA_RE = /\b(worldwide|anywhere|global|international|emea|africa|morocco|maroc|remote|all\s+countries|utc|gmt|cet)\b/i;

function stableId(seed) {
  return `vibe_${crypto.createHash('sha1').update(String(seed || '')).digest('hex').slice(0, 14)}`;
}

function stripHtml(text = '') {
  return String(text || '')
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

function safeIsoDate(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
}

function formatRelativeAge(isoStr) {
  const ms = isoStr ? Date.parse(isoStr) : NaN;
  if (!Number.isFinite(ms)) return { label: 'Recent', isFresh: true, ageDays: 1 };
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  const ageDays = diffMin / (60 * 24);
  if (diffMin < 60) return { label: `${Math.max(1, diffMin)}m ago`, isFresh: true, ageDays };
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return { label: `${hrs}h ago`, isFresh: true, ageDays };
  const days = Math.floor(hrs / 24);
  return { label: `${days}d ago`, isFresh: days <= 7, ageDays };
}

/**
 * Classifies whether a job or freelance gig is a genuine Vibe Coder / AI-Native Builder opportunity.
 */
function classifyVibeCoderOpportunity(raw) {
  const title = String(raw.title || '').trim();
  const desc = String(raw.description || '').trim();
  const tagsStr = Array.isArray(raw.tags) ? raw.tags.join(' ') : '';
  const combined = `${title} ${tagsStr} ${desc}`;

  if (!title || EXCLUDE_NON_BUILDER_RE.test(title)) return null;
  if (!BUILDER_INTENT_RE.test(combined)) return null;

  const detectedTools = [];
  const trackScores = { 'ai-coding': 0, 'ai-agents': 0, automation: 0, 'nocode-mvp': 0 };
  let totalSignal = 0;

  for (const rule of VIBE_TOOL_PATTERNS) {
    const titleHit = rule.re.test(title) || rule.re.test(tagsStr);
    const bodyHit = titleHit || rule.re.test(desc);
    if (bodyHit) {
      detectedTools.push(rule.name);
      const pts = rule.weight + (titleHit ? 3 : 0);
      trackScores[rule.track] += pts;
      totalSignal += pts;
    }
  }

  // Require at least 1 strong Vibe / AI-Native / Automation / No-Code signal
  if (detectedTools.length === 0 || totalSignal < 4) return null;

  // Pick winning track
  const sortedTracks = Object.entries(trackScores).sort((a, b) => b[1] - a[1]);
  const vibeTrack = sortedTracks[0][0];

  const badgeMap = {
    'ai-coding': '⚡ Vibe-Native Builder',
    'ai-agents': '🤖 AI Agents & Prompt Apps',
    automation: '🔁 AI Automation (n8n/Make)',
    'nocode-mvp': '🚀 No-Code / Fast MVP'
  };

  // Determine Morocco / Worldwide remote eligibility
  const loc = String(raw.location || 'Worldwide').trim();
  const GEO_RESTRICTED_RE = /\b(united states|usa|us|canada|united kingdom|uk|uk&i|germany|australia|brazil|latam|india|philippines|benelux|nordics|scandinavia|dach|netherlands|sweden|norway|denmark|belgium|switzerland|austria|ireland|spain|italy|poland|singapore|japan)\b/i;
  const isUsOrGeoBlocked = US_ONLY_RE.test(loc) || US_ONLY_RE.test(title) || US_ONLY_RE.test(desc.slice(0, 500));
  const titleGeoBlocked = /\b(uk&i|benelux|nordics|dach|us\s+only|usa\s+only)\b/i.test(title);
  const acceptsMorocco = !isUsOrGeoBlocked && !titleGeoBlocked && (
    raw.workType === 'gig' ||
    WORLDWIDE_MA_RE.test(loc) ||
    !GEO_RESTRICTED_RE.test(loc)
  );

  const moroccoBadge = acceptsMorocco
    ? (/\b(emea|europe|france|fr)\b/i.test(loc) ? 'EMEA / MA OK' : 'Worldwide / MA OK')
    : '';

  const postedAt = safeIsoDate(raw.postedAt);
  const age = formatRelativeAge(postedAt);
  const id = stableId(`${raw.source}|${raw.url || raw.title}|${raw.company || ''}`);

  return {
    id,
    fingerprint: id,
    title,
    company: raw.company || raw.source || 'AI Startup',
    location: loc || 'Worldwide (Remote)',
    contract: raw.workType === 'gig' ? 'Freelance Gig' : (raw.contract || 'Remote'),
    contractType: raw.workType === 'gig' ? 'Freelance' : (raw.contract || 'Remote'),
    experienceLevel: raw.experienceLevel || (raw.workType === 'gig' ? 'Builder / Freelance' : 'AI-Native Builder'),
    domain: 'vibe-coders',
    url: raw.url || '',
    description: desc.slice(0, 4000),
    tags: [...new Set([...detectedTools, ...(raw.tags || []).slice(0, 4)])].slice(0, 8),
    vibeTrack,
    vibeBadge: badgeMap[vibeTrack],
    vibeTools: detectedTools.slice(0, 6),
    vibeScore: Math.min(100, 45 + totalSignal * 4),
    workType: raw.workType === 'gig' ? 'gig' : 'job',
    acceptsMorocco,
    moroccoBadge,
    salary: raw.salary || '',
    source: raw.source || 'Vibe Radar',
    postedAt,
    postedAtLabel: age.label,
    isFresh: age.isFresh,
    dateRaw: raw.postedAt ? String(raw.postedAt) : null,
    dateStatus: 'parsed'
  };
}

async function fetchWwrRaw(httpClient) {
  const res = await httpClient.get('https://weworkremotely.com/remote-jobs.rss', {
    headers: { 'User-Agent': 'JobRadar-VibeRadar/2.0' },
    timeout: 9000
  });
  const blocks = String(res.data || '').match(/<item>[\s\S]*?<\/item>/g) || [];
  return blocks.slice(0, 120).map((b) => {
    const fullTitle = stripHtml((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const parts = fullTitle.split(':');
    const company = parts.length > 1 ? parts[0].trim() : 'Remote Company';
    const title = parts.length > 1 ? parts.slice(1).join(':').trim() : fullTitle;
    const url = stripHtml((b.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDate = stripHtml((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const region = stripHtml((b.match(/<region>([\s\S]*?)<\/region>/i) || [])[1] || 'Worldwide');
    const desc = stripHtml((b.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '');
    return {
      title,
      company,
      location: region || 'Worldwide',
      description: desc,
      url,
      postedAt: safeIsoDate(pubDate),
      source: 'WeWorkRemotely',
      workType: 'job'
    };
  });
}

async function fetchRemoteOkRaw(httpClient) {
  const res = await httpClient.get('https://remoteok.com/api', {
    headers: { 'User-Agent': 'JobRadar-VibeRadar/2.0' },
    timeout: 9000
  });
  const arr = Array.isArray(res.data) ? res.data.slice(1, 120) : [];
  return arr.map((j) => ({
    title: j.position || '',
    company: j.company || 'Remote Startup',
    location: j.location || 'Worldwide',
    description: stripHtml(j.description || ''),
    tags: Array.isArray(j.tags) ? j.tags : [],
    salary: j.salary_min ? `$${Math.round(j.salary_min / 1000)}k-$${Math.round((j.salary_max || j.salary_min) / 1000)}k` : '',
    url: j.url || j.apply_url || '',
    postedAt: j.date || new Date().toISOString(),
    source: 'RemoteOK',
    workType: 'job'
  }));
}

async function fetchJobicyRaw(httpClient) {
  const [aiRes, autoRes] = await Promise.allSettled([
    httpClient.get('https://jobicy.com/api/v2/remote-jobs?count=50&tag=ai', { timeout: 9000 }),
    httpClient.get('https://jobicy.com/api/v2/remote-jobs?count=40&tag=automation', { timeout: 9000 })
  ]);
  const all = [
    ...(aiRes.status === 'fulfilled' ? aiRes.value?.data?.jobs || [] : []),
    ...(autoRes.status === 'fulfilled' ? autoRes.value?.data?.jobs || [] : [])
  ];
  return all.map((j) => ({
    title: stripHtml(j.jobTitle || ''),
    company: stripHtml(j.companyName || 'Remote Tech'),
    location: stripHtml(j.jobGeo || 'Worldwide'),
    description: stripHtml(j.jobDescription || j.jobExcerpt || ''),
    tags: Array.isArray(j.jobIndustry) ? j.jobIndustry : [],
    salary: j.annualSalaryMin ? `$${Math.round(j.annualSalaryMin / 1000)}k-$${Math.round((j.annualSalaryMax || j.annualSalaryMin) / 1000)}k` : '',
    contract: Array.isArray(j.jobType) ? j.jobType[0] : 'Remote',
    url: j.url || '',
    postedAt: j.pubDate || new Date().toISOString(),
    source: 'Jobicy',
    workType: 'job'
  }));
}

async function fetchRemotiveRaw(httpClient) {
  const res = await httpClient.get('https://remotive.com/api/remote-jobs?limit=120', { timeout: 9000 });
  return (res.data?.jobs || []).map((j) => ({
    title: j.title || '',
    company: j.company_name || 'Remote Startup',
    location: j.candidate_required_location || 'Worldwide',
    description: stripHtml(j.description || ''),
    tags: Array.isArray(j.tags) ? j.tags : [],
    salary: j.salary || '',
    contract: j.job_type || 'Remote',
    url: j.url || '',
    postedAt: j.publication_date || new Date().toISOString(),
    source: 'Remotive',
    workType: 'job'
  }));
}

async function fetchWorkingNomadsRaw(httpClient) {
  const res = await httpClient.get('https://www.workingnomads.com/api/exposed_jobs/', { timeout: 9000 });
  const arr = Array.isArray(res.data) ? res.data.slice(0, 120) : [];
  return arr.map((j) => ({
    title: j.title || '',
    company: j.company_name || 'Remote Team',
    location: j.location || 'Worldwide',
    description: stripHtml(j.description || ''),
    tags: String(j.tags || '').split(',').map(s => s.trim()).filter(Boolean),
    url: j.url || '',
    postedAt: j.pub_date || new Date().toISOString(),
    source: 'WorkingNomads',
    workType: 'job'
  }));
}

async function fetchFreelancerVibeGigsRaw(httpClient) {
  const queries = [
    'n8n zapier make ai automation agent',
    'lovable cursor bubble webflow framer supabase mvp'
  ];
  const settled = await Promise.allSettled(
    queries.map((q) =>
      httpClient.get('https://www.freelancer.com/api/projects/0.1/projects/active/', {
        params: { query: q, limit: 20, job_details: true, full_description: true, sort_field: 'submitdate' },
        headers: { 'User-Agent': 'JobRadar-VibeRadar/2.0' },
        timeout: 9000
      })
    )
  );

  const items = [];
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const p of r.value?.data?.result?.projects || []) {
      const sign = p.currency?.sign || '$';
      const code = p.currency?.code || 'USD';
      const min = Number(p.budget?.minimum) || 0;
      const max = Number(p.budget?.maximum) || min;
      const salary = p.type === 'hourly' ? `${sign}${min}-${sign}${max}/hr (${code})` : `${sign}${min}-${sign}${max} ${code}`;
      items.push({
        title: String(p.title || '').trim(),
        company: `Freelancer.com Client (${p.bid_stats?.bid_count ?? 0} bids)`,
        location: 'Worldwide (Freelance)',
        description: stripHtml(p.description || p.preview_description || ''),
        tags: (p.jobs || []).map(j => j.name).filter(Boolean),
        salary,
        url: p.seo_url ? `https://www.freelancer.com/projects/${p.seo_url}` : `https://www.freelancer.com/projects/${p.id}`,
        postedAt: p.time_submitted ? new Date(p.time_submitted * 1000).toISOString() : new Date().toISOString(),
        source: 'Freelancer.com',
        workType: 'gig'
      });
    }
  }
  return items;
}

async function fetchCodeurVibeGigsRaw(httpClient) {
  const res = await httpClient.get('https://www.codeur.com/projects/c/developpement.rss', {
    headers: { 'User-Agent': 'JobRadar-VibeRadar/2.0' },
    timeout: 8000
  });
  const blocks = String(res.data || '').match(/<item>[\s\S]*?<\/item>/g) || [];
  return blocks.map((b) => {
    const title = stripHtml((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const url = stripHtml((b.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDate = stripHtml((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const desc = stripHtml((b.match(/<description[^>]*>([\s\S]*?)<\/description>/i) || [])[1] || '');
    const budgetM = desc.match(/Budget\s*:\s*([^-]+)/i);
    return {
      title,
      company: 'Codeur.com Client (FR)',
      location: 'EMEA / Francophone (Remote)',
      description: desc.replace(/Voir ce projet sur Codeur/gi, '').trim(),
      salary: budgetM ? budgetM[1].trim() : 'Devis EUR',
      url,
      postedAt: safeIsoDate(pubDate),
      source: 'Codeur.com (FR)',
      workType: 'gig'
    };
  });
}

/**
 * Fetch, classify, deduplicate, and score live Vibe Coder / AI-Native Builder Jobs & Freelance Gigs.
 */
async function fetchVibeCoderJobs({
  track = 'all',
  workType = 'all',
  moroccoOnly = false,
  q = '',
  tool = '',
  freshOnly = false,
  limit = 80,
  forceRefresh = false,
  profile = null,
  httpClient = axios
} = {}) {
  let baseItems = CACHE.items;
  let fromCache = true;

  if (forceRefresh || !baseItems.length || Date.now() - CACHE.ts > CACHE_TTL_MS) {
    fromCache = false;
    const settled = await Promise.allSettled([
      fetchWwrRaw(httpClient),
      fetchRemoteOkRaw(httpClient),
      fetchJobicyRaw(httpClient),
      fetchRemotiveRaw(httpClient),
      fetchWorkingNomadsRaw(httpClient),
      fetchFreelancerVibeGigsRaw(httpClient),
      fetchCodeurVibeGigsRaw(httpClient)
    ]);

    const seen = new Set();
    const collected = [];
    for (const r of settled) {
      if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
      for (const raw of r.value) {
        const classified = classifyVibeCoderOpportunity(raw);
        if (!classified) continue;
        const dedupKey = `${classified.title.toLowerCase().slice(0, 50)}|${classified.company.toLowerCase().slice(0, 25)}`;
        if (seen.has(classified.id) || seen.has(dedupKey)) continue;
        seen.add(classified.id);
        seen.add(dedupKey);
        collected.push(classified);
      }
    }

    baseItems = collected;
    if (baseItems.length > 0) {
      CACHE.items = baseItems;
      CACHE.ts = Date.now();
    }
  }

  // Score against user profile if provided
  const scored = baseItems.map((item) => {
    if (!profile) return { ...item, matchScore: item.vibeScore };
    const m = calculateMatchScore(item, profile);
    return {
      ...item,
      matchScore: Math.round((m.matchScore * 0.65) + (item.vibeScore * 0.35)),
      matchedSkills: m.matchedSkills,
      missingSkills: m.missingSkills
    };
  });

  // Compute global stats before track/search filtering
  const toolCounts = new Map();
  for (const it of scored) {
    for (const t of it.vibeTools || []) {
      toolCounts.set(t, (toolCounts.get(t) || 0) + 1);
    }
  }
  const topTools = Array.from(toolCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([name, count]) => ({ name, count }));

  const stats = {
    total: scored.length,
    jobsCount: scored.filter(i => i.workType === 'job').length,
    gigsCount: scored.filter(i => i.workType === 'gig').length,
    moroccoOkCount: scored.filter(i => i.acceptsMorocco).length,
    byTrack: {
      aiCoding: scored.filter(i => i.vibeTrack === 'ai-coding').length,
      aiAgents: scored.filter(i => i.vibeTrack === 'ai-agents').length,
      automation: scored.filter(i => i.vibeTrack === 'automation').length,
      nocodeMvp: scored.filter(i => i.vibeTrack === 'nocode-mvp').length
    },
    topTools
  };

  const qLower = String(q || '').trim().toLowerCase();
  const toolLower = String(tool || '').trim().toLowerCase();

  const filtered = scored.filter((item) => {
    if (track && track !== 'all' && item.vibeTrack !== track) return false;
    if (workType && workType !== 'all' && item.workType !== workType) return false;
    if (moroccoOnly && !item.acceptsMorocco) return false;
    if (freshOnly && !item.isFresh) return false;
    if (toolLower && !(item.vibeTools || []).some(t => t.toLowerCase() === toolLower)) return false;
    if (qLower) {
      const hay = `${item.title} ${item.company} ${item.description} ${(item.vibeTools || []).join(' ')} ${(item.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.isFresh !== b.isFresh) return a.isFresh ? -1 : 1;
    if ((b.vibeScore || 0) !== (a.vibeScore || 0)) return (b.vibeScore || 0) - (a.vibeScore || 0);
    return (b.matchScore || 0) - (a.matchScore || 0);
  });

  return {
    jobs: filtered.slice(0, Math.min(120, Math.max(10, Number(limit) || 80))),
    stats,
    fromCache
  };
}

function clearVibeCache() {
  CACHE.ts = 0;
  CACHE.items = [];
}

module.exports = {
  classifyVibeCoderOpportunity,
  fetchVibeCoderJobs,
  clearVibeCache
};
