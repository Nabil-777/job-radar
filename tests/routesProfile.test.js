const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');

describe('Integration: /api/profile routes (Auth Protected)', () => {
  let authToken = '';
  let userId = '';

  before(async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: `profile_test_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Profile Test User'
      });
    assert.equal(res.status, 201);
    authToken = res.body.token;
    userId = res.body.user.id;
  });

  after(() => {
    if (userId) {
      db.prepare('DELETE FROM user_profile WHERE user_id = ? OR id = ?').run(userId, userId);
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    }
  });

  it('GET /api/profile - rejects unauthenticated request with 401 AUTH_REQUIRED', async () => {
    const res = await request(app).get('/api/profile');
    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });

  it('GET /api/profile - returns current authenticated candidate profile', async () => {
    const res = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.profile);
    assert.ok('skills' in res.body.profile);
  });

  it('POST /api/profile - updates user profile information', async () => {
    const res = await request(app)
      .post('/api/profile')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        fullName: 'Nabil Developer',
        title: 'Senior Fullstack Engineer',
        location: 'Casablanca, Morocco',
        skills: ['Node.js', 'React', 'TypeScript', 'Docker', 'PostgreSQL'],
        educationSummary: 'Master Degree in Computer Science'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const getRes = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.profile.fullName, 'Nabil Developer');
    assert.equal(getRes.body.profile.title, 'Senior Fullstack Engineer');
    assert.ok(getRes.body.profile.skills.includes('TypeScript'));
  });

  it('POST /api/profile/upload-cv - returns 400 when no file is uploaded', async () => {
    const res = await request(app)
      .post('/api/profile/upload-cv')
      .set('Authorization', `Bearer ${authToken}`);

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });

  it('POST /api/profile/upload-cv - rejects invalid or empty buffer', async () => {
    const res = await request(app)
      .post('/api/profile/upload-cv')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('cv', Buffer.from('fake pdf data'), 'cv.pdf');

    // Should return 422 for scanned/corrupted or 500 error handled gracefully
    assert.ok([422, 500].includes(res.status));
    assert.equal(res.body.success, false);
  });

  it('POST /api/profile/upload-cv - parses valid PDF file and extracts skills', async () => {
    const validPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n5 0 obj\n<< /Length 120 >>\nstream\nBT\n/F1 18 Tf\n50 700 Td\n(Nabil Developer - Software Engineer) Tj\n0 -30 Td\n(Skills: React, Node.js, TypeScript, Docker, PostgreSQL) Tj\nET\nendstream\nendobj\nxref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n0000000261 00000 n \n0000000339 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n509\n%%EOF\n"
    );

    const res = await request(app)
      .post('/api/profile/upload-cv')
      .set('Authorization', `Bearer ${authToken}`)
      .attach('cv', validPdf, 'resume.pdf');

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.structuredCv);
    assert.ok(Array.isArray(res.body.skills));
    assert.ok(res.body.skills.length > 0);
  });
});
