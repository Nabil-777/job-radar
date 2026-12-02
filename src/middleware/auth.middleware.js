const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const { runWithLlmContext } = require('../services/llmClient');
const { getUserApiKeysRaw } = require('../services/userApiKeysService');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('FATAL: JWT_SECRET must be set and ≥32 chars.');
  process.exit(1);
}

const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_EXPIRY = '30d';
const SESSION_COOKIE_NAME = 'jr_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function parseCookies(req) {
  const header = req && req.headers ? req.headers.cookie : '';
  if (!header) return {};
  const cookies = {};
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function getCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS
  };
}

function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE_NAME, token, getCookieOptions());
}

function clearSessionCookie(res) {
  const opts = getCookieOptions();
  delete opts.maxAge;
  res.clearCookie(SESSION_COOKIE_NAME, opts);
}

function signUserToken(user, sessionId = null) {
  const payload = {
    id: user.id,
    email: user.email,
    fullName: user.full_name || user.fullName
  };
  if (sessionId) {
    payload.jti = sessionId;
  }
  return jwt.sign(payload, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
}

function createUserSession(user, req = null) {
  const sessionId = 'ses_' + crypto.randomUUID();
  const token = signUserToken(user, sessionId);
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const userAgent = req && req.headers ? String(req.headers['user-agent'] || '').slice(0, 255) : '';
  const ipAddress = req ? String(req.ip || (req.socket && req.socket.remoteAddress) || '').slice(0, 64) : '';

  db.prepare(`
    INSERT INTO user_sessions (id, user_id, token_hash, user_agent, ip_address, created_at, expires_at, revoked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(sessionId, user.id, tokenHash, userAgent, ipAddress, now.toISOString(), expiresAt);

  return { sessionId, token, expiresAt };
}

function extractToken(req) {
  const authHeader = req && req.headers ? req.headers.authorization : null;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.substring(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME].trim();
  }
  return null;
}

function isSessionActive(decoded, token) {
  if (!decoded || !decoded.jti) {
    // Legacy/unit-test stateless JWT without jti
    return true;
  }
  const tokenHash = hashToken(token);
  const session = db.prepare(`
    SELECT id, user_id, expires_at, revoked_at
    FROM user_sessions
    WHERE id = ? AND token_hash = ?
  `).get(decoded.jti, tokenHash);

  if (!session || session.revoked_at) return false;
  if (session.user_id !== decoded.id) return false;
  if (session.expires_at && new Date(session.expires_at).getTime() <= Date.now()) return false;
  return true;
}

function revokeSessionByToken(token) {
  if (!token) return false;
  const tokenHash = hashToken(token);
  const nowIso = new Date().toISOString();
  const result = db.prepare(`
    UPDATE user_sessions
    SET revoked_at = ?
    WHERE token_hash = ? AND revoked_at IS NULL
  `).run(nowIso, tokenHash);
  return result.changes > 0;
}

function revokeAllUserSessions(userId, exceptSessionId = null) {
  if (!userId) return 0;
  const nowIso = new Date().toISOString();
  if (exceptSessionId) {
    const result = db.prepare(`
      UPDATE user_sessions
      SET revoked_at = ?
      WHERE user_id = ? AND id != ? AND revoked_at IS NULL
    `).run(nowIso, userId, exceptSessionId);
    return result.changes;
  }
  const result = db.prepare(`
    UPDATE user_sessions
    SET revoked_at = ?
    WHERE user_id = ? AND revoked_at IS NULL
  `).run(nowIso, userId);
  return result.changes;
}

function countActiveSessions(userId) {
  const row = db.prepare(`
    SELECT COUNT(*) AS count
    FROM user_sessions
    WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
  `).get(userId, new Date().toISOString());
  return row ? row.count : 0;
}

function listActiveSessions(userId, currentSessionId = null) {
  const rows = db.prepare(`
    SELECT id, user_agent, ip_address, created_at, expires_at
    FROM user_sessions
    WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
    ORDER BY created_at DESC
    LIMIT 10
  `).all(userId, new Date().toISOString());

  return rows.map((row) => ({
    id: row.id,
    userAgent: row.user_agent || 'Unknown device',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    isCurrent: Boolean(currentSessionId && row.id === currentSessionId)
  }));
}

function authRequired(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      code: 'AUTH_REQUIRED',
      error: 'Authentication required. Please sign in.'
    });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    if (!isSessionActive(decoded, token)) {
      clearSessionCookie(res);
      return res.status(401).json({
        success: false,
        code: 'SESSION_REVOKED',
        error: 'Session has been signed out or expired. Please sign in again.'
      });
    }

    // Verify user exists in SQLite
    const user = db.prepare('SELECT id, email, full_name, role, created_at FROM users WHERE id = ?').get(decoded.id);
    if (!user) {
      clearSessionCookie(res);
      return res.status(401).json({
        success: false,
        code: 'AUTH_REQUIRED',
        error: 'User account not found or expired. Please sign in again.'
      });
    }

    const role = user.role === 'admin' ? 'admin' : 'user';
    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role,
      isAdmin: role === 'admin',
      isGuest: false
    };
    req.sessionId = decoded.jti || null;
    req.authToken = token;

    const userKeys = getUserApiKeysRaw(user.id);
    return runWithLlmContext({ userId: user.id, role, isGuest: false, userKeys }, () => next());
  } catch (err) {
    return res.status(401).json({
      success: false,
      code: 'INVALID_TOKEN',
      error: 'Invalid or expired session token.'
    });
  }
}

function adminRequired(req, res, next) {
  if (!req.user || req.user.isGuest || req.user.role !== 'admin') {
    return res.status(403).json({
      success: false,
      code: 'ADMIN_REQUIRED',
      error: 'Administrator privileges are required to access this resource.'
    });
  }
  return next();
}

function optionalAuth(req, res, next) {
  const guestUser = {
    id: 'default',
    email: 'guest@jobradar.local',
    fullName: 'Guest Candidate',
    role: 'user',
    isAdmin: false,
    isGuest: true
  };

  const token = extractToken(req);
  if (!token) {
    req.user = guestUser;
    return runWithLlmContext({ userId: 'default', role: 'user', isGuest: true, userKeys: null }, () => next());
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!isSessionActive(decoded, token)) {
      req.user = guestUser;
      return runWithLlmContext({ userId: 'default', role: 'user', isGuest: true, userKeys: null }, () => next());
    }

    const user = db.prepare('SELECT id, email, full_name, role FROM users WHERE id = ?').get(decoded.id);
    if (user) {
      const role = user.role === 'admin' ? 'admin' : 'user';
      req.user = {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role,
        isAdmin: role === 'admin',
        isGuest: false
      };
      req.sessionId = decoded.jti || null;
      req.authToken = token;
      const userKeys = getUserApiKeysRaw(user.id);
      return runWithLlmContext({ userId: user.id, role, isGuest: false, userKeys }, () => next());
    } else {
      req.user = guestUser;
    }
  } catch (err) {
    req.user = guestUser;
  }
  return runWithLlmContext({ userId: 'default', role: 'user', isGuest: true, userKeys: null }, () => next());
}

module.exports = {
  SESSION_COOKIE_NAME,
  parseCookies,
  hashToken,
  setSessionCookie,
  clearSessionCookie,
  signUserToken,
  createUserSession,
  extractToken,
  isSessionActive,
  revokeSessionByToken,
  revokeAllUserSessions,
  countActiveSessions,
  listActiveSessions,
  authRequired,
  adminRequired,
  optionalAuth,
  JWT_SECRET
};
