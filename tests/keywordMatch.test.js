const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { matchesKeywords, isTechRole } = require('../src/services/scrapers/baseScraper');

describe('Scraper keyword matching (matchesKeywords)', () => {
  it('treats the generic default query as "any tech role", not an exact phrase', () => {
    assert.equal(matchesKeywords('software engineer', 'Senior Backend Developer'), true);
    assert.equal(matchesKeywords('software engineer', 'Ingénieur DevOps H/F'), true);
    assert.equal(matchesKeywords('', 'IT Business Analyst'), true);
    assert.equal(matchesKeywords('software engineer', 'Payments Operations Specialist'), false);
    assert.equal(matchesKeywords('', 'Customer Support Representative'), false);
  });

  it('rejects non-tech French titles that the old substring regex let through', () => {
    for (const title of ['Chargé d\'Affaires B2B', 'Juriste Actes Sociaux', 'Représentant Commercial', 'Chargé(e) de Paie']) {
      assert.equal(isTechRole(title), false, title);
    }
  });

  it('matches any significant query word and ignores generic words', () => {
    assert.equal(matchesKeywords('Frontend React Angular Developer', 'React Native Engineer'), true);
    assert.equal(matchesKeywords('Frontend React Angular Developer', 'Java Backend Developer'), false);
    assert.equal(matchesKeywords('python django', 'Développeur Python'), true);
    assert.equal(matchesKeywords('junior developer', 'Junior Comptable'), false);
  });

  it('uses word boundaries for short words and handles compound / EN-FR spellings', () => {
    assert.equal(matchesKeywords('AI Machine Learning Data', 'Maintenance Technician'), false);
    assert.equal(matchesKeywords('AI Machine Learning Data', 'AI Engineer'), true);
    assert.equal(matchesKeywords('Fullstack Software Developer', 'Full Stack Engineer'), true);
    assert.equal(matchesKeywords('Cybersecurity', 'Analyste SOC Cybersécurité'), true);
    assert.equal(matchesKeywords('security', 'Ingénieur Sécurité Réseau'), true);
  });

  it('can search the company and description fields too', () => {
    assert.equal(matchesKeywords('kubernetes', 'Platform Engineer', 'Acme', 'We run Kubernetes on GCP'), true);
  });
});
