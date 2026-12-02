const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');
const {
  runWithLlmContext,
  canUseServerEnvKeys,
  getConfiguredProviders,
  isSafeCustomBaseUrl
} = require('../src/services/llmClient');
const { getUserApiKeysRaw } = require('../src/services/userApiKeysService');

describe('Admin RBAC, Admin Dashboard & Strict BYOK API Key Isolation', () => {
  const ts = Date.now();
  const regularEmail = `regular_byok_${ts}@example.com`;
  const tempAdminEmail = `temp_admin_${ts}@example.com`;
  const victimEmail = `victim_byok_${ts}@example.com`;
  const password = 'StrongPassword123!';

  let regularToken = '';
  let regularUserId = '';
  let adminToken = '';
  let adminUserId = '';
  let victimUserId = '';

  after(() => {
    const ids = [regularUserId, adminUserId, victimUserId].filter(Boolean);
    for (const id of ids) {
      db.prepare('DELETE FROM user_api_keys WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM applications WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM user_profile WHERE user_id = ? OR id = ?').run(id, id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    }
  });

  it('auto-promotes owner account (nabilbaghoughi3@gmail.com) to admin if present in DB', () => {
    const ownerEmail = String(process.env.ADMIN_EMAIL || 'nabilbaghoughi3@gmail.com').trim().toLowerCase();
    const row = db.prepare('SELECT id, email, role FROM users WHERE lower(email) = ?').get(ownerEmail);
    if (row) {
      assert.equal(row.role, 'admin');
    }
  });

  it('POST /api/auth/signup always forces role=user even if client attempts role=admin escalation', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: regularEmail,
        password,
        fullName: 'Regular New User',
        role: 'admin'
      });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.user.role, 'user');
    regularToken = res.body.token;
    regularUserId = res.body.user.id;
  });

  it('regular users are strictly blocked (403 ADMIN_REQUIRED) from all /api/admin endpoints', async () => {
    const [overviewRes, usersRes, roleRes, delRes] = await Promise.all([
      request(app).get('/api/admin/overview').set('Authorization', `Bearer ${regularToken}`),
      request(app).get('/api/admin/users').set('Authorization', `Bearer ${regularToken}`),
      request(app)
        .patch(`/api/admin/users/${regularUserId}/role`)
        .set('Authorization', `Bearer ${regularToken}`)
        .send({ role: 'admin' }),
      request(app)
        .delete(`/api/admin/users/${regularUserId}`)
        .set('Authorization', `Bearer ${regularToken}`)
    ]);

    for (const r of [overviewRes, usersRes, roleRes, delRes]) {
      assert.equal(r.status, 403);
      assert.equal(r.body.code, 'ADMIN_REQUIRED');
    }
  });

  it('unauthenticated requests to /api/admin/overview return 401', async () => {
    const res = await request(app).get('/api/admin/overview');
    assert.equal(res.status, 401);
  });

  it('BYOK Vault: regular user has usesServerKeys=false, saves encrypted keys, sees only masked previews, and can remove them', async () => {
    const initial = await request(app)
      .get('/api/auth/api-keys')
      .set('Authorization', `Bearer ${regularToken}`);
    assert.equal(initial.status, 200);
    assert.equal(initial.body.usesServerKeys, false);
    assert.equal(initial.body.requiresPersonalKey, true);
    assert.deepEqual(initial.body.userProviders, []);

    const rawGemini = 'AIzaSyFakePersonalUserKey99999999999';
    const rawGroq = 'gsk_fakePersonalGroqKey1234567890abcdef';
    const saveRes = await request(app)
      .put('/api/auth/api-keys')
      .set('Authorization', `Bearer ${regularToken}`)
      .send({
        geminiApiKey: rawGemini,
        geminiModel: 'gemini-2.5-flash',
        groqApiKey: rawGroq
      });

    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.body.success, true);
    assert.equal(saveRes.body.usesServerKeys, false);
    assert.equal(saveRes.body.requiresPersonalKey, false);
    assert.deepEqual(saveRes.body.userProviders, ['gemini', 'groq']);

    const serialized = JSON.stringify(saveRes.body);
    assert.ok(!serialized.includes(rawGemini), 'Raw Gemini key must never appear in response');
    assert.ok(!serialized.includes(rawGroq), 'Raw Groq key must never appear in response');
    assert.ok(saveRes.body.providers.gemini.masked.length > 0);
    assert.equal(saveRes.body.providers.gemini.configured, true);

    const dbRow = db.prepare('SELECT gemini_api_key_enc, groq_api_key_enc FROM user_api_keys WHERE user_id = ?').get(regularUserId);
    assert.ok(dbRow.gemini_api_key_enc && dbRow.gemini_api_key_enc !== rawGemini);
    assert.ok(dbRow.groq_api_key_enc && dbRow.groq_api_key_enc !== rawGroq);

    const rawDecrypted = getUserApiKeysRaw(regularUserId);
    assert.equal(rawDecrypted.geminiApiKey, rawGemini);
    assert.equal(rawDecrypted.groqApiKey, rawGroq);

    const delRes = await request(app)
      .delete('/api/auth/api-keys/groq')
      .set('Authorization', `Bearer ${regularToken}`);
    assert.equal(delRes.status, 200);
    assert.deepEqual(delRes.body.userProviders, ['gemini']);
  });

  it('BYOK Vault: rejects unsafe localhost / private IP customBaseUrl for non-admin users (SSRF protection)', async () => {
    assert.equal(isSafeCustomBaseUrl('http://127.0.0.1:11434/v1', false), false);
    assert.equal(isSafeCustomBaseUrl('http://localhost:8080/v1', false), false);
    assert.equal(isSafeCustomBaseUrl('https://169.254.169.254/latest/meta-data', false), false);
    assert.equal(isSafeCustomBaseUrl('https://openrouter.ai/api/v1', false), true);

    const badRes = await request(app)
      .put('/api/auth/api-keys')
      .set('Authorization', `Bearer ${regularToken}`)
      .send({
        customBaseUrl: 'http://127.0.0.1:11434/v1',
        customApiKey: 'sk-local-secret'
      });
    assert.equal(badRes.status, 400);
  });

  it('LLM Context Isolation: regular users NEVER inherit server .env keys, while admins do', () => {
    const prevLive = process.env.JOBRADAR_LIVE_AI_TESTS;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGroq = process.env.GROQ_API_KEY;
    const prevMwapi = process.env.MWAPI_API_KEY;

    try {
      process.env.JOBRADAR_LIVE_AI_TESTS = '1';
      process.env.GEMINI_API_KEY = 'AIzaSyServerAdminOnlySecretKey12345';
      process.env.GROQ_API_KEY = 'gsk_ServerAdminOnlySecretKey12345';
      delete process.env.MWAPI_API_KEY;

      runWithLlmContext({ userId: regularUserId, role: 'user', isGuest: false, userKeys: null }, () => {
        assert.equal(canUseServerEnvKeys(), false);
        assert.deepEqual(getConfiguredProviders(), []);
      });

      runWithLlmContext({ userId: null, role: 'guest', isGuest: true, userKeys: null }, () => {
        assert.equal(canUseServerEnvKeys(), false);
        assert.deepEqual(getConfiguredProviders(), []);
      });

      runWithLlmContext({
        userId: regularUserId,
        role: 'user',
        isGuest: false,
        userKeys: { openaiApiKey: 'sk-user-own-key-99999999' }
      }, () => {
        assert.equal(canUseServerEnvKeys(), false);
        assert.deepEqual(getConfiguredProviders(), ['openai']);
      });

      runWithLlmContext({ userId: 'admin_1', role: 'admin', isGuest: false, userKeys: null }, () => {
        assert.equal(canUseServerEnvKeys(), true);
        const providers = getConfiguredProviders();
        assert.ok(providers.includes('gemini'));
        assert.ok(providers.includes('groq'));
      });
    } finally {
      if (prevLive === undefined) delete process.env.JOBRADAR_LIVE_AI_TESTS;
      else process.env.JOBRADAR_LIVE_AI_TESTS = prevLive;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevGroq;
      if (prevMwapi === undefined) delete process.env.MWAPI_API_KEY;
      else process.env.MWAPI_API_KEY = prevMwapi;
    }
  });

  it('Admin Dashboard API: admin can view overview, list users, promote/demote, revoke sessions, delete users, and cannot self-demote/self-delete', async () => {
    const adminSignup = await request(app)
      .post('/api/auth/signup')
      .send({ email: tempAdminEmail, password, fullName: 'Temp Admin' });
    assert.equal(adminSignup.status, 201);
    adminUserId = adminSignup.body.user.id;
    adminToken = adminSignup.body.token;
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(adminUserId);

    const victimSignup = await request(app)
      .post('/api/auth/signup')
      .send({ email: victimEmail, password, fullName: 'Victim User' });
    assert.equal(victimSignup.status, 201);
    victimUserId = victimSignup.body.user.id;
    const victimToken = victimSignup.body.token;

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.role, 'admin');
    assert.equal(meRes.body.apiKeyStatus.usesServerKeys, true);

    const overviewRes = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.body.success, true);
    assert.equal(overviewRes.body.serverAi.isolationMode, 'admin-only-server-keys');
    assert.ok(overviewRes.body.stats.totalUsers >= 2);

    const usersRes = await request(app)
      .get(`/api/admin/users?q=${encodeURIComponent(regularEmail)}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(usersRes.status, 200);
    assert.equal(usersRes.body.users.length, 1);
    assert.equal(usersRes.body.users[0].email, regularEmail);
    assert.deepEqual(usersRes.body.users[0].ownProviders, ['gemini']);

    const selfDemote = await request(app)
      .patch(`/api/admin/users/${adminUserId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'user' });
    assert.equal(selfDemote.status, 400);

    const selfDelete = await request(app)
      .delete(`/api/admin/users/${adminUserId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(selfDelete.status, 400);

    const promoteRes = await request(app)
      .patch(`/api/admin/users/${victimUserId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'admin' });
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.body.user.role, 'admin');

    const demoteRes = await request(app)
      .patch(`/api/admin/users/${victimUserId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'user' });
    assert.equal(demoteRes.status, 200);
    assert.equal(demoteRes.body.user.role, 'user');

    const revokeRes = await request(app)
      .post(`/api/admin/users/${victimUserId}/revoke-sessions`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(revokeRes.status, 200);

    const victimAfterRevoke = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${victimToken}`);
    assert.equal(victimAfterRevoke.status, 401);

    const deleteRes = await request(app)
      .delete(`/api/admin/users/${victimUserId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.body.success, true);
    const deletedCheck = db.prepare('SELECT id FROM users WHERE id = ?').get(victimUserId);
    assert.equal(deletedCheck, undefined);
    victimUserId = '';
  });
});
