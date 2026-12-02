const express = require('express');
const { z } = require('zod');
const { db } = require('../db/database');
const { authRequired, adminRequired, revokeAllUserSessions } = require('../middleware/auth.middleware');
const { getServerConfiguredProviders } = require('../services/llmClient');
const { getUserApiKeysRaw, listConfiguredUserProviders } = require('../services/userApiKeysService');
const { scraperHealthService } = require('../services/scraperHealthService');

const router = express.Router();

// Every single route under /api/admin requires authenticated Admin role
router.use(authRequired, adminRequired);

const roleUpdateSchema = z.object({
  role: z.enum(['admin', 'user'])
});

// GET /api/admin/overview
router.get('/overview', (req, res) => {
  try {
    const nowIso = new Date().toISOString();
    const userStats = db.prepare(`
      SELECT
        COUNT(*) AS totalUsers,
        SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS adminCount,
        SUM(CASE WHEN role != 'admin' THEN 1 ELSE 0 END) AS regularUsersCount
      FROM users
    `).get();

    const activeSessionsRow = db.prepare(`
      SELECT COUNT(*) AS count
      FROM user_sessions
      WHERE revoked_at IS NULL AND expires_at > ?
    `).get(nowIso);

    const appsStats = db.prepare(`
      SELECT
        COUNT(*) AS totalApplications,
        SUM(CASE WHEN lower(status) = 'applied' THEN 1 ELSE 0 END) AS appliedCount,
        SUM(CASE WHEN lower(status) = 'saved' THEN 1 ELSE 0 END) AS savedCount,
        SUM(CASE WHEN lower(status) = 'interview' THEN 1 ELSE 0 END) AS interviewCount
      FROM applications
    `).get();

    const jobsRow = db.prepare('SELECT COUNT(*) AS count FROM jobs').get();
    const keyRows = db.prepare('SELECT user_id FROM user_api_keys').all();
    let byokUsersCount = 0;
    for (const kr of keyRows) {
      const raw = getUserApiKeysRaw(kr.user_id);
      if (listConfiguredUserProviders(raw).length > 0) byokUsersCount++;
    }

    const recentUsers = db.prepare(`
      SELECT id, email, full_name, role, created_at
      FROM users
      ORDER BY created_at DESC
      LIMIT 6
    `).all().map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      role: u.role === 'admin' ? 'admin' : 'user',
      createdAt: u.created_at
    }));

    return res.json({
      success: true,
      stats: {
        totalUsers: userStats?.totalUsers || 0,
        adminCount: userStats?.adminCount || 0,
        regularUsersCount: userStats?.regularUsersCount || 0,
        activeSessions: activeSessionsRow?.count || 0,
        byokUsersCount,
        totalJobs: jobsRow?.count || 0,
        totalApplications: appsStats?.totalApplications || 0,
        appliedCount: appsStats?.appliedCount || 0,
        savedCount: appsStats?.savedCount || 0,
        interviewCount: appsStats?.interviewCount || 0
      },
      serverAi: {
        providers: getServerConfiguredProviders(),
        isolationMode: 'admin-only-server-keys'
      },
      scrapers: scraperHealthService.getHealthMatrix(),
      recentUsers,
      uptimeSeconds: Math.floor(process.uptime())
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/admin/users
router.get('/users', (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const roleFilter = String(req.query.role || 'all').trim().toLowerCase();
    const nowIso = new Date().toISOString();

    const rows = db.prepare(`
      SELECT
        u.id,
        u.email,
        u.full_name,
        u.role,
        u.created_at,
        u.updated_at,
        (SELECT COUNT(*) FROM applications a WHERE a.user_id = u.id) AS applications_count,
        (SELECT COUNT(*) FROM user_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions_count,
        (SELECT CASE WHEN length(COALESCE(p.raw_cv_text, '')) > 80 OR length(COALESCE(p.structured_cv_json, '')) > 80 THEN 1 ELSE 0 END FROM user_profile p WHERE p.user_id = u.id OR p.id = u.id LIMIT 1) AS has_cv
      FROM users u
      ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at DESC
    `).all(nowIso);

    const users = rows
      .map((u) => {
        const rawKeys = getUserApiKeysRaw(u.id);
        const ownProviders = listConfiguredUserProviders(rawKeys);
        const role = u.role === 'admin' ? 'admin' : 'user';
        return {
          id: u.id,
          email: u.email,
          fullName: u.full_name,
          role,
          createdAt: u.created_at,
          updatedAt: u.updated_at,
          applicationsCount: u.applications_count || 0,
          activeSessionsCount: u.active_sessions_count || 0,
          hasCv: Boolean(u.has_cv),
          hasOwnApiKeys: ownProviders.length > 0,
          ownProviders,
          isSelf: u.id === req.user.id
        };
      })
      .filter((u) => {
        if (roleFilter === 'admin' && u.role !== 'admin') return false;
        if (roleFilter === 'user' && u.role !== 'user') return false;
        if (roleFilter === 'byok' && !u.hasOwnApiKeys) return false;
        if (q) {
          const hay = `${u.email} ${u.fullName} ${u.id}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

    return res.json({
      success: true,
      total: users.length,
      users
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/admin/users/:id/role
router.patch('/users/:id/role', (req, res) => {
  try {
    const targetId = String(req.params.id || '').trim();
    const parsed = roleUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'Role must be "admin" or "user".' });
    }
    if (targetId === req.user.id && parsed.data.role !== 'admin') {
      return res.status(400).json({
        success: false,
        error: 'You cannot demote your own admin account.'
      });
    }

    const existing = db.prepare('SELECT id, email, full_name, role FROM users WHERE id = ?').get(targetId);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(parsed.data.role, nowIso, targetId);

    return res.json({
      success: true,
      message: `Updated ${existing.email} role to ${parsed.data.role}.`,
      user: {
        id: existing.id,
        email: existing.email,
        fullName: existing.full_name,
        role: parsed.data.role
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/admin/users/:id/revoke-sessions
router.post('/users/:id/revoke-sessions', (req, res) => {
  try {
    const targetId = String(req.params.id || '').trim();
    const existing = db.prepare('SELECT id, email FROM users WHERE id = ?').get(targetId);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }
    const exceptSession = targetId === req.user.id ? req.sessionId : null;
    const revokedCount = revokeAllUserSessions(targetId, exceptSession);
    return res.json({
      success: true,
      revokedCount,
      message: `Revoked ${revokedCount} active session(s) for ${existing.email}.`
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/admin/users/:id
router.delete('/users/:id', (req, res) => {
  try {
    const targetId = String(req.params.id || '').trim();
    if (targetId === req.user.id) {
      return res.status(400).json({
        success: false,
        error: 'You cannot delete your own active admin account.'
      });
    }
    const existing = db.prepare('SELECT id, email FROM users WHERE id = ?').get(targetId);
    if (!existing) {
      return res.status(404).json({ success: false, error: 'User not found.' });
    }

    const purgeUser = db.transaction(() => {
      db.prepare('DELETE FROM applications WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM user_profile WHERE user_id = ? OR id = ?').run(targetId, targetId);
      db.prepare('DELETE FROM user_api_keys WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM freelance_accounts WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM freelance_alert_settings WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM freelance_proposals WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM freelance_ingested_leads WHERE user_id = ?').run(targetId);
      db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    });
    purgeUser();

    return res.json({
      success: true,
      message: `Deleted user ${existing.email} and associated records.`
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
