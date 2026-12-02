const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { db } = require('../db/database');
const {
  createUserSession,
  setSessionCookie,
  clearSessionCookie,
  extractToken,
  revokeSessionByToken,
  revokeAllUserSessions,
  countActiveSessions,
  listActiveSessions,
  authRequired
} = require('../middleware/auth.middleware');
const {
  SUPPORTED_PROVIDERS,
  getUserApiKeysStatus,
  saveUserApiKeys,
  clearUserApiKeyProvider
} = require('../services/userApiKeysService');
const { getServerConfiguredProviders, isSafeCustomBaseUrl } = require('../services/llmClient');

const router = express.Router();

const signupSchema = z.object({
  email: z.string().email('Please enter a valid email address').transform(v => v.trim().toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters long'),
  fullName: z.string().optional(),
  name: z.string().optional()
}).superRefine((data, ctx) => {
  const rawName = data.fullName !== undefined ? data.fullName : data.name;
  const finalName = (rawName !== undefined ? rawName : 'JobRadar User').trim();
  if (finalName.length < 2) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fullName'],
      message: 'Full name must be at least 2 characters'
    });
  }
}).transform(data => {
  const rawName = data.fullName !== undefined ? data.fullName : data.name;
  return {
    email: data.email,
    password: data.password,
    fullName: (rawName !== undefined ? rawName : 'JobRadar User').trim()
  };
});

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address').transform(v => v.trim().toLowerCase()),
  password: z.string().min(1, 'Password is required')
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters long')
});

// POST /api/auth/signup
router.post('/signup', async (req, res) => {
  try {
    const parseResult = signupSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        success: false,
        error: parseResult.error.issues[0]?.message || 'Invalid registration data'
      });
    }

    const { email, password, fullName } = parseResult.data;

    // Check if email already registered
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({
        success: false,
        error: 'An account with this email address already exists. Please sign in.'
      });
    }

    // Hash password with bcrypt (10 salt rounds)
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    const userId = 'usr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const nowIso = new Date().toISOString();

    // Insert user + starter profile into SQLite inside an atomic transaction
    // Always enforce role = 'user' on signup unless email matches the configured owner ADMIN_EMAIL
    const ownerAdminEmail = String(process.env.ADMIN_EMAIL || 'nabilbaghoughi3@gmail.com').trim().toLowerCase();
    const assignedRole = email === ownerAdminEmail ? 'admin' : 'user';
    const createUserAndProfile = db.transaction(() => {
      db.prepare(`
        INSERT INTO users (id, email, password_hash, full_name, role, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(userId, email, passwordHash, fullName, assignedRole, nowIso, nowIso);

      db.prepare(`
        INSERT OR REPLACE INTO user_profile (id, user_id, full_name, email, location, skills_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        userId,
        fullName,
        email,
        'Morocco',
        JSON.stringify(['JavaScript', 'Python', 'React', 'Node.js', 'SQL', 'Docker']),
        nowIso
      );
    });
    createUserAndProfile();

    const userPayload = {
      id: userId,
      email,
      fullName,
      role: assignedRole
    };

    const { token } = createUserSession(userPayload, req);
    setSessionCookie(res, token);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      token,
      user: userPayload
    });
  } catch (err) {
    console.error('[Auth Signup Error]:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to create account. Please try again.'
    });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const parseResult = loginSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        success: false,
        error: parseResult.error.issues[0]?.message || 'Invalid credentials'
      });
    }

    const { email, password } = parseResult.data;

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password.'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password.'
      });
    }

    const userRole = user.role === 'admin' ? 'admin' : 'user';
    const userPayload = {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: userRole
    };

    const { token } = createUserSession(userPayload, req);
    setSessionCookie(res, token);

    return res.json({
      success: true,
      token,
      user: userPayload
    });
  } catch (err) {
    console.error('[Auth Login Error]:', err);
    return res.status(500).json({
      success: false,
      error: 'Sign in failed. Please try again.'
    });
  }
});

