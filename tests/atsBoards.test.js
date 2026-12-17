const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { moroccoEligible } = require('../src/services/scrapers/atsBoardsService');

describe('ATS boards: Morocco eligibility filter', () => {
  it('accepts jobs based in Morocco', () => {
    assert.equal(moroccoEligible('Casablanca, Morocco'), true);
    assert.equal(moroccoEligible('Rabat'), true);
  });

  it('accepts remote jobs open worldwide, EMEA or Africa', () => {
    for (const loc of ['Home based - Worldwide', 'Home based - EMEA', 'Global - Remote', 'EMEA - Remote', 'Remote - Africa', 'Remote', 'Anywhere']) {
      assert.equal(moroccoEligible(loc), true, loc);
    }
    assert.equal(moroccoEligible('Home Based - Americas; Home based - EMEA'), true, 'one open entry is enough');
    assert.equal(moroccoEligible('', 'remote'), true, 'Lever remote job with no location');
  });

  it('rejects remote jobs tied to another country', () => {
    for (const loc of ['Remote Germany', 'Remote, Germany, EMEA', 'Remote, United States', 'United States (Remote)', 'Remote - US', 'Remote Global (US, EU)']) {
      assert.equal(moroccoEligible(loc), false, loc);
    }
    assert.equal(moroccoEligible('South Africa', 'remote'), false, 'South Africa is a country, not the region');
    assert.equal(moroccoEligible('Spain', 'remote'), false);
  });

  it('rejects on-site and hybrid jobs outside Morocco', () => {
    assert.equal(moroccoEligible('London, UK'), false);
    assert.equal(moroccoEligible('Paris, France', 'hybrid'), false);
    assert.equal(moroccoEligible('EMEA', 'hybrid'), false);
    assert.equal(moroccoEligible(''), false);
  });
});
