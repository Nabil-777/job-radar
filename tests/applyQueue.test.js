const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

// Isolated DB: these tests create users, jobs and queue items
const tmpDb = path.join(os.tmpdir(), `jobradar_applyqueue_test_${process.pid}_${Date.now()}.db`);
process.env.DB_PATH = tmpDb;
process.env.NODE_ENV = 'test';

const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');
const {
  extractRecipientEmail,
  splitColdEmail,
  saveSettings,
  getSettings,
  pickCandidateJobs,
  runApplyAgent
} = require('../src/services/applyAgentService');

after(() => {
  try { db.close(); } catch (e) { /* ignore */ }
  for (const f of [tmpDb, `${tmpDb}-wal`, `${tmpDb}-shm`]) { try { fs.unlinkSync(f); } catch (e) { /* ignore */ } }
});

const CV_TEXT = 'Full-stack developer. Skills: JavaScript, TypeScript, React, Node.js, Express, PostgreSQL, Docker. '.repeat(4);

function addProfile(userId) {
  db.prepare(`INSERT INTO user_profile (id, user_id, full_name, email, skills_json, raw_cv_text, updated_at)
    VALUES (?, ?, 'Test Candidate', 'me@example.org', ?, ?, ?)`)
    .run(`prof-${userId}`, userId, JSON.stringify(['JavaScript', 'TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker']), CV_TEXT, new Date().toISOString());
}

function addJob(id, { title, description, source = 'Rekrute', daysAgo = 1, url } = {}) {
  const fetched = new Date(Date.now() - daysAgo * 86400000).toISOString();
  db.prepare(`INSERT INTO jobs (id, external_id, title, company, location, description, tags_json, url, source, fingerprint, fetched_at, created_at)
    VALUES (?, ?, ?, 'Acme', 'Casablanca', ?, '[]', ?, ?, ?, ?, ?)`)
    .run(id, id, title, description, url || `https://jobs.example.org/${id}`, source, `fp-${id}`, fetched, fetched);
}

async function signup(tag) {
  const res = await request(app).post('/api/auth/signup')
    .send({ email: `aq_${tag}_${Date.now()}@example.com`, password: 'Password123!', fullName: `AQ ${tag}` });
  assert.equal(res.status, 201);
  return { id: res.body.user.id, auth: { Authorization: `Bearer ${res.body.token}` } };
}

describe('Apply Agent helpers', () => {
  it('finds the recruiting address in a job post and skips no-reply / own / image addresses', () => {
    const text = 'Questions: privacy@acme.ma. Envoyez votre CV à recrutement@acme.ma ou contact@acme.ma. logo@2x.png noreply@acme.ma';
    assert.equal(extractRecipientEmail([text]), 'recrutement@acme.ma');
    assert.equal(extractRecipientEmail(['Write to Jane.Doe@acme.ma.']), 'jane.doe@acme.ma');
    assert.equal(extractRecipientEmail(['mail me@example.org'], { exclude: ['me@example.org'] }), null);
    assert.equal(extractRecipientEmail(['Apply on our website.']), null);
  });

  it('splits the generated cold email into subject and body', () => {
    assert.deepEqual(splitColdEmail('Objet : Candidature Dev React - Test\n\nBonjour,\nCorps.'), { subject: 'Candidature Dev React - Test', body: 'Bonjour,\nCorps.' });
    assert.deepEqual(splitColdEmail('Hi team,\nBody'), { subject: '', body: 'Hi team,\nBody' });
  });

  it('clamps settings to safe bounds', () => {
    const s = saveSettings('user-clamp', { enabled: true, minScore: 150, dailyLimit: 50 });
    assert.deepEqual([s.enabled, s.minScore, s.dailyLimit], [true, 100, 10]);
    assert.equal(saveSettings('user-clamp', { dailyLimit: 0 }).dailyLimit, 1);
    assert.equal(getSettings('nobody').enabled, false);
  });

  it('picks recent, unseen, well-matching jobs and leaves out freelance gigs, old and tracked jobs', () => {
    const uid = 'user-pick';
    addProfile(uid);
    addJob('pick-good', { title: 'Développeur Full Stack React Node.js', description: 'React, Node.js, TypeScript, PostgreSQL, Docker' });
    addJob('pick-gig', { title: 'React Node.js developer', description: 'React Node.js TypeScript', source: 'Freelancer.com' });
    addJob('pick-old', { title: 'React Node.js developer', description: 'React Node.js TypeScript', daysAgo: 30 });
    addJob('pick-tracked', { title: 'React Node.js developer', description: 'React Node.js TypeScript Docker' });
    addJob('pick-weak', { title: 'Comptable', description: 'Sage, Excel, fiscalité' });
    addJob('pick-vague', { title: 'Chargé de clientèle', description: 'Bon relationnel, Casablanca' });
    addJob('pick-senior', { title: 'Senior React Node.js Engineer', description: 'React Node.js TypeScript Docker' });
    db.prepare("INSERT INTO applications (id, user_id, job_id, job_title, company, url, status) VALUES ('a1', ?, 'pick-tracked', 'x', 'Acme', 'https://jobs.example.org/pick-tracked', 'Applied')").run(uid);

    const profile = db.prepare('SELECT * FROM user_profile WHERE user_id = ?').get(uid);
    const ids = pickCandidateJobs(uid, profile, { minScore: 40, limit: 10 }).map(c => c.job.id);
    assert.ok(ids.includes('pick-good'), `expected pick-good in ${ids}`);
    for (const out of ['pick-gig', 'pick-old', 'pick-tracked', 'pick-weak', 'pick-vague', 'pick-senior']) assert.ok(!ids.includes(out), `${out} should be left out`);
  });

  it('keeps Senior / Lead roles out for junior profiles only', () => {
    const uid = 'user-senior';
    addProfile(uid);
    db.prepare("UPDATE user_profile SET title = 'Senior Full-Stack Engineer' WHERE user_id = ?").run(uid);
    addJob('senior-only', { title: 'Lead React Node.js Engineer', description: 'React Node.js TypeScript Docker' });
    const profile = db.prepare('SELECT * FROM user_profile WHERE user_id = ?').get(uid);
    const ids = pickCandidateJobs(uid, profile, { minScore: 40, limit: 20 }).map(c => c.job.id);
    assert.ok(ids.includes('senior-only'), 'a senior profile still gets lead roles');
  });

  it('stops early without a CV or without an AI provider, and never spends server keys on a regular user', async () => {
    assert.equal((await runApplyAgent('user-no-cv', { force: true })).reason, 'NO_CV');
    addProfile('user-no-llm');
    assert.equal((await runApplyAgent('user-no-llm', { force: true })).reason, 'NO_LLM');
    assert.equal((await runApplyAgent('user-disabled')).reason, 'DISABLED');
  });
});

