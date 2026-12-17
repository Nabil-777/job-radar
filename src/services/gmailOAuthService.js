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
 * Convert Unicode text into Windows-1252 (WinAnsiEncoding) octal-escaped PDF string literal.
 */
function encodePdfWinAnsi(str) {
  const normalized = String(str || '')
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/\u00A0/g, ' ');

  const cp1252Extras = {
    0x20AC: 0x80,
    0x0152: 0x8C,
    0x0153: 0x9C,
    0x0178: 0x9F
  };

  let out = '';
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    let byte = 0x3F; // '?'
    if (code >= 0x20 && code <= 0x7E) {
      byte = code;
    } else if (code >= 0xA0 && code <= 0xFF) {
      byte = code;
    } else if (cp1252Extras[code]) {
      byte = cp1252Extras[code];
    } else if (code === 0x09) {
      byte = 0x20;
    } else {
      continue;
    }

    if (byte === 0x28 || byte === 0x29 || byte === 0x5C) {
      out += `\\${String.fromCharCode(byte)}`;
    } else if (byte >= 0x20 && byte <= 0x7E) {
      out += String.fromCharCode(byte);
    } else {
      out += `\\${byte.toString(8).padStart(3, '0')}`;
    }
  }
  return out;
}

function wrapTextLines(text, maxChars = 84) {
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const trimmed = para.trimEnd();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/**
 * Generate a clean, valid A4 PDF 1.4 buffer (zero external deps, WinAnsi French-accent safe) for Cover Letters.
 */
function textToSimplePdfBuffer({ title = '', subtitle = '', body = '' }) {
  const PAGE_W = 595;
  const PAGE_H = 842;
  const MARGIN_X = 54;
  const TOP_Y = 782;
  const BOTTOM_Y = 60;
  const LINE_H = 15;

  const contentLines = [];
  if (title) {
    contentLines.push({ text: title, font: 'F2', size: 13.5, gapAfter: 4 });
  }
  if (subtitle) {
    contentLines.push({ text: subtitle, font: 'F1', size: 9.5, gapAfter: 12, muted: true });
  }
  for (const line of wrapTextLines(body, 84)) {
    contentLines.push({ text: line, font: 'F1', size: 10.5, gapAfter: 0 });
  }

  // Paginate lines
  const pages = [[]];
  let y = TOP_Y;
  for (const item of contentLines) {
    const step = item.text === '' ? 10 : LINE_H + (item.gapAfter || 0);
    if (y - step < BOTTOM_Y && pages[pages.length - 1].length > 0) {
      pages.push([]);
      y = TOP_Y;
    }
    pages[pages.length - 1].push({ ...item, y });
    y -= step;
  }

  // Build PDF objects: 1=Catalog, 2=Pages, 3=Helvetica, 4=Helvetica-Bold, then pairs of (Page, Stream)
  const objects = [];
  const pageObjNums = [];
  const firstPageObj = 5;

  for (let i = 0; i < pages.length; i++) {
    const pageNum = firstPageObj + i * 2;
    const streamNum = pageNum + 1;
    pageObjNums.push(pageNum);

    const cmds = [];
    for (const item of pages[i]) {
      if (!item.text) continue;
      const color = item.muted ? '0.35 0.39 0.45 rg' : '0.10 0.13 0.17 rg';
      cmds.push(
        `BT ${color} /${item.font} ${item.size} Tf 1 0 0 1 ${MARGIN_X} ${item.y} Tm (${encodePdfWinAnsi(item.text)}) Tj ET`
      );
    }
    const streamStr = cmds.join('\n');
    const streamBuf = Buffer.from(streamStr, 'latin1');

    objects.push({
      num: pageNum,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamNum} 0 R >>`
    });
    objects.push({
      num: streamNum,
      body: `<< /Length ${streamBuf.length} >>\nstream\n${streamStr}\nendstream`
    });
  }

  const allObjects = [
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>` },
    { num: 3, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
    { num: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>' },
    ...objects
  ];

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
  const offsets = [0];
  let bytePos = chunks[0].length;

  for (const obj of allObjects) {
    offsets.push(bytePos);
    const str = `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
    const buf = Buffer.from(str, 'latin1');
    chunks.push(buf);
    bytePos += buf.length;
  }

  const xrefPos = bytePos;
  const xrefLines = [`xref\n0 ${allObjects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${allObjects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join('') + trailer, 'latin1'));

  return Buffer.concat(chunks);
}

/**
 * Build an RFC 2822 raw MIME message (UTF-8 safe, optional single or multiple PDF attachments), returned as base64url for Gmail API.
 */
function buildRawMimeMessage({
  from,
  to,
  subject,
  body,
  attachmentBuffer = null,
  attachmentName = 'CV.pdf',
  attachments = null
}) {
  const safeFrom = sanitizeHeaderValue(from);
  const safeTo = sanitizeHeaderValue(to);
  const encodedSubject = encodeRfc2047(subject);
  const dateHeader = new Date().toUTCString();
  const bodyB64 = wrapBase64(Buffer.from(String(body || ''), 'utf8').toString('base64'));

  const resolvedAttachments = [];
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (att && Buffer.isBuffer(att.buffer) && att.buffer.length > 0) {
        resolvedAttachments.push({
          buffer: att.buffer,
          filename: sanitizeFilename(att.filename, 'Attachment.pdf')
        });
      }
    }
  } else if (attachmentBuffer && attachmentBuffer.length > 0) {
    resolvedAttachments.push({
      buffer: attachmentBuffer,
      filename: sanitizeFilename(attachmentName, 'CV.pdf')
    });
  }

  if (resolvedAttachments.length === 0) {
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
  const parts = [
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
    bodyB64
  ];

  for (const att of resolvedAttachments) {
    const pdfB64 = wrapBase64(att.buffer.toString('base64'));
    parts.push(
      '',
      `--${boundary}`,
      `Content-Type: application/pdf; name="${att.filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${att.filename}"`,
      '',
      pdfB64
    );
  }

  parts.push('', `--${boundary}--`);
  return base64UrlEncode(Buffer.from(parts.join('\r\n'), 'utf8'));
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

function saveDefaultCvPdf(userId, { pdfBase64, filename = 'CV.pdf' }) {
  const cleaned = String(pdfBase64 || '').replace(/^data:application\/pdf;base64,/i, '').trim();
  const buf = Buffer.from(cleaned, 'base64');
  const maxStored = 3 * 1024 * 1024;
  if (buf.length > maxStored) {
    const err = new Error('Default CV PDF must be under 3 MB.');
    err.code = 'ATTACHMENT_TOO_LARGE';
    err.status = 400;
    throw err;
  }
  if (buf.length < 5 || buf.subarray(0, 5).toString('utf8') !== '%PDF-') {
    const err = new Error('File must be a valid PDF.');
    err.code = 'INVALID_PDF_ATTACHMENT';
    err.status = 400;
    throw err;
  }
  const safeName = sanitizeFilename(filename, 'CV.pdf');
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id FROM user_profile WHERE user_id = ? OR id = ?').get(userId, userId);
  if (existing) {
    db.prepare('UPDATE user_profile SET cv_pdf_base64 = ?, cv_pdf_filename = ?, updated_at = ? WHERE id = ?')
      .run(cleaned, safeName, now, existing.id);
  } else {
    db.prepare(`
      INSERT INTO user_profile (id, user_id, full_name, title, email, skills_json, cv_pdf_base64, cv_pdf_filename, updated_at)
      VALUES (?, ?, 'Candidate Name', 'Software Engineer', '', '[]', ?, ?, ?)
    `).run(userId, userId, cleaned, safeName, now);
  }
  return { savedCvFilename: safeName, sizeBytes: buf.length };
}

/**
 * Send an email (or create a Gmail Draft) on behalf of the authenticated user with optional CV PDF and Cover Letter PDF attachments.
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
  saveAsDefaultCv = false,
  attachCoverLetterPdf = false,
  coverLetterText = null,
  coverLetterFilename = null,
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

  const profile = db
    .prepare('SELECT id, full_name, email, phone, location, cv_pdf_base64, cv_pdf_filename FROM user_profile WHERE user_id = ? OR id = ?')
    .get(userId, userId);

  // Resolve PDF attachments (CV PDF + optional Cover Letter PDF)
  const attachments = [];
  let cvAttachmentName = null;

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
    cvAttachmentName = sanitizeFilename(customAttachmentName, 'CV.pdf');
    attachments.push({ buffer: buf, filename: cvAttachmentName });

    // Auto-save picked CV PDF as default when requested or when user had no saved CV PDF yet
    if ((saveAsDefaultCv || !profile?.cv_pdf_base64) && buf.length <= 3 * 1024 * 1024) {
      try {
        saveDefaultCvPdf(userId, { pdfBase64: cleaned, filename: cvAttachmentName });
      } catch {
        // Non-fatal
      }
    }
  } else if (attachSavedCv && profile?.cv_pdf_base64) {
    const buf = Buffer.from(profile.cv_pdf_base64, 'base64');
    if (buf.length >= 5 && buf.subarray(0, 5).toString('utf8') === '%PDF-' && buf.length <= MAX_PDF_BYTES) {
      cvAttachmentName = deriveCvFilenameFromProfile(profile);
      attachments.push({ buffer: buf, filename: cvAttachmentName });
    }
  }

  let coverLetterPdfName = null;
  if (attachCoverLetterPdf && coverLetterText && String(coverLetterText).trim().length >= 20) {
    const companySlug = String(company || 'Application')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'Application';
    coverLetterPdfName = sanitizeFilename(coverLetterFilename || `Cover_Letter_${companySlug}.pdf`, 'Cover_Letter.pdf');
    const candidateName = profile?.full_name && profile.full_name !== 'Candidate Name' ? profile.full_name : '';
    const subtitleParts = [candidateName, profile?.email, profile?.phone, profile?.location].filter(Boolean);
    const clPdfBuf = textToSimplePdfBuffer({
      title: jobTitle ? `${jobTitle}${company ? ` - ${company}` : ''}` : sanitizeHeaderValue(subject),
      subtitle: subtitleParts.join('  |  '),
      body: String(coverLetterText).trim()
    });
    attachments.push({ buffer: clPdfBuf, filename: coverLetterPdfName });
  }

  const { accessToken, gmailEmail } = await getValidGmailAccessToken(userId, { fetchFn });

  const raw = buildRawMimeMessage({
    from: gmailEmail,
    to: normalizedTo,
    subject,
    body,
    attachments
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
  const attachedFiles = attachments.map((a) => a.filename);
  const attachmentSummary = attachedFiles.length > 0 ? attachedFiles.join(', ') : null;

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
    attachmentSummary,
    now
  );

  return {
    id: logId,
    mode: safeMode,
    gmailEmail,
    to: normalizedTo,
    subject: sanitizeHeaderValue(subject),
    gmailMessageId: messageId,
    attachedCv: Boolean(cvAttachmentName),
    attachedCoverLetter: Boolean(coverLetterPdfName),
    attachmentName: attachmentSummary,
    attachedFiles,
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
  textToSimplePdfBuffer,
  buildRawMimeMessage,
  saveDefaultCvPdf,
  getGmailStatus,
  sendOrDraftViaGmail
};
