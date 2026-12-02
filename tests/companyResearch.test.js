const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');
const { createJob } = require('../src/services/scrapers/baseScraper');
const {
  isSafePublicUrl,
  extractCleanEmails,
  scrapeJobPosting,
  buildSuggestedHrPatterns,
  researchJobAndCompany
} = require('../src/services/companyResearchService');

describe('Deep Job Scraper & Company Email Research Engine', () => {
  const testCacheKeys = [];

  after(() => {
    for (const key of testCacheKeys) {
      db.prepare('DELETE FROM job_intelligence WHERE job_key = ?').run(key);
    }
  });

  it('isSafePublicUrl blocks SSRF private/loopback addresses and allows public HTTPS URLs', () => {
    assert.equal(isSafePublicUrl('https://www.rekrute.com/offre-123.html'), true);
    assert.equal(isSafePublicUrl('http://localhost:4000/api/health'), false);
    assert.equal(isSafePublicUrl('http://127.0.0.1/admin'), false);
    assert.equal(isSafePublicUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafePublicUrl('http://192.168.1.10/secret'), false);
    assert.equal(isSafePublicUrl('file:///etc/passwd'), false);
  });

  it('extractCleanEmails filters junk/job-board/placeholder/marketing-sentence emails and prioritizes hiring inboxes', () => {
    const html = `
      <a href="mailto:contact@atlasdev.ma">Contact</a>
      <a href="mailto:exemple@email.com">Placeholder</a>
      <a href="mailto:noreply@atlasdev.ma">NoReply</a>
      <img src="banner@2x.png" />
      <p>Impact society@large.Make your mark. Find reality@capgemini.Find out more.</p>
      <p>Send CV to recrutement [at] atlasdev [dot] ma or support@rekrute.com</p>
    `;
    const emails = extractCleanEmails(
      'Impact society@large.Make your mark. Find reality@capgemini.Find out more. Send CV to recrutement [at] atlasdev [dot] ma',
      html
    );
    assert.deepEqual(emails, ['recrutement@atlasdev.ma', 'contact@atlasdev.ma']);
  });

  it('createJob preserves full description (>300 chars), extracts frameworks into tags, and extracts direct applyEmails', () => {
    const longDesc = `
      Nous recherchons un stagiaire PFE Full-Stack pour concevoir une plateforme SaaS.
      Stack technique requise : Next.js, NestJS, TypeScript, PostgreSQL, Keycloak, Docker et Kubernetes.
      Merci d'envoyer votre CV à recrutement@maroctech.ma pour planifier un entretien technique.
      ${'Responsabilité détaillée sur architecture microservices et CI/CD. '.repeat(8)}
    `;
    const job = createJob({
      title: 'Stage PFE Full-Stack Engineer',
      company: 'MarocTech',
      location: 'Casablanca, Maroc',
      url: 'https://maroctech.ma/jobs/pfe',
      description: longDesc,
      tags: ['morocco']
    });

    assert.ok(job.description.length > 400, 'Full description must not be truncated to 300 chars');
    assert.ok(job.tags.includes('Next.js'));
    assert.ok(job.tags.includes('NestJS'));
    assert.ok(job.tags.includes('Keycloak'));
    assert.ok(job.tags.includes('PostgreSQL'));
    assert.deepEqual(job.applyEmails, ['recrutement@maroctech.ma']);
  });

  it('scrapeJobPosting parses JSON-LD JobPosting, full description, company website, and embedded emails', async () => {
    const fakeHtml = `
      <!doctype html>
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@type": "JobPosting",
              "description": "<p>Build distributed APIs using NestJS, React, PostgreSQL and Docker.</p><p>Apply directly at careers@casacloud.ma</p>",
              "hiringOrganization": {
                "name": "CasaCloud",
                "sameAs": "https://casacloud.ma"
              },
              "baseSalary": {
                "currency": "MAD",
                "value": { "minValue": 12000, "maxValue": 16000 }
              }
            }
          </script>
        </head>
        <body><main><p>Build distributed APIs using NestJS, React, PostgreSQL and Docker. Apply directly at careers@casacloud.ma</p></main></body>
      </html>
    `;
    const scraped = await scrapeJobPosting('https://board.example.org/job/42', {
      httpGet: async () => ({ status: 200, data: fakeHtml, finalUrl: 'https://board.example.org/job/42' })
    });

    assert.equal(scraped.fetched, true);
    assert.equal(scraped.jsonLdCompanyName, 'CasaCloud');
    assert.equal(scraped.jsonLdCompanyUrl, 'https://casacloud.ma');
    assert.equal(scraped.salary, '12000 - 16000 MAD');
    assert.ok(scraped.fullDescription.includes('NestJS'));
    assert.equal(scraped.emails.length, 1);
    assert.equal(scraped.emails[0].email, 'careers@casacloud.ma');
    assert.equal(scraped.emails[0].source, 'job_posting');
    assert.equal(scraped.emails[0].confidence, 'verified');
  });

  it('researchJobAndCompany extracts exact frameworks, crawls company site emails, verifies MX, recalculates match, and caches in SQLite', async () => {
    const jobId = `test-research-${Date.now()}`;
    testCacheKeys.push(jobId);

    const mockHttpGet = async (url) => {
      if (url.includes('rekrute.com')) {
        return {
          status: 200,
          finalUrl: url,
          data: `
            <html><body>
              <div class="blc offers-description">
                <h3>Missions</h3>
                <p>Développer une plateforme cloud avec React, Next.js, NestJS, PostgreSQL, Keycloak et Docker.</p>
                <p>Profil recherché : Bac+5 ingénieur informatique ou école 1337, maîtrise de TypeScript et CI/CD.</p>
                <a href="https://atlascloud.ma">Site web entreprise</a>
              </div>
            </body></html>
          `
        };
      }
      if (url.includes('atlascloud.ma/contact') || url.includes('atlascloud.ma/recrutement')) {
        return {
          status: 200,
          finalUrl: url,
          data: `<html><body><p>Postulez par email : <a href="mailto:recrutement@atlascloud.ma">recrutement@atlascloud.ma</a></p></body></html>`
        };
      }
      return {
        status: 200,
        finalUrl: 'https://atlascloud.ma',
        data: `<html><head><meta name="description" content="AtlasCloud builds enterprise SaaS platforms in Casablanca."></head><body><a href="/recrutement">Recrutement</a><a href="https://linkedin.com/company/atlascloud">LinkedIn</a></body></html>`
      };
    };

    const mockDeps = {
      httpGet: mockHttpGet,
      resolveMx: async () => [{ priority: 10, exchange: 'aspmx.l.google.com' }],
      skipLlm: true,
      disableExternalSearch: true
    };

    const userProfile = {
      title: 'Software Engineer Intern',
      location: 'Morocco',
      skills_json: JSON.stringify(['React', 'Next.js', 'NestJS', 'TypeScript', 'PostgreSQL', 'Keycloak', 'Docker'])
    };

    const res = await researchJobAndCompany({
      id: jobId,
      title: 'Stage PFE Full-Stack Developer',
      company: 'AtlasCloud',
      location: 'Casablanca, Maroc',
      url: 'https://www.rekrute.com/offre-emploi-atlascloud-123.html',
      source: 'Rekrute'
    }, { userProfile, deps: mockDeps });

    assert.equal(res.success, true);
    assert.equal(res.scrapedFullPage, true);
    assert.equal(res.fromCache, false);
    assert.ok(res.techStack.mustHave.includes('Next.js'));
    assert.ok(res.techStack.mustHave.includes('NestJS'));
    assert.ok(res.techStack.mustHave.includes('Keycloak'));
    assert.equal(res.company.domain, 'atlascloud.ma');
    assert.equal(res.company.mxVerified, true);
    assert.equal(res.company.mailProvider, 'Google Workspace');
    assert.equal(res.emails.verified[0].email, 'recrutement@atlascloud.ma');
    assert.equal(res.emails.verified[0].source, 'company_website');
    assert.equal(res.emails.bestEmail, 'recrutement@atlascloud.ma');
    assert.ok(res.matchAnalysis && res.matchAnalysis.matchScore >= 85);

    // Second call hits 24h SQLite cache
    const cachedRes = await researchJobAndCompany({ id: jobId, title: 'Stage PFE Full-Stack Developer', company: 'AtlasCloud' }, { userProfile });
    assert.equal(cachedRes.fromCache, true);
    assert.equal(cachedRes.emails.bestEmail, 'recrutement@atlascloud.ma');
  });

  it('handles confidential employers honestly without inventing fake domains or emails', async () => {
    const jobId = `test-conf-${Date.now()}`;
    testCacheKeys.push(jobId);

    const res = await researchJobAndCompany({
      id: jobId,
      title: 'Développeur Java Spring Boot',
      company: 'Entreprise Confidentielle (Maroc)',
      location: 'Casablanca, Maroc',
      description: 'Poste Java Spring Boot, Angular et Oracle Database.',
      url: ''
    }, {
      deps: { skipLlm: true, disableExternalSearch: true }
    });

    assert.equal(res.company.isConfidential, true);
    assert.equal(res.company.domain, '');
    assert.equal(res.emails.verified.length, 0);
    assert.equal(res.emails.suggestedPatterns.length, 0);
    assert.ok(res.techStack.mustHave.includes('Spring Boot'));
    assert.ok(res.techStack.mustHave.includes('Angular'));
  });

  it('buildSuggestedHrPatterns returns Morocco-localized MX patterns only when MX is verified', () => {
    const none = buildSuggestedHrPatterns('acme.ma', { isMorocco: true, isIntern: true, mxVerified: false });
    assert.equal(none.length, 0);

    const patterns = buildSuggestedHrPatterns('acme.ma', { isMorocco: true, isIntern: true, mxVerified: true });
    assert.equal(patterns.length, 3);
    assert.equal(patterns[0].email, 'recrutement@acme.ma');
    assert.equal(patterns[1].email, 'stages@acme.ma');
    assert.equal(patterns[0].confidence, 'pattern_mx_verified');
  });

  it('POST /api/jobs/research validates input and returns structured intelligence', async () => {
    const badRes = await request(app).post('/api/jobs/research').send({});
    assert.equal(badRes.status, 400);

    const jobId = `route-res-${Date.now()}`;
    testCacheKeys.push(jobId);
    const okRes = await request(app)
      .post('/api/jobs/research')
      .send({
        jobId,
        title: 'Stage PFE Backend Developer',
        company: 'Entreprise Confidentielle',
        location: 'Rabat, Maroc',
        description: 'Recherche développeur Python, FastAPI, Docker et PostgreSQL.'
      });

    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.success, true);
    assert.ok(okRes.body.techStack.allDetected.includes('FastAPI'));
    assert.ok(okRes.body.techStack.allDetected.includes('Docker'));
    assert.ok(okRes.body.techStack.allDetected.includes('PostgreSQL'));
  });
});
