const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');

describe('Integration: /api/auth routes (Cookie + JWT + SQLite Sessions)', () => {
  const testEmail = `test_auth_${Date.now()}@example.com`;
  const testPassword = 'Password123!';
  const updatedPassword = 'NewStrongPassword456!';
  let signupToken = '';
  let signupCookie = '';
  let loginToken = '';
  let createdUserId = '';

  after(() => {
    if (createdUserId) {
      db.prepare('DELETE FROM user_profile WHERE user_id = ? OR id = ?').run(createdUserId, createdUserId);
      db.prepare('DELETE FROM users WHERE id = ?').run(createdUserId);
    }
  });

  it('POST /api/auth/signup - creates new user, returns JWT token, and sets httpOnly jr_session cookie', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: testEmail,
        password: testPassword,
        fullName: 'Test Automation User'
      });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.ok(res.body.token);
    assert.equal(res.body.user.email, testEmail);

    const setCookies = res.headers['set-cookie'] || [];
    const sessionCookie = setCookies.find(c => c.startsWith('jr_session='));
    assert.ok(sessionCookie, 'Must set jr_session cookie');
    assert.match(sessionCookie, /HttpOnly/i, 'Session cookie must be HttpOnly');
    assert.match(sessionCookie, /SameSite=Lax/i, 'Session cookie must be SameSite=Lax');

    signupToken = res.body.token;
    signupCookie = sessionCookie.split(';')[0];
    createdUserId = res.body.user.id;
  });

  it('POST /api/auth/signup - rejects duplicate email with 409', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: testEmail,
        password: testPassword,
        fullName: 'Another Name'
      });

    assert.equal(res.status, 409);
    assert.equal(res.body.success, false);
  });

  it('POST /api/auth/signup - rejects invalid email and short password with 400', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: 'invalid-email',
        password: 'short',
        fullName: ''
      });

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });

  it('POST /api/auth/login - authenticates valid user and issues a second active session', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: testEmail,
        password: testPassword
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.token);
    const setCookies = res.headers['set-cookie'] || [];
    assert.ok(setCookies.some(c => c.startsWith('jr_session=')), 'Login must set jr_session cookie');
    loginToken = res.body.token;
  });

  it('POST /api/auth/login - rejects wrong password with 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({
        email: testEmail,
        password: 'wrongpassword'
      });

    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
  });

  it('GET /api/auth/me - returns user profile & active sessions with valid Bearer token', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${signupToken}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.user.email, testEmail);
    assert.ok(res.body.activeSessionsCount >= 2, 'Should track both signup and login sessions');
    assert.ok(Array.isArray(res.body.sessions));
  });

  it('GET /api/auth/me - authenticates cleanly via httpOnly jr_session cookie without Bearer header', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', signupCookie);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.user.email, testEmail);
  });

  it('GET /api/auth/me - rejects request without token with 401', async () => {
    const res = await request(app)
      .get('/api/auth/me');

    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });

  it('GET /api/auth/me - rejects malformed or invalid token with 401', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid.token.payload');

    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
  });

  it('POST /api/auth/change-password - rejects wrong current password with 401', async () => {
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${loginToken}`)
      .send({
        currentPassword: 'WrongCurrentPassword!',
        newPassword: updatedPassword
      });

    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
  });

  it('POST /api/auth/change-password - updates password and revokes OTHER sessions while keeping current alive', async () => {
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${loginToken}`)
      .send({
        currentPassword: testPassword,
        newPassword: updatedPassword
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.revokedOtherSessions >= 1);

    // Current session stays valid
    const meCurrent = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginToken}`);
    assert.equal(meCurrent.status, 200);

    // Earlier signup session was revoked server-side!
    const meRevoked = await request(app)
      .get('/api/auth/me')
      .set('Cookie', signupCookie);
    assert.equal(meRevoked.status, 401);
    assert.equal(meRevoked.body.code, 'SESSION_REVOKED');
  });

  it('POST /api/auth/logout - revokes active session server-side and rejects token reuse', async () => {
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${loginToken}`);

    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.success, true);
    assert.equal(logoutRes.body.revoked, true);

    // Reusing logged-out token must now fail with 401 SESSION_REVOKED
    const reuseRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginToken}`);
    assert.equal(reuseRes.status, 401);
    assert.equal(reuseRes.body.code, 'SESSION_REVOKED');
  });

  it('POST /api/auth/logout-all - logs in with updated password and revokes all sessions across devices', async () => {
    const s1 = await request(app)
      .post('/api/auth/login')
      .send({ email: testEmail, password: updatedPassword });
    const s2 = await request(app)
      .post('/api/auth/login')
      .send({ email: testEmail, password: updatedPassword });

    assert.equal(s1.status, 200);
    assert.equal(s2.status, 200);

    const logoutAllRes = await request(app)
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${s1.body.token}`);

    assert.equal(logoutAllRes.status, 200);
    assert.equal(logoutAllRes.body.success, true);
    assert.ok(logoutAllRes.body.revokedCount >= 2);

    const checkS1 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${s1.body.token}`);
    const checkS2 = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${s2.body.token}`);
    assert.equal(checkS1.status, 401);
    assert.equal(checkS2.status, 401);
  });

  it('POST /api/auth/demo - returns instant guest demo credentials with cookie', async () => {
    const res = await request(app)
      .post('/api/auth/demo');

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.token);
    const setCookies = res.headers['set-cookie'] || [];
    assert.ok(setCookies.some(c => c.startsWith('jr_session=')));
  });
});
