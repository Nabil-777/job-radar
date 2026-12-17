/**
 * Apply Agent: picks the best-matching recent jobs for a user and prepares a
 * ready-to-review application for each (tailored CV, cover letter, email draft).
 * Nothing is ever sent from here: the user reviews every item in the Apply Queue.
 */
const { db } = require('../db/database');
const { calculateMatchScore } = require('./matchingEngine');
const { isTechRole } = require('./scrapers/baseScraper');
const { generateTailoredResume, detectLanguage } = require('./cvGeneratorService');
const { generateAIPitch } = require('./aiService');
const { hasAnyLlmProvider, runWithLlmContext } = require('./llmClient');
const { getUserApiKeysRaw } = require('./userApiKeysService');
const { logger } = require('../utils/logger');

const DEFAULT_SETTINGS = { enabled: false, minScore: 70, dailyLimit: 5 };
const MAX_DAILY_LIMIT = 10;
const JOB_WINDOW_DAYS = 14;
const NON_JOB_SOURCES = /freelancer|upwork|malt|fiverr|guru|peopleperhour/i;
const SENIOR_TITLE = /\b(senior|sr\.?|lead|principal|staff|head of|director|directeur|manager|architect|architecte|expert|confirm[ée]e?)\b/i;
const CONFIDENTIAL_COMPANY = /confidenti|anonyme|non communiqu/i;

/** Junior / student profiles should not get Senior, Lead or Manager roles queued. */
function isSeniorProfile(profile) {
  return SENIOR_TITLE.test(`${profile.title || ''} ${profile.experience_summary || ''}`.slice(0, 300));
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
const IGNORED_EMAIL = /^(no-?reply|do-?not-?reply|privacy|dpo|gdpr|rgpd|abuse|unsubscribe|support|webmaster|postmaster)@|@(example|sentry|domain|email)\.|\.(png|jpe?g|gif|svg|webp)$/i;
const RECRUITING_EMAIL = /\b(rh|hr|recrut|recruit|career|carriere|jobs?|talent|emploi|cv|candidature|hiring)/i;

/** Find the address the job post asks candidates to write to, if any. */
function extractRecipientEmail(texts = [], { exclude = [] } = {}) {
  const skip = new Set(exclude.filter(Boolean).map(e => e.toLowerCase()));
  const found = [];
  for (const text of texts) {
    for (const m of String(text || '').match(EMAIL_RE) || []) {
      const email = m.replace(/[.]+$/, '').toLowerCase();
      if (!IGNORED_EMAIL.test(email) && !skip.has(email) && !found.includes(email)) found.push(email);
    }
  }
  return found.find(e => RECRUITING_EMAIL.test(e.split('@')[0])) || found[0] || null;
}

function splitColdEmail(coldEmail = '') {
  const text = String(coldEmail || '').trim();
  const m = text.match(/^(?:Objet|Subject)\s*:\s*(.+)$/im);
  return {
    subject: m ? m[1].trim() : '',
    body: text.replace(/^(?:Objet|Subject)\s*:\s*.+\r?\n*/im, '').trim()
  };
}

function getSettings(userId) {
  const row = db.prepare('SELECT * FROM apply_agent_settings WHERE user_id = ?').get(userId);
  if (!row) return { ...DEFAULT_SETTINGS, lastRunAt: null };
  return { enabled: Boolean(row.enabled), minScore: row.min_score, dailyLimit: row.daily_limit, lastRunAt: row.last_run_at };
}

function saveSettings(userId, { enabled, minScore, dailyLimit }) {
  const cur = getSettings(userId);
  const next = {
    enabled: enabled === undefined ? cur.enabled : Boolean(enabled),
    minScore: Math.min(100, Math.max(0, Math.round(minScore ?? cur.minScore))),
    dailyLimit: Math.min(MAX_DAILY_LIMIT, Math.max(1, Math.round(dailyLimit ?? cur.dailyLimit)))
  };
  db.prepare(`
    INSERT INTO apply_agent_settings (user_id, enabled, min_score, daily_limit, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, min_score = excluded.min_score,
      daily_limit = excluded.daily_limit, updated_at = excluded.updated_at
  `).run(userId, next.enabled ? 1 : 0, next.minScore, next.dailyLimit, new Date().toISOString());
  return { ...next, lastRunAt: cur.lastRunAt };
}

function getUserProfile(userId) {
  const row = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ? ORDER BY updated_at DESC').get(userId, userId);
  const hasCv = row && ((row.structured_cv_json || '').length > 200 || (row.raw_cv_text || '').length > 200);
  return hasCv ? row : null;
}

/** Recent jobs the user has not queued, dismissed or tracked yet, best match first. */
function pickCandidateJobs(userId, profile, { minScore, limit }) {
  const since = new Date(Date.now() - JOB_WINDOW_DAYS * 86400000).toISOString();
  const jobs = db.prepare(`
    SELECT j.*, ji.full_description
    FROM jobs j
    LEFT JOIN job_intelligence ji ON ji.job_id = j.id
    WHERE COALESCE(j.fetched_at, j.created_at) >= ?
      AND j.id NOT IN (SELECT job_id FROM apply_queue WHERE user_id = ?)
      AND j.id NOT IN (SELECT job_id FROM applications WHERE user_id = ? AND job_id IS NOT NULL)
      AND j.url NOT IN (SELECT url FROM applications WHERE user_id = ? AND url IS NOT NULL)
  `).all(since, userId, userId, userId);

  const seniorOk = isSeniorProfile(profile);
  return jobs
    .filter(j => !NON_JOB_SOURCES.test(j.source || ''))
    .filter(j => seniorOk || (!SENIOR_TITLE.test(j.title || '') && j.experience_level !== 'Senior'))
    .map(j => {
      let tags = [];
      try { tags = JSON.parse(j.tags_json || '[]'); } catch (e) { /* ignore */ }
      const job = {
        id: j.id, title: j.title, company: j.company, location: j.location, url: j.url, source: j.source,
        experienceLevel: j.experience_level, description: j.full_description || j.description || '', tags
      };
      const m = calculateMatchScore(job, profile);
      return { job, score: m.matchScore, matched: m.matchedSkills.length };
    })
    // The match score gives vague posts with no detectable skills a high default, so also
    // require a tech title and at least one skill really shared with the CV.
    .filter(c => c.score >= minScore && c.matched > 0 && isTechRole(c.job.title))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

async function prepareApplication(userId, profile, { job, score }) {
  const now = new Date().toISOString();
  const id = `aq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const base = [id, userId, job.id, job.title, job.company, job.location || '', job.url, job.source || '', score];
  try {
    const lang = detectLanguage('auto', job);
    // "Entreprise Confidentielle" is a placeholder, not a name to write to
    const pitchJob = CONFIDENTIAL_COMPANY.test(job.company || '') ? { ...job, company: '' } : job;
    const [cv, pitch] = await Promise.all([
      generateTailoredResume({ job, profile, language: lang, template: 'jake-ats' }),
      generateAIPitch({ job: pitchJob, profile, language: lang === 'fr' ? 'French' : 'English', tone: 'natural' })
    ]);
    const { subject, body } = splitColdEmail(pitch.coldEmail);
    const recipient = extractRecipientEmail([job.description], { exclude: [profile.email] });
    db.prepare(`
      INSERT INTO apply_queue (id, user_id, job_id, job_title, company, location, url, source, match_score,
        status, language, recipient_email, email_subject, email_body, cover_letter, cv_html, ats_score, warnings_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(...base, lang, recipient, subject || `${job.title} - ${profile.full_name || ''}`.trim(), body,
      pitch.coverLetter || '', cv.renderedHtml || '', cv.atsAnalysis?.score ?? null, JSON.stringify(cv.warnings || []), now, now);
    return { ok: true, id };
  } catch (err) {
    logger.warn({ userId, jobId: job.id, err: err.message }, '[Apply Agent] could not prepare application');
    db.prepare(`
      INSERT OR IGNORE INTO apply_queue (id, user_id, job_id, job_title, company, location, url, source, match_score, status, error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'error', ?, ?, ?)
    `).run(...base, String(err.message || err).slice(0, 300), now, now);
    return { ok: false, error: err.message };
  }
}

/**
 * Prepare up to dailyLimit applications for one user. Runs inside the user's own
 * LLM context so a cron run never spends the server's keys on a non-admin user.
 */
async function runApplyAgent(userId, { force = false } = {}) {
  const user = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId);
  const role = user?.role === 'admin' ? 'admin' : 'user';
  const ctx = { userId, role, isGuest: false, userKeys: getUserApiKeysRaw(userId) };

  return runWithLlmContext(ctx, async () => {
    if (!db.prepare('SELECT 1 FROM apply_agent_settings WHERE user_id = ?').get(userId)) saveSettings(userId, {});
    const settings = getSettings(userId);
    if (!force && !settings.enabled) return { ok: false, reason: 'DISABLED', prepared: 0 };
    const profile = getUserProfile(userId);
    if (!profile) return { ok: false, reason: 'NO_CV', prepared: 0 };
    if (!hasAnyLlmProvider()) return { ok: false, reason: 'NO_LLM', prepared: 0 };

    const candidates = pickCandidateJobs(userId, profile, { minScore: settings.minScore, limit: settings.dailyLimit });
    let prepared = 0;
    for (const c of candidates) {
      const r = await prepareApplication(userId, profile, c);
      if (r.ok) prepared++;
    }
    db.prepare('UPDATE apply_agent_settings SET last_run_at = ? WHERE user_id = ?').run(new Date().toISOString(), userId);
    logger.info({ userId, candidates: candidates.length, prepared }, '[Apply Agent] run finished');
    return { ok: true, reason: candidates.length ? null : 'NO_MATCHES', candidates: candidates.length, prepared };
  });
}

/** Calendar day in Morocco, so "already ran today" matches the user's morning. */
function casablancaDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(date);
}

