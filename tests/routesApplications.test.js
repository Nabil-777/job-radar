const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');

describe('Integration: /api/applications routes (Auth Protected & Isolated)', () => {
  let authToken = '';
  let userId = '';
  let otherToken = '';
  let otherUserId = '';
  let createdAppId = '';

  before(async () => {
    const ts = Date.now();
    const resA = await request(app)
      .post('/api/auth/signup')
      .send({ email: `apps_a_${ts}@example.com`, password: 'Password123!', fullName: 'Apps User A' });
    assert.equal(resA.status, 201);
    authToken = resA.body.token;
    userId = resA.body.user.id;

    const resB = await request(app)
      .post('/api/auth/signup')
      .send({ email: `apps_b_${ts}@example.com`, password: 'Password123!', fullName: 'Apps User B' });
    assert.equal(resB.status, 201);
    otherToken = resB.body.token;
    otherUserId = resB.body.user.id;
  });

  after(() => {
    for (const uid of [userId, otherUserId]) {
      if (!uid) continue;
      db.prepare('DELETE FROM applications WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM user_profile WHERE user_id = ? OR id = ?').run(uid, uid);
      db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    }
  });

  it('GET /api/applications - rejects unauthenticated request with 401 AUTH_REQUIRED', async () => {
    const res = await request(app).get('/api/applications');
    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });

  it('GET /api/applications - returns list of applications for authenticated user', async () => {
    const res = await request(app)
      .get('/api/applications')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.applications));
  });

  it('POST /api/applications - successfully creates new application', async () => {
    const newApp = {
      title: 'Fullstack Node Developer',
      company: 'AppTest Tech Corp',
      location: 'Casablanca, Morocco',
      url: 'https://example.com/apply/123',
      source: 'Direct Portal',
      status: 'Applied',
      notes: 'Sent tailored resume and cover letter'
    };

    const res = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${authToken}`)
      .send(newApp);

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.ok(res.body.application.id);
    assert.equal(res.body.application.company, 'AppTest Tech Corp');
    assert.equal(res.body.application.status, 'Applied');
    createdAppId = res.body.application.id;
  });

  it('Multi-tenant isolation - another user cannot view or delete User A application', async () => {
    const listB = await request(app)
      .get('/api/applications')
      .set('Authorization', `Bearer ${otherToken}`);
    assert.equal(listB.status, 200);
    assert.equal(listB.body.applications.some(a => a.id === createdAppId), false);

    const delB = await request(app)
      .delete(`/api/applications/${createdAppId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    assert.equal(delB.status, 404);
  });

  it('POST /api/applications - rejects invalid application without company (400)', async () => {
    const res = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        title: 'Developer without company'
      });

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });

  it('PATCH /api/applications/:id - updates application status and notes', async () => {
    const res = await request(app)
      .patch(`/api/applications/${createdAppId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        status: 'Interview',
        notes: 'Technical screen scheduled for Thursday'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.application.status, 'Interview');
    assert.equal(res.body.application.notes, 'Technical screen scheduled for Thursday');
  });

  it('PATCH /api/applications/:id - returns 404 for non-existent application', async () => {
    const res = await request(app)
      .patch('/api/applications/non_existent_id_999999')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'Rejected' });

    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
  });

  it('GET /api/applications/export/csv - exports applications as CSV format', async () => {
    const res = await request(app)
      .get('/api/applications/export/csv')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(res.status, 200);
    assert.ok(res.headers['content-type'].includes('text/csv'));
    assert.ok(res.text.includes('Company,Job Title,Location'));
    assert.ok(res.text.includes('AppTest Tech Corp'));
  });

  it('POST /api/applications - accepts role and stage from frontend', async () => {
    const frontendPayload = {
      role: 'Frontend Svelte Engineer',
      company: 'Rabat Tech Lab',
      location: 'Rabat, Morocco',
      stage: 'saved'
    };

    const res = await request(app)
      .post('/api/applications')
      .set('Authorization', `Bearer ${authToken}`)
      .send(frontendPayload);

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.application.title, 'Frontend Svelte Engineer');
    assert.equal(res.body.application.status, 'Saved');
  });

  it('PUT /api/applications/:id/stage - updates stage from Kanban board', async () => {
    const res = await request(app)
      .put(`/api/applications/${createdAppId}/stage`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ stage: 'interview' });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.application.status, 'Interview');
    assert.equal(res.body.application.stage, 'interview');
  });

  it('DELETE /api/applications/:id - deletes application', async () => {
    const res = await request(app)
      .delete(`/api/applications/${createdAppId}`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
  });

  it('DELETE /api/applications/:id - returns 404 when deleting non-existent application', async () => {
    const res = await request(app)
      .delete('/api/applications/non_existent_id_999999')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
  });
});