// GET /api/auth/me
router.get('/me', authRequired, (req, res) => {
  try {
    const profile = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(req.user.id, req.user.id);
    const activeSessionsCount = countActiveSessions(req.user.id);
    const sessions = listActiveSessions(req.user.id, req.sessionId);
    const apiKeyStatus = getUserApiKeysStatus(req.user.id, req.user.role, getServerConfiguredProviders());

    return res.json({
      success: true,
      user: {
        id: req.user.id,
        email: req.user.email,
        fullName: req.user.fullName,
        role: req.user.role
      },
      profile: profile || null,
      activeSessionsCount,
      sessions,
      apiKeyStatus
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/demo (Instant Quick 1-Click Guest / Test Account)
router.post('/demo', async (req, res) => {
  try {
    const demoEmail = 'demo@jobradar.local';
    let user = db.prepare('SELECT * FROM users WHERE email = ?').get(demoEmail);

    if (!user) {
      const passwordHash = await bcrypt.hash('JobRadar2026!', 10);
      const userId = 'usr_demo_account';
      const now = new Date().toISOString();

      const createDemoUserAndProfile = db.transaction(() => {
        db.prepare(`
          INSERT INTO users (id, email, password_hash, full_name, role, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'user', ?, ?)
        `).run(userId, demoEmail, passwordHash, 'Demo Engineer', now, now);

        db.prepare(`
          INSERT OR REPLACE INTO user_profile (id, user_id, full_name, email, location, title, skills_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          userId,
          userId,
          'Demo Engineer',
          demoEmail,
          'Casablanca, Morocco',
          'Full-Stack & AI Engineer',
          JSON.stringify(['React', 'Node.js', 'Python', 'FastAPI', 'Docker', 'PostgreSQL', 'Git']),
          now
        );
      });
      createDemoUserAndProfile();

      user = { id: userId, email: demoEmail, full_name: 'Demo Engineer', role: 'user' };
    }

    const demoRole = user.role === 'admin' ? 'admin' : 'user';
    const userPayload = { id: user.id, email: user.email, fullName: user.full_name, role: demoRole };
    const { token } = createUserSession(userPayload, req);
    setSessionCookie(res, token);

    return res.json({
      success: true,
      token,
      user: userPayload
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/logout (Server-side session revocation + cookie clear)
router.post('/logout', (req, res) => {
  const token = extractToken(req);
  const revoked = token ? revokeSessionByToken(token) : false;
  clearSessionCookie(res);
  res.json({
    success: true,
    revoked,
    message: 'Logged out successfully'
  });
});

// POST /api/auth/logout-all (Revoke every active session for this account)
router.post('/logout-all', authRequired, (req, res) => {
  try {
    const revokedCount = revokeAllUserSessions(req.user.id);
    clearSessionCookie(res);
    return res.json({
      success: true,
      revokedCount,
      message: 'Signed out from all devices successfully'
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/auth/change-password
router.post('/change-password', authRequired, async (req, res) => {
  try {
    const parseResult = changePasswordSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        success: false,
        error: parseResult.error.issues[0]?.message || 'Invalid password input'
      });
    }

    const { currentPassword, newPassword } = parseResult.data;
    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        error: 'New password must be different from your current password.'
      });
    }

    const user = db.prepare('SELECT id, password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'Account not found.' });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        error: 'Current password is incorrect.'
      });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    const nowIso = new Date().toISOString();
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(newHash, nowIso, req.user.id);

    // Revoke all OTHER active sessions while keeping the current session alive
    const revokedOtherSessions = revokeAllUserSessions(req.user.id, req.sessionId);

    return res.json({
      success: true,
      revokedOtherSessions,
      message: 'Password updated successfully'
    });
  } catch (err) {
    console.error('[Change Password Error]:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to update password. Please try again.'
    });
  }
});

const apiKeysUpdateSchema = z.object({
  geminiApiKey: z.string().max(256).optional(),
  geminiModel: z.string().max(120).optional(),
  groqApiKey: z.string().max(256).optional(),
  groqModel: z.string().max(120).optional(),
  openaiApiKey: z.string().max(256).optional(),
  openaiModel: z.string().max(120).optional(),
  customApiKey: z.string().max(256).optional(),
  customBaseUrl: z.string().max(300).optional(),
  customModel: z.string().max(120).optional()
});

// GET /api/auth/api-keys (Masked per-user BYOK status — never exposes raw keys or server keys)
router.get('/api-keys', authRequired, (req, res) => {
  try {
    const status = getUserApiKeysStatus(req.user.id, req.user.role, getServerConfiguredProviders());
    return res.json({ success: true, ...status });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/auth/api-keys (Save/update encrypted per-user BYOK keys)
router.put('/api-keys', authRequired, (req, res) => {
  try {
    const parsed = apiKeysUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues[0]?.message || 'Invalid API key configuration'
      });
    }

    const data = parsed.data;
    if (data.customBaseUrl && data.customBaseUrl.trim()) {
      const allowLocal = req.user.role === 'admin';
      if (!isSafeCustomBaseUrl(data.customBaseUrl, allowLocal)) {
        return res.status(400).json({
          success: false,
          error: 'Custom base URL must be a valid public HTTPS endpoint.'
        });
      }
    }

    saveUserApiKeys(req.user.id, data);
    const status = getUserApiKeysStatus(req.user.id, req.user.role, getServerConfiguredProviders());
    return res.json({
      success: true,
      message: 'API keys saved securely (AES-256-GCM encrypted).',
      ...status
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/auth/api-keys/:provider (Clear a single user API key)
router.delete('/api-keys/:provider', authRequired, (req, res) => {
  try {
    const provider = String(req.params.provider || '').trim().toLowerCase();
    if (!SUPPORTED_PROVIDERS.includes(provider)) {
      return res.status(400).json({
        success: false,
        error: `Unsupported provider. Expected one of: ${SUPPORTED_PROVIDERS.join(', ')}`
      });
    }
    clearUserApiKeyProvider(req.user.id, provider);
    const status = getUserApiKeysStatus(req.user.id, req.user.role, getServerConfiguredProviders());
    return res.json({
      success: true,
      message: `Removed ${provider} API key.`,
      ...status
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
