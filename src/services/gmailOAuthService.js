const crypto = require('crypto');
const { db } = require('../db/database');
const { encryptSecret, decryptSecret } = require('../utils/secretCrypto');

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const GMAIL_DRAFT_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/drafts';

const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/userinfo.email'
];

const DAILY_SEND_LIMIT = 30;
const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB raw PDF attachment limit
const STATE_TTL_MS = 15 * 60 * 1000; // 15 minutes

function getOAuthConfig() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const redirectUri = String(process.env.GOOGLE_REDIRECT_URI || '').trim();
  return {
    clientId,
    clientSecret,
    redirectUri,
    configured: Boolean(clientId && clientSecret)
  };
}

function resolveRedirectUri(req) {
  const cfg = getOAuthConfig();
  if (cfg.redirectUri) return cfg.redirectUri;
  const protoHeader = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = protoHeader || req?.protocol || 'https';
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'localhost:4000').split(',')[0].trim();
  return `${proto}://${host}/api/gmail/callback`;
}

function getStateHmacKey() {
  return String(process.env.JWT_SECRET || 'fallback-dev-only-secret-key-at-least-32-chars');
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

/**
 * Create a stateless HMAC-signed OAuth state token (works cleanly across serverless instances).
 */
function createOAuthState({ userId, returnTo = '/' }) {
  const safeReturnTo = typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('//')
    ? returnTo
    : '/';
  const payload = {
    uid: String(userId),
    ret: safeReturnTo,
    iat: Date.now(),
    n: crypto.randomBytes(8).toString('hex')
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', getStateHmacKey()).update(encodedPayload).digest()
  );
  return `${encodedPayload}.${sig}`;
}

/**
 * Verify the stateless HMAC-signed OAuth state token.
 */
function verifyOAuthState(stateToken) {
  const raw = String(stateToken || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const encodedPayload = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (!providedSig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', getStateHmacKey()).update(encodedPayload).digest()
  );
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encodedPayload).toString('utf8'));
    if (!parsed || !parsed.uid || typeof parsed.iat !== 'number') return null;
    if (Date.now() - parsed.iat > STATE_TTL_MS) return null;
    return {
      userId: String(parsed.uid),
      returnTo: typeof parsed.ret === 'string' && parsed.ret.startsWith('/') && !parsed.ret.startsWith('//') ? parsed.ret : '/'
    };
  } catch {
    return null;
  }
}

/**
 * Build Google OAuth2 authorization URL requesting offline refresh_token.
 */
function buildGoogleAuthUrl({ userId, redirectUri, returnTo = '/' }) {
  const cfg = getOAuthConfig();
  if (!cfg.configured) {
    const err = new Error('Google Gmail OAuth is not configured on the server (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).');
    err.code = 'GMAIL_OAUTH_NOT_CONFIGURED';
    err.status = 503;
    throw err;
  }
  const state = createOAuthState({ userId, returnTo });
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GMAIL_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state
  });
  return {
    url: `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`,
    state
  };
}

/**
 * Exchange an OAuth authorization code for tokens, fetch user's Gmail address, and store encrypted in SQLite.
 */
