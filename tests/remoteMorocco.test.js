const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const {
  checkMoroccoRemoteEligibility,
  classifyRemoteAccessibility,
  filterAndClassifyRawItems
} = require('../src/services/remoteMoroccoService');

describe('Remote From Morocco (Entry-Level IT & No-Degree Accessible)', () => {
  it('checkMoroccoRemoteEligibility accepts Worldwide, EMEA, and Morocco/Africa remote roles', () => {
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Junior Developer', location: 'Worldwide' }).eligible, true);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Customer Support Agent', location: 'Anywhere in the World' }).eligible, true);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'QA Tester', location: 'EMEA' }).eligible, true);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'French Support Specialist', location: 'Morocco / North Africa' }).eligible, true);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Virtual Assistant', location: 'UTC+1' }).eligible, true);
  });

  it('checkMoroccoRemoteEligibility strictly blocks US-only, EU-only, UK-only, non-Morocco countries, and foreign-language roles', () => {
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Customer Support', location: 'USA Only' }).eligible, false);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Junior Developer', location: 'United States' }).eligible, false);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Support Agent', location: 'EU Only' }).eligible, false);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Support Agent', location: 'UK Only' }).eligible, false);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'Associate Sales Engineer - Mexico', location: 'Anywhere in the World' }).eligible, false);
    assert.equal(checkMoroccoRemoteEligibility({ title: 'BDR (German Speaking)', location: 'Worldwide' }).eligible, false);
    assert.equal(checkMoroccoRemoteEligibility({
      title: 'Remote Support',
      location: 'Worldwide',
      description: 'Candidates must reside in the United States and hold US work authorization.'
    }).eligible, false);
  });

  it('classifyRemoteAccessibility separates Entry IT from No-Degree Accessible domains and rejects Senior/5+ yrs roles', () => {
    const itRole = classifyRemoteAccessibility({ title: 'Junior Full-Stack Developer', tags: ['react', 'node'] });
    assert.equal(itRole.accepted, true);
    assert.equal(itRole.remoteTrack, 'it-entry');
    assert.equal(itRole.remoteCategory, 'it-entry');

    const supportRole = classifyRemoteAccessibility({ title: 'Customer Support Specialist (French & English)', tags: ['support'] });
    assert.equal(supportRole.accepted, true);
    assert.equal(supportRole.remoteTrack, 'no-exp');
    assert.equal(supportRole.remoteCategory, 'support');
    assert.equal(supportRole.hasBilingualBonus, true);

    const vaRole = classifyRemoteAccessibility({ title: 'Virtual Assistant & Data Entry Specialist', tags: ['admin'] });
    assert.equal(vaRole.accepted, true);
    assert.equal(vaRole.remoteTrack, 'no-exp');
    assert.equal(vaRole.remoteCategory, 'va-admin');

    const aiRater = classifyRemoteAccessibility({ title: 'AI Trainer & Search Quality Rater', tags: ['ai'] });
    assert.equal(aiRater.accepted, true);
    assert.equal(aiRater.remoteTrack, 'no-exp');
    assert.equal(aiRater.remoteCategory, 'ai-data');

    // Reject Senior / Lead / Enterprise AE / 5+ years
    assert.equal(classifyRemoteAccessibility({ title: 'Senior Backend Engineer' }).accepted, false);
    assert.equal(classifyRemoteAccessibility({ title: 'Principal Cloud Architect' }).accepted, false);
    assert.equal(classifyRemoteAccessibility({ title: 'Enterprise Account Executive' }).accepted, false);
    assert.equal(classifyRemoteAccessibility({
      title: 'Support Specialist',
      description: 'Requires 6+ years of experience managing enterprise teams.'
    }).accepted, false);
  });

  it('filterAndClassifyRawItems filters, deduplicates, and attaches Morocco & accessibility badges', () => {
    const nowIso = new Date().toISOString();
    const items = [
      { raw: { title: 'Junior QA Tester', company: 'TestCo', location: 'Worldwide', url: 'https://example.org/1', datePosted: nowIso, source: 'Remotive' }, hint: 'it' },
      { raw: { title: 'Customer Support Agent', company: 'HelpCo', location: 'Anywhere in the World', url: 'https://example.org/2', datePosted: nowIso, source: 'WeWorkRemotely' }, hint: 'support' },
      { raw: { title: 'Customer Support Agent', company: 'HelpCo', location: 'Anywhere in the World', url: 'https://example.org/2', datePosted: nowIso, source: 'WeWorkRemotely' }, hint: 'support' }, // duplicate
      { raw: { title: 'Senior Staff Engineer', company: 'BigCo', location: 'Worldwide', url: 'https://example.org/3', datePosted: nowIso, source: 'RemoteOK' }, hint: 'it' }, // senior rejected
      { raw: { title: 'Virtual Assistant', company: 'USOnlyCo', location: 'USA Only', url: 'https://example.org/4', datePosted: nowIso, source: 'Jobicy' }, hint: 'other' } // US-only rejected
    ];

    const out = filterAndClassifyRawItems(items);
    assert.equal(out.length, 2);
    assert.ok(out.every(j => j.moroccoBadge && j.accessibilityBadge));
    assert.equal(out.some(j => j.remoteTrack === 'it-entry'), true);
    assert.equal(out.some(j => j.remoteTrack === 'no-exp'), true);
  });

  it('GET /api/jobs/remote-morocco returns public Morocco-eligible entry remote roles and stats', async () => {
    const res = await request(app).get('/api/jobs/remote-morocco?limit=10');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.jobs));
    assert.ok(res.body.stats && typeof res.body.stats.total === 'number');
    assert.ok(res.body.stats.byCategory);
  });
});
