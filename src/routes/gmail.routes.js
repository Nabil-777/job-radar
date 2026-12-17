const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const { db } = require('../db/database');
const { pushRemoteDatabase } = require('../db/remoteSync');
const { authRequired } = require('../middleware/auth.middleware');
const { logger } = require('../utils/logger');
const {
  resolveRedirectUri,
  verifyOAuthState,
  buildGoogleAuthUrl,
  exchangeCodeAndSaveConnection,
  disconnectGmail,
  saveDefaultCvPdf,
  getGmailStatus,
  sendOrDraftViaGmail
} = require('../services/gmailOAuthService');

const router = express.Router();

const saveCvSchema = z.object({
  pdfBase64: z.string().min(20).max(5_000_000),
  filename: z.string().max(180).optional()
});

const sendEmailSchema = z.object({
  to: z.string().trim().email('Please enter a valid recipient email address.'),
  subject: z.string().trim().min(2, 'Email subject is required.').max(240),
  body: z.string().trim().min(10, 'Email body is too short.').max(20000),
  mode: z.enum(['send', 'draft']).default('send'),
  attachSavedCv: z.boolean().default(true),
  customAttachmentBase64: z.string().max(7_500_000).nullable().optional(),
  customAttachmentName: z.string().max(180).nullable().optional(),
  saveAsDefaultCv: z.boolean().default(false),
  attachCoverLetterPdf: z.boolean().default(false),
  coverLetterText: z.string().max(20000).nullable().optional(),
  coverLetterFilename: z.string().max(180).nullable().optional(),
  jobId: z.string().max(160).nullable().optional(),
  jobTitle: z.string().max(240).nullable().optional(),
  company: z.string().max(180).nullable().optional(),
  location: z.string().max(180).nullable().optional(),
  jobUrl: z.string().max(1000).nullable().optional(),
  source: z.string().max(100).nullable().optional(),
  autoTrack: z.boolean().default(true),
  force: z.boolean().default(false)
});