describe('Apply Queue API', () => {
  it('requires sign-in', async () => {
    assert.equal((await request(app).get('/api/apply-queue')).status, 401);
    assert.equal((await request(app).post('/api/apply-queue/run')).status, 401);
  });

  it('saves settings and reports why a run prepared nothing, then enforces the cooldown', async () => {
    const u = await signup('settings');
    const put = await request(app).put('/api/apply-queue/settings').set(u.auth).send({ enabled: true, minScore: 65, dailyLimit: 3 });
    assert.equal(put.status, 200);
    assert.deepEqual([put.body.settings.enabled, put.body.settings.minScore, put.body.settings.dailyLimit], [true, 65, 3]);
    assert.equal((await request(app).put('/api/apply-queue/settings').set(u.auth).send({ dailyLimit: 99 })).status, 400);

    const run = await request(app).post('/api/apply-queue/run').set(u.auth);
    assert.equal(run.status, 200);
    assert.equal(run.body.reason, 'NO_CV');
    assert.match(run.body.message, /CV/);

    addProfile(u.id);
    const run2 = await request(app).post('/api/apply-queue/run').set(u.auth);
    assert.equal(run2.body.reason, 'NO_LLM');
    db.prepare('UPDATE apply_agent_settings SET last_run_at = ? WHERE user_id = ?').run(new Date().toISOString(), u.id);
    const again = await request(app).post('/api/apply-queue/run').set(u.auth);
    assert.equal(again.status, 429);
    assert.equal(again.body.code, 'COOLDOWN');
  });

  it('lists, edits, dismisses and moves items to the Tracker, only for their owner', async () => {
    const owner = await signup('owner');
    const other = await signup('other');
    const now = new Date().toISOString();
    const insert = db.prepare(`INSERT INTO apply_queue (id, user_id, job_id, job_title, company, url, match_score, status, recipient_email, email_subject, email_body, cover_letter, cv_html, created_at, updated_at)
      VALUES (?, ?, ?, 'React Developer', 'Acme', 'https://jobs.example.org/q', 82, 'ready', 'rh@acme.ma', 'Candidature', 'Bonjour', 'Madame, Monsieur', '<html>cv</html>', ?, ?)`);
    insert.run('aq-1', owner.id, 'job-q1', now, now);
    insert.run('aq-2', owner.id, 'job-q2', now, now);

    const list = await request(app).get('/api/apply-queue').set(owner.auth);
    assert.equal(list.body.items.length, 2);
    assert.equal(list.body.items[0].cvHtml, undefined, 'list stays light; CV html only on detail');
    assert.equal((await request(app).get('/api/apply-queue').set(other.auth)).body.items.length, 0);
    assert.equal((await request(app).get('/api/apply-queue/aq-1').set(other.auth)).status, 404);
    assert.equal((await request(app).post('/api/apply-queue/aq-1/applied').set(other.auth)).status, 404);

    const detail = await request(app).get('/api/apply-queue/aq-1').set(owner.auth);
    assert.equal(detail.body.item.cvHtml, '<html>cv</html>');

    const edit = await request(app).patch('/api/apply-queue/aq-1').set(owner.auth).send({ emailSubject: 'Nouvel objet', recipientEmail: '' });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.item.emailSubject, 'Nouvel objet');
    assert.equal(edit.body.item.recipientEmail, null);
    assert.equal((await request(app).patch('/api/apply-queue/aq-1').set(owner.auth).send({ recipientEmail: 'not-an-email' })).status, 400);

    const applied = await request(app).post('/api/apply-queue/aq-1/applied').set(owner.auth);
    assert.equal(applied.status, 200);
    const app1 = db.prepare('SELECT * FROM applications WHERE id = ?').get(applied.body.applicationId);
    assert.equal(app1.user_id, owner.id);
    assert.equal(app1.status, 'Applied');
    assert.equal(app1.cover_letter, 'Madame, Monsieur');
    assert.ok(new Date(app1.follow_up_at) > new Date(Date.now() + 6 * 86400000), 'follow-up about a week later');

    assert.equal((await request(app).post('/api/apply-queue/aq-2/dismiss').set(owner.auth)).status, 200);
    assert.equal((await request(app).get('/api/apply-queue').set(owner.auth)).body.items.length, 0);
    assert.equal((await request(app).get('/api/apply-queue?status=all').set(owner.auth)).body.items.length, 2);
  });
});

