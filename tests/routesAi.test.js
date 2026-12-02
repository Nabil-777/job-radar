const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');

describe('Integration: /api/ai routes (Auth Protected)', () => {
  let authToken = '';
  let userId = '';

  before(async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: `ai_test_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'AI Test Engineer'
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

  it('POST /api/ai/pitch - rejects unauthenticated request with 401 AUTH_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/ai/pitch')
      .send({ jobTitle: 'Backend Engineer', company: 'TestCorp' });

    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });

  it('POST /api/ai/tailored-cv - rejects unauthenticated request with 401 AUTH_REQUIRED', async () => {
    const res = await request(app)
      .post('/api/ai/tailored-cv')
      .send({ jobTitle: 'Backend Engineer', company: 'TestCorp' });

    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.code, 'AUTH_REQUIRED');
  });

  it('POST /api/ai/pitch - generates tailored cover letter pitch for target job', async () => {
    const res = await request(app)
      .post('/api/ai/pitch')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        jobTitle: 'Senior Cloud Engineer',
        company: 'CloudAtlas Maroc',
        location: 'Casablanca',
        language: 'English',
        customNotes: 'Passionate about Kubernetes and AWS architecture'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.coverLetter);
    assert.ok(res.body.pitch);
    assert.ok(res.body.coverLetter.includes('CloudAtlas Maroc'));
  });

  it('POST /api/ai/pitch - supports format=linkedin returning concise note', async () => {
    const res = await request(app)
      .post('/api/ai/pitch')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        jobTitle: 'Backend Engineer',
        company: 'Fintech Solutions',
        format: 'linkedin',
        language: 'English'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.pitch);
    assert.equal(res.body.pitch, res.body.linkedinNote);
  });

  it('POST /api/ai/tailored-cv - generates ATS-optimized resume for job with frontend cv payload', async () => {
    const res = await request(app)
      .post('/api/ai/tailored-cv')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        jobTitle: 'Fullstack JavaScript Developer',
        company: 'Acme Software',
        templateId: 'modern',
        language: 'English'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.tailoredResumeJson);
    assert.ok(res.body.renderedHtml);
    assert.ok(res.body.cv);
    assert.ok(res.body.cv.personalInfo);
    assert.ok(res.body.cv.skills);
    assert.ok(res.body.html);
  });

  it('POST /api/ai/tailored-cv - generates ATS-optimized resume for job', async () => {
    const res = await request(app)
      .post('/api/ai/tailored-cv')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        job: {
          title: 'Fullstack JavaScript Developer',
          company: 'Acme Software',
          location: 'Rabat, Morocco',
          description: 'Looking for a React and Node.js developer'
        },
        template: 'jake-ats',
        language: 'English'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.tailoredResumeJson);
    assert.ok(res.body.renderedHtml);
    assert.ok(res.body.atsAnalysis);
  });

  it('POST /api/ai/cover-letter - backwards compatibility endpoint generates letter', async () => {
    const res = await request(app)
      .post('/api/ai/cover-letter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        jobTitle: 'DevOps Intern',
        company: 'Tech Maroc',
        location: 'Rabat'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.coverLetter);
  });

  it('POST /api/ai/cover-letter - rejects missing jobTitle or company with 400', async () => {
    const res = await request(app)
      .post('/api/ai/cover-letter')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        jobTitle: 'DevOps Intern'
        // company missing
      });

    assert.equal(res.status, 400);
    assert.equal(res.body.success, false);
  });

  it('POST /api/ai/suggest-project - generates a targeted fitting project for the opportunity', async () => {
    const res = await request(app)
      .post('/api/ai/suggest-project')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        job: {
          title: 'Cloud & Kubernetes Engineer',
          company: 'Atlas Cloud',
          description: 'Need Kubernetes, Terraform, and GraphQL experience.'
        },
        missingKeywords: ['Kubernetes', 'Terraform', 'GraphQL'],
        language: 'en'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(res.body.project && res.body.project.name);
    assert.ok(Array.isArray(res.body.project.technologies));
    assert.ok(Array.isArray(res.body.project.bullets) && res.body.project.bullets.length >= 2);
  });
});