function upsertTrackedApplication({ userId, jobId, jobTitle, company, location, jobUrl, source, to, body, attachmentName }) {
  if (!company || !jobTitle) return null;
  const now = new Date().toISOString();
  const noteLine = `Sent via JobRadar Gmail to ${to}${attachmentName ? ` (attached ${attachmentName})` : ''}`;

  const existing = jobId
    ? db.prepare('SELECT id, notes FROM applications WHERE user_id = ? AND job_id = ? LIMIT 1').get(userId, String(jobId))
    : db.prepare('SELECT id, notes FROM applications WHERE user_id = ? AND lower(company) = lower(?) AND lower(job_title) = lower(?) LIMIT 1').get(userId, company, jobTitle);

  if (existing) {
    const mergedNotes = existing.notes ? `${existing.notes}\n${noteLine}` : noteLine;
    db.prepare(`
      UPDATE applications
      SET status = 'Applied',
          applied_at = COALESCE(applied_at, ?),
          cover_letter = COALESCE(?, cover_letter),
          notes = ?,
          updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(now, body, mergedNotes, now, existing.id, userId);
    return { id: existing.id, action: 'updated' };
  }

  const appId = `app_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(`
    INSERT INTO applications (
      id, job_id, job_title, company, location, url, source, status, notes, applied_at, cover_letter, created_at, updated_at, user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Applied', ?, ?, ?, ?, ?, ?)
  `).run(
    appId,
    jobId ? String(jobId) : `job_${crypto.randomBytes(6).toString('hex')}`,
    jobTitle,
    company,
    location || '',
    jobUrl || '',
    source || 'gmail-direct',
    noteLine,
    now,
    body,
    now,
    now,
    userId
  );
  return { id: appId, action: 'created' };
}

// GET /api/gmail/status — Current user's Google Mail connection + saved CV PDF readiness
router.get('/status', authRequired, (req, res) => {
  try {
    const status = getGmailStatus(req.user.id);
    res.json({
      success: true,
      ...status,
      redirectUri: resolveRedirectUri(req)
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/gmail/auth-url — Generate Google OAuth2 consent URL for the signed-in user
router.get('/auth-url', authRequired, (req, res) => {
  try {
    const redirectUri = resolveRedirectUri(req);
    const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '/';
    const { url } = buildGoogleAuthUrl({
      userId: req.user.id,
      redirectUri,
      returnTo
    });
    res.json({ success: true, url, redirectUri });
  } catch (err) {
    res.status(err.status || 500).json({
      success: false,
      code: err.code || 'GMAIL_AUTH_URL_FAILED',
      error: err.message,
      redirectUri: resolveRedirectUri(req)
    });
  }
});

// GET /api/gmail/callback — Google OAuth2 redirect target (public; authenticated via HMAC-signed state)
router.get('/callback', async (req, res) => {
  const { code, state, error } = req.query;

  const parsedState = verifyOAuthState(state);
  const returnPath = parsedState?.returnTo || '/';

  const buildRedirect = (status, reason = '') => {
    const sep = returnPath.includes('?') ? '&' : '?';
    const q = new URLSearchParams({ gmail: status });
    if (reason) q.set('reason', reason);
    return `${returnPath}${sep}${q.toString()}`;
  };

  if (error) {
    return res.redirect(buildRedirect('error', String(error)));
  }

  if (!parsedState || !code) {
    return res.redirect(buildRedirect('error', 'invalid_state'));
  }

  try {
    const redirectUri = resolveRedirectUri(req);
    await exchangeCodeAndSaveConnection({
      userId: parsedState.userId,
      code: String(code),
      redirectUri
    });

    // GET callbacks are not intercepted by remoteSync's mutating-method check, so push explicitly
    await pushRemoteDatabase();

    return res.redirect(buildRedirect('connected'));
  } catch (err) {
    logger.warn({ err: err.message, code: err.code }, '[Gmail OAuth] Callback exchange failed');
    return res.redirect(buildRedirect('error', err.code || 'oauth_failed'));
  }
});

// DELETE /api/gmail/disconnect — Revoke & remove user's Google Mail connection
router.delete('/disconnect', authRequired, async (req, res) => {
  try {
    await disconnectGmail(req.user.id);
    res.json({ success: true, disconnected: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/gmail/save-cv — Save or update the user's default PDF CV attachment
router.post('/save-cv', authRequired, (req, res) => {
  try {
    const parsed = saveCvSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'Please select a valid PDF file (max 3 MB).' });
    }
    const saved = saveDefaultCvPdf(req.user.id, parsed.data);
    res.json({ success: true, ...saved });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, code: err.code || 'SAVE_CV_FAILED', error: err.message });
  }
});

// POST /api/gmail/send — Send an application email or save a Gmail draft with CV PDF + optional Cover Letter PDF
router.post('/send', authRequired, async (req, res) => {
  try {
    const parsed = sendEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        error: parsed.error.issues[0]?.message || 'Invalid email payload.'
      });
    }

    const input = parsed.data;
    const result = await sendOrDraftViaGmail({
      userId: req.user.id,
      to: input.to,
      subject: input.subject,
      body: input.body,
      mode: input.mode,
      attachSavedCv: input.attachSavedCv,
      customAttachmentBase64: input.customAttachmentBase64 || null,
      customAttachmentName: input.customAttachmentName || null,
      saveAsDefaultCv: input.saveAsDefaultCv,
      attachCoverLetterPdf: input.attachCoverLetterPdf,
      coverLetterText: input.coverLetterText || null,
      coverLetterFilename: input.coverLetterFilename || null,
      jobId: input.jobId || null,
      jobTitle: input.jobTitle || null,
      company: input.company || null,
      force: input.force
    });

    let trackedApplication = null;
    if (result.mode === 'send' && input.autoTrack && input.company && input.jobTitle) {
      trackedApplication = upsertTrackedApplication({
        userId: req.user.id,
        jobId: input.jobId,
        jobTitle: input.jobTitle,
        company: input.company,
        location: input.location,
        jobUrl: input.jobUrl,
        source: input.source,
        to: result.to,
        body: input.body,
        attachmentName: result.attachmentName
      });
    }

    res.status(200).json({
      success: true,
      ...result,
      trackedApplication
    });
  } catch (err) {
    res.status(err.status || 500).json({
      success: false,
      code: err.code || 'GMAIL_SEND_FAILED',
      error: err.message
    });
  }
});

// GET /api/gmail/history — Recent emails/drafts sent via JobRadar for the signed-in user
router.get('/history', authRequired, (req, res) => {
  try {
    const rows = db
      .prepare(`
        SELECT id, job_id, company, job_title, to_email, subject, mode, gmail_message_id, attachment_name, created_at
        FROM gmail_sent_log
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 30
      `)
      .all(req.user.id);
    res.json({ success: true, items: rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