async function exchangeCodeAndSaveConnection({ userId, code, redirectUri, fetchFn = global.fetch }) {
  const cfg = getOAuthConfig();
  if (!cfg.configured) {
    const err = new Error('Google Gmail OAuth is not configured on the server.');
    err.code = 'GMAIL_OAUTH_NOT_CONFIGURED';
    err.status = 503;
    throw err;
  }

  const tokenBody = new URLSearchParams({
    code: String(code),
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code'
  });

  const tokenRes = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString()
  });

  const tokenData = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenData.access_token) {
    const err = new Error(tokenData.error_description || tokenData.error || 'Failed to exchange Google OAuth code.');
    err.code = 'OAUTH_TOKEN_EXCHANGE_FAILED';
    err.status = 400;
    throw err;
  }

  const existing = db.prepare('SELECT refresh_token_enc FROM user_gmail_connections WHERE user_id = ?').get(userId);
  const refreshTokenPlain = tokenData.refresh_token || (existing ? decryptSecret(existing.refresh_token_enc) : '');
  if (!refreshTokenPlain) {
    const err = new Error('Google did not return a refresh token. Please remove JobRadar from Google Account permissions and reconnect.');
    err.code = 'MISSING_REFRESH_TOKEN';
    err.status = 400;
    throw err;
  }

  // Fetch the authenticated Google email address
  const infoRes = await fetchFn(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${tokenData.access_token}` }
  });
  const infoData = await infoRes.json().catch(() => ({}));
  const gmailEmail = String(infoData.email || '').trim().toLowerCase();
  if (!infoRes.ok || !gmailEmail) {
    const err = new Error('Could not verify your Google email address.');
    err.code = 'USERINFO_FAILED';
    err.status = 400;
    throw err;
  }

  const now = new Date().toISOString();
  const expiresInSec = Math.max(60, Number(tokenData.expires_in) || 3500);
  const expiresAt = new Date(Date.now() + (expiresInSec - 60) * 1000).toISOString();

  db.prepare(`
    INSERT INTO user_gmail_connections (
      user_id, gmail_email, refresh_token_enc, access_token_enc, access_token_expires_at, scopes, connected_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      gmail_email = excluded.gmail_email,
      refresh_token_enc = excluded.refresh_token_enc,
      access_token_enc = excluded.access_token_enc,
      access_token_expires_at = excluded.access_token_expires_at,
      scopes = excluded.scopes,
      updated_at = excluded.updated_at
  `).run(
    userId,
    gmailEmail,
    encryptSecret(refreshTokenPlain),
    encryptSecret(tokenData.access_token),
    expiresAt,
    String(tokenData.scope || GMAIL_SCOPES.join(' ')),
    now,
    now
  );

  return { gmailEmail, connectedAt: now };
}

/**
 * Retrieve a valid Gmail OAuth access token for a user, automatically refreshing via refresh_token when expired.
 */
async function getValidGmailAccessToken(userId, { fetchFn = global.fetch } = {}) {
  const row = db.prepare('SELECT * FROM user_gmail_connections WHERE user_id = ?').get(userId);
  if (!row) {
    const err = new Error('Gmail is not connected. Connect your Google account first.');
    err.code = 'GMAIL_NOT_CONNECTED';
    err.status = 400;
    throw err;
  }

  const cachedAccess = decryptSecret(row.access_token_enc);
  const expiresAtMs = row.access_token_expires_at ? Date.parse(row.access_token_expires_at) : 0;
  if (cachedAccess && expiresAtMs > Date.now() + 30_000) {
    return { accessToken: cachedAccess, gmailEmail: row.gmail_email };
  }

  const cfg = getOAuthConfig();
  if (!cfg.configured) {
    const err = new Error('Google Gmail OAuth is not configured on the server.');
    err.code = 'GMAIL_OAUTH_NOT_CONFIGURED';
    err.status = 503;
    throw err;
  }

  const refreshToken = decryptSecret(row.refresh_token_enc);
  if (!refreshToken) {
    const err = new Error('Saved Gmail session expired. Please reconnect your Google account.');
    err.code = 'GMAIL_REAUTH_REQUIRED';
    err.status = 401;
    throw err;
  }

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });

  const res = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    if (data.error === 'invalid_grant') {
      db.prepare('DELETE FROM user_gmail_connections WHERE user_id = ?').run(userId);
      const err = new Error('Your Google Mail connection was revoked or expired. Please reconnect Gmail.');
      err.code = 'GMAIL_REAUTH_REQUIRED';
      err.status = 401;
      throw err;
    }
    const err = new Error(data.error_description || data.error || 'Failed to refresh Gmail access token.');
    err.code = 'GMAIL_REFRESH_FAILED';
    err.status = 502;
    throw err;
  }

  const now = new Date().toISOString();
  const expiresInSec = Math.max(60, Number(data.expires_in) || 3500);
  const expiresAt = new Date(Date.now() + (expiresInSec - 60) * 1000).toISOString();

  db.prepare(`
    UPDATE user_gmail_connections
    SET access_token_enc = ?, access_token_expires_at = ?, updated_at = ?
    WHERE user_id = ?
  `).run(encryptSecret(data.access_token), expiresAt, now, userId);

  return { accessToken: data.access_token, gmailEmail: row.gmail_email };
}

/**
 * Disconnect a user's Gmail account and best-effort revoke the refresh token at Google.
 */
async function disconnectGmail(userId, { fetchFn = global.fetch } = {}) {
  const row = db.prepare('SELECT refresh_token_enc FROM user_gmail_connections WHERE user_id = ?').get(userId);
  db.prepare('DELETE FROM user_gmail_connections WHERE user_id = ?').run(userId);

  if (row?.refresh_token_enc && typeof fetchFn === 'function') {
    const token = decryptSecret(row.refresh_token_enc);
    if (token) {
      try {
        await fetchFn(`${GOOGLE_REVOKE_ENDPOINT}?token=${encodeURIComponent(token)}`, { method: 'POST' });
      } catch {
        // Best-effort revocation; local connection is already removed
      }
    }
  }
  return { disconnected: true };
}

function sanitizeHeaderValue(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeRfc2047(text) {
  const clean = sanitizeHeaderValue(text);
  // Pure printable ASCII needs no Q/B encoding
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function wrapBase64(b64) {
  return b64.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
}

function sanitizeFilename(name, fallback = 'CV.pdf') {
  const clean = String(name || '')
    .replace(/[\r\n"\\/]+/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .trim();
  if (!clean) return fallback;
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

/**
 * Build an RFC 2822 raw MIME message (UTF-8 safe, optional PDF attachment), returned as base64url for Gmail API.
 */
function buildRawMimeMessage({ from, to, subject, body, attachmentBuffer = null, attachmentName = 'CV.pdf' }) {
  const safeFrom = sanitizeHeaderValue(from);
  const safeTo = sanitizeHeaderValue(to);
  const encodedSubject = encodeRfc2047(subject);
  const dateHeader = new Date().toUTCString();
  const bodyB64 = wrapBase64(Buffer.from(String(body || ''), 'utf8').toString('base64'));

  if (!attachmentBuffer || attachmentBuffer.length === 0) {
    const plainMime = [
      `From: ${safeFrom}`,
      `To: ${safeTo}`,
      `Subject: ${encodedSubject}`,
      `Date: ${dateHeader}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      bodyB64
    ].join('\r\n');
    return base64UrlEncode(Buffer.from(plainMime, 'utf8'));
  }

  const boundary = `jr_boundary_${crypto.randomBytes(12).toString('hex')}`;
  const safeName = sanitizeFilename(attachmentName, 'CV.pdf');
  const pdfB64 = wrapBase64(attachmentBuffer.toString('base64'));

  const multipartMime = [
    `From: ${safeFrom}`,
    `To: ${safeTo}`,
    `Subject: ${encodedSubject}`,
    `Date: ${dateHeader}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    bodyB64,
    '',
    `--${boundary}`,
    `Content-Type: application/pdf; name="${safeName}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${safeName}"`,
    '',
    pdfB64,
    '',
    `--${boundary}--`
  ].join('\r\n');

  return base64UrlEncode(Buffer.from(multipartMime, 'utf8'));
}

function getSentCountToday(userId) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const row = db
    .prepare("SELECT COUNT(*) as c FROM gmail_sent_log WHERE user_id = ? AND mode = 'send' AND created_at >= ?")
    .get(userId, since);
  return Number(row?.c || 0);
}

function deriveCvFilenameFromProfile(profileRow) {
  const existing = String(profileRow?.cv_pdf_filename || '').trim();
  if (existing && existing.toLowerCase().endsWith('.pdf')) {
    return sanitizeFilename(existing, 'CV.pdf');
  }
  const fullName = String(profileRow?.full_name || '').trim();
  if (fullName && fullName !== 'Candidate Name') {
    const slug = fullName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (slug) return `CV_${slug}.pdf`;
  }
  return 'CV.pdf';
}

function getGmailStatus(userId) {
  const cfg = getOAuthConfig();
  const conn = db
    .prepare('SELECT gmail_email, scopes, connected_at, updated_at FROM user_gmail_connections WHERE user_id = ?')
    .get(userId);
  const profile = db
    .prepare('SELECT full_name, cv_pdf_filename, length(cv_pdf_base64) as pdf_len FROM user_profile WHERE user_id = ? OR id = ?')
    .get(userId, userId);

  return {
    configured: cfg.configured,
    connected: Boolean(conn),
    gmailEmail: conn?.gmail_email || null,
    connectedAt: conn?.connected_at || null,
    hasSavedCv: Boolean(profile && Number(profile.pdf_len) > 0),
    savedCvFilename: profile && Number(profile.pdf_len) > 0 ? deriveCvFilenameFromProfile(profile) : null,
    sentToday: getSentCountToday(userId),
    dailyLimit: DAILY_SEND_LIMIT
  };
}

/**
 * Send an email (or create a Gmail Draft) on behalf of the authenticated user with optional PDF CV attachment.
 */
async function sendOrDraftViaGmail({
  userId,
  to,
  subject,
  body,
  mode = 'send',
  attachSavedCv = true,
  customAttachmentBase64 = null,
  customAttachmentName = null,
  jobId = null,
  jobTitle = null,
  company = null,
  force = false,
  fetchFn = global.fetch
}) {
  const safeMode = mode === 'draft' ? 'draft' : 'send';
  const normalizedTo = sanitizeHeaderValue(to).toLowerCase();

  // Enforce daily quota for direct sends
  if (safeMode === 'send') {
    const sentToday = getSentCountToday(userId);
    if (sentToday >= DAILY_SEND_LIMIT) {
      const err = new Error(`Daily send limit reached (${DAILY_SEND_LIMIT} emails / 24h). You can still save drafts in Gmail.`);
      err.code = 'DAILY_LIMIT_REACHED';
      err.status = 429;
      throw err;
    }

    // Duplicate-send protection (same recipient within last 24h unless force=true)
    if (!force) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const dup = db
        .prepare("SELECT id, created_at FROM gmail_sent_log WHERE user_id = ? AND lower(to_email) = ? AND mode = 'send' AND created_at >= ? LIMIT 1")
        .get(userId, normalizedTo, since);
      if (dup) {
        const err = new Error(`You already sent an application to ${normalizedTo} in the last 24 hours. Click confirm again if you really want to resend.`);
        err.code = 'DUPLICATE_RECIPIENT_24H';
        err.status = 409;
        throw err;
      }
    }
  }

  // Resolve PDF attachment (custom upload takes precedence over saved profile CV)
  let attachmentBuffer = null;
  let attachmentName = null;

  if (customAttachmentBase64) {
    const cleaned = String(customAttachmentBase64).replace(/^data:application\/pdf;base64,/i, '').trim();
    const buf = Buffer.from(cleaned, 'base64');
    if (buf.length > MAX_PDF_BYTES) {
      const err = new Error('PDF attachment exceeds 5 MB limit.');
      err.code = 'ATTACHMENT_TOO_LARGE';
      err.status = 400;
      throw err;
    }
    if (buf.length < 5 || buf.subarray(0, 5).toString('utf8') !== '%PDF-') {
      const err = new Error('Attachment must be a valid PDF file.');
      err.code = 'INVALID_PDF_ATTACHMENT';
      err.status = 400;
      throw err;
    }
    attachmentBuffer = buf;
    attachmentName = sanitizeFilename(customAttachmentName, 'CV.pdf');
  } else if (attachSavedCv) {
    const profile = db
      .prepare('SELECT full_name, cv_pdf_base64, cv_pdf_filename FROM user_profile WHERE user_id = ? OR id = ?')
      .get(userId, userId);
    if (profile?.cv_pdf_base64) {
      const buf = Buffer.from(profile.cv_pdf_base64, 'base64');
      if (buf.length >= 5 && buf.subarray(0, 5).toString('utf8') === '%PDF-' && buf.length <= MAX_PDF_BYTES) {
        attachmentBuffer = buf;
        attachmentName = deriveCvFilenameFromProfile(profile);
      }
    }
  }

  const { accessToken, gmailEmail } = await getValidGmailAccessToken(userId, { fetchFn });

  const raw = buildRawMimeMessage({
    from: gmailEmail,
    to: normalizedTo,
    subject,
    body,
    attachmentBuffer,
    attachmentName: attachmentName || 'CV.pdf'
  });

  const endpoint = safeMode === 'draft' ? GMAIL_DRAFT_ENDPOINT : GMAIL_SEND_ENDPOINT;
  const payload = safeMode === 'draft' ? { message: { raw } } : { raw };

  const gmailRes = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const gmailData = await gmailRes.json().catch(() => ({}));
  if (!gmailRes.ok) {
    const apiErrMsg = gmailData?.error?.message || `Gmail API error (${gmailRes.status})`;
    const err = new Error(apiErrMsg);
    err.code = gmailRes.status === 401 || gmailRes.status === 403 ? 'GMAIL_REAUTH_REQUIRED' : 'GMAIL_SEND_FAILED';
    err.status = gmailRes.status === 401 || gmailRes.status === 403 ? 401 : 502;
    throw err;
  }

  const messageId = gmailData.id || gmailData?.message?.id || null;
  const now = new Date().toISOString();
  const logId = `gm_${crypto.randomBytes(8).toString('hex')}`;

  db.prepare(`
    INSERT INTO gmail_sent_log (
      id, user_id, job_id, company, job_title, to_email, subject, mode, gmail_message_id, attachment_name, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    logId,
    userId,
    jobId ? String(jobId) : null,
    company ? String(company) : null,
    jobTitle ? String(jobTitle) : null,
    normalizedTo,
    sanitizeHeaderValue(subject),
    safeMode,
    messageId,
    attachmentName,
    now
  );

  return {
    id: logId,
    mode: safeMode,
    gmailEmail,
    to: normalizedTo,
    subject: sanitizeHeaderValue(subject),
    gmailMessageId: messageId,
    attachedCv: Boolean(attachmentBuffer),
    attachmentName,
    sentAt: now
  };
}

module.exports = {
  GMAIL_SCOPES,
  DAILY_SEND_LIMIT,
  MAX_PDF_BYTES,
  getOAuthConfig,
  resolveRedirectUri,
  createOAuthState,
  verifyOAuthState,
  buildGoogleAuthUrl,
  exchangeCodeAndSaveConnection,
  getValidGmailAccessToken,
  disconnectGmail,
  buildRawMimeMessage,
  getGmailStatus,
  sendOrDraftViaGmail
};