/**
 * Run the agent for every enabled user who has not had a run today, oldest run first.
 * Stops starting new users once startBeforeMs has passed, so a serverless call
 * (Vercel: 60 s) ends cleanly; users left over are picked up first next time.
 */
async function runDueApplyAgents({ startBeforeMs = Infinity, now = Date.now } = {}) {
  const started = now();
  const today = casablancaDay(new Date(started));
  const due = db.prepare(`
    SELECT user_id, last_run_at FROM apply_agent_settings
    WHERE enabled = 1 ORDER BY COALESCE(last_run_at, '') ASC
  `).all().filter(r => !r.last_run_at || casablancaDay(new Date(r.last_run_at)) !== today);

  const results = [];
  for (const { user_id: userId } of due) {
    if (now() - started >= startBeforeMs) break;
    try {
      results.push({ userId, ...(await runApplyAgent(userId)) });
    } catch (err) {
      logger.warn({ userId, err: err.message }, '[Apply Agent] user run failed');
      results.push({ userId, ok: false, reason: 'ERROR' });
    }
  }
  return { due: due.length, processed: results.length, remaining: due.length - results.length, results };
}

module.exports = {
  DEFAULT_SETTINGS,
  MAX_DAILY_LIMIT,
  extractRecipientEmail,
  splitColdEmail,
  isSeniorProfile,
  getSettings,
  saveSettings,
  getUserProfile,
  pickCandidateJobs,
  runApplyAgent,
  runDueApplyAgents,
  casablancaDay
};
