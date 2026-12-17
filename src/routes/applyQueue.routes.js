const express = require('express');
const { z } = require('zod');
const { db } = require('../db/database');
const { authRequired } = require('../middleware/auth.middleware');
const { getSettings, saveSettings, runApplyAgent, MAX_DAILY_LIMIT } = require('../services/applyAgentService');

const router = express.Router();
router.use(authRequired);

const RUN_COOLDOWN_MS = 10 * 60 * 1000;
const REASON_MESSAGES = {
  NO_CV: 'Upload your CV first: the agent tailors it for each job.',
  NO_LLM: 'No AI provider is available for your account. Add your own API key in Account settings.',
  NO_MATCHES: 'No new job reached your minimum match score. Try a lower score or come back after the next sweep.'
};

function toItem(row, { full = false } = {}) {
  let warnings = [];
  try { warnings = JSON.parse(row.warnings_json || '[]'); } catch (e) { /* ignore */ }
  const item = {
    id: row.id,
    jobId: row.job_id,
    jobTitle: row.job_title,
    company: row.company,
    location: row.location,
    url: row.url,
    source: row.source,
    matchScore: row.match_score,
    atsScore: row.ats_score,
    status: row.status,
    language: row.language,
    recipientEmail: row.recipient_email,
    emailSubject: row.email_subject,
    emailBody: row.email_body,
    coverLetter: row.cover_letter,
    warnings,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
  if (full) item.cvHtml = row.cv_html;
  return item;
}

function findOwned(req, res) {
  const row = db.prepare('SELECT * FROM apply_queue WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!row) res.status(404).json({ success: false, error: 'Queue item not found' });
  return row;
}

// GET /api/apply-queue?status=ready|error|applied|dismissed|all
router.get('/', (req, res) => {
  const status = String(req.query.status || 'ready');
  const rows = status === 'all'
    ? db.prepare('SELECT * FROM apply_queue WHERE user_id = ? ORDER BY created_at DESC LIMIT 200').all(req.user.id)
    : db.prepare('SELECT * FROM apply_queue WHERE user_id = ? AND status = ? ORDER BY match_score DESC, created_at DESC LIMIT 200').all(req.user.id, status);
  res.json({ success: true, items: rows.map(r => toItem(r)), settings: getSettings(req.user.id) });
});

const settingsSchema = z.object({
  enabled: z.boolean().optional(),
  minScore: z.number().int().min(0).max(100).optional(),
  dailyLimit: z.number().int().min(1).max(MAX_DAILY_LIMIT).optional()
});

router.get('/settings', (req, res) => {
  res.json({ success: true, settings: getSettings(req.user.id), maxDailyLimit: MAX_DAILY_LIMIT });
});

router.put('/settings', (req, res) => {
  const parsed = settingsSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.issues.map(i => i.message).join(', ') });
  res.json({ success: true, settings: saveSettings(req.user.id, parsed.data) });
});

// POST /api/apply-queue/run: prepare applications now (also works with the daily agent off)
router.post('/run', async (req, res) => {
  const { lastRunAt } = getSettings(req.user.id);
  const wait = lastRunAt ? RUN_COOLDOWN_MS - (Date.now() - new Date(lastRunAt).getTime()) : 0;
  if (wait > 0) {
    return res.status(429).json({ success: false, code: 'COOLDOWN', retryInSec: Math.ceil(wait / 1000), error: `The agent just ran. Try again in ${Math.ceil(wait / 60000)} min.` });
  }
  try {
    const result = await runApplyAgent(req.user.id, { force: true });
    res.json({ success: true, ...result, message: REASON_MESSAGES[result.reason] || null });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/:id', (req, res) => {
  const row = findOwned(req, res);
  if (row) res.json({ success: true, item: toItem(row, { full: true }) });
});

const editSchema = z.object({
  recipientEmail: z.string().email().max(200).nullable().optional().or(z.literal('')),
  emailSubject: z.string().max(300).optional(),
  emailBody: z.string().max(8000).optional(),
  coverLetter: z.string().max(8000).optional()
});

router.patch('/:id', (req, res) => {
  const row = findOwned(req, res);
  if (!row) return;
  const parsed = editSchema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ success: false, error: parsed.error.issues.map(i => i.message).join(', ') });
  const d = parsed.data;
  db.prepare(`
    UPDATE apply_queue SET
      recipient_email = ?, email_subject = COALESCE(?, email_subject), email_body = COALESCE(?, email_body),
      cover_letter = COALESCE(?, cover_letter), updated_at = ?
    WHERE id = ?
  `).run(d.recipientEmail === undefined ? row.recipient_email : (d.recipientEmail || null),
    d.emailSubject ?? null, d.emailBody ?? null, d.coverLetter ?? null, new Date().toISOString(), row.id);
  res.json({ success: true, item: toItem(db.prepare('SELECT * FROM apply_queue WHERE id = ?').get(row.id)) });
});

router.post('/:id/dismiss', (req, res) => {
  const row = findOwned(req, res);
  if (!row) return;
  db.prepare("UPDATE apply_queue SET status = 'dismissed', updated_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  res.json({ success: true });
});

// POST /api/apply-queue/:id/applied: the user sent it; move it to the Tracker with a 7-day follow-up
router.post('/:id/applied', (req, res) => {
  const row = findOwned(req, res);
  if (!row) return;
  const now = new Date();
  const followUp = new Date(now.getTime() + 7 * 86400000).toISOString();
  const appId = `app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const notes = row.recipient_email ? `Sent by email to ${row.recipient_email} (Apply Queue).` : 'Applied from the Apply Queue.';
  db.transaction(() => {
    db.prepare(`
      INSERT INTO applications (id, user_id, job_id, job_title, company, location, url, source, status, notes, applied_at, follow_up_at, cover_letter, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Applied', ?, ?, ?, ?, ?, ?)
    `).run(appId, req.user.id, row.job_id, row.job_title, row.company, row.location || '', row.url, row.source || 'Apply Queue',
      notes, now.toISOString(), followUp, row.cover_letter || null, now.toISOString(), now.toISOString());
    db.prepare("UPDATE apply_queue SET status = 'applied', updated_at = ? WHERE id = ?").run(now.toISOString(), row.id);
  })();
  res.json({ success: true, applicationId: appId, followUpAt: followUp });
});

module.exports = router;