describe('Apply Agent daily run (Vercel Cron)', () => {
  const { runDueApplyAgents, casablancaDay } = require('../src/services/applyAgentService');

  it('runs only enabled users who have not had a run today in Morocco, oldest first', async () => {
    db.prepare('DELETE FROM apply_agent_settings').run();
    const yesterday = new Date(Date.now() - 2 * 86400000).toISOString();
    const ins = db.prepare('INSERT INTO apply_agent_settings (user_id, enabled, min_score, daily_limit, last_run_at) VALUES (?, ?, 70, 5, ?)');
    ins.run('due-old', 1, yesterday);
    ins.run('due-never', 1, null);
    ins.run('done-today', 1, new Date().toISOString());
    ins.run('switched-off', 0, null);

    const res = await runDueApplyAgents();
    assert.equal(res.due, 2);
    assert.deepEqual(res.results.map(r => r.userId), ['due-never', 'due-old']);
    assert.ok(res.results.every(r => r.reason === 'NO_CV'));
    assert.match(casablancaDay(new Date('2026-12-17T23:30:00Z')), /^2026-12-1[78]$/);
  });

  it('stops starting new users once the time budget is spent', async () => {
    db.prepare('DELETE FROM apply_agent_settings').run();
    for (const id of ['b1', 'b2', 'b3']) db.prepare('INSERT INTO apply_agent_settings (user_id, enabled) VALUES (?, 1)').run(id);
    let t = 0;
    const res = await runDueApplyAgents({ startBeforeMs: 10, now: () => (t += 6) });
    assert.equal(res.processed, 1);
    assert.equal(res.remaining, 2);
  });

  it('keeps the cron endpoint closed without the right secret', async () => {
    delete process.env.CRON_SECRET;
    assert.equal((await request(app).get('/api/cron/apply-agent')).status, 503);
    process.env.CRON_SECRET = 'test-cron-secret-0123456789';
    try {
      assert.equal((await request(app).get('/api/cron/apply-agent')).status, 401);
      assert.equal((await request(app).get('/api/cron/apply-agent').set('Authorization', 'Bearer wrong-secret-0123456789')).status, 401);
      db.prepare('DELETE FROM apply_agent_settings').run();
      const ok = await request(app).get('/api/cron/apply-agent').set('Authorization', 'Bearer test-cron-secret-0123456789');
      assert.equal(ok.status, 200);
      assert.deepEqual([ok.body.due, ok.body.processed, ok.body.prepared], [0, 0, 0]);
    } finally {
      delete process.env.CRON_SECRET;
    }
  });
});
