const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');
const { encryptSecret, decryptSecret, maskSecret } = require('../src/utils/secretCrypto');
const {
  scoreFreelanceOpportunity,
  verifyFreelancerOAuth,
  submitFreelancerOfficialBid,
  analyzeBriefAndDraftProposal,
  generateFreelancePlaybook
} = require('../src/services/freelanceService');
const {
  computeAccountWinChance,
  fetchCodeurProjects,
  fetchGitHubPaidBounties,
  fetchRemoteContractLeads,
  buildSmartPlatformLaunchers
} = require('../src/services/freelanceMultiRadarService');
const { isValidDiscordWebhook } = require('../src/services/notificationService');
const { runFreelanceSniperScanForUser } = require('../src/jobs/freelanceAlertCron');

describe('Freelance Intelligence & Copilot Hub (Unit + Integration)', () => {
  const sampleProfile = {
    full_name: 'Nabil Baghoughi',
    title: 'Full-Stack Software Developer',
    location: 'Oujda, Morocco',
    skills_json: JSON.stringify(['Next.js', 'NestJS', 'React', 'Node.js', 'TypeScript', 'PostgreSQL', 'Docker', 'Keycloak']),
    structured_cv_json: JSON.stringify({
      basics: {
        fullName: 'Nabil Baghoughi',
        headline: 'Full-Stack Developer',
        location: 'Oujda, Morocco',
        email: 'nabil@example.ma',
        links: { github: 'https://github.com/Nabil-777' }
      },
      education: [{ institution: '1337 Coding School (42 Network)', degree: 'Software Engineering' }],
      workExperience: [{ company: 'ADS', role: 'Full-Stack Intern', technologies: ['Next.js', 'NestJS', 'PostgreSQL', 'Keycloak'], bullets: ['Shipped billing platform'] }],
      projects: [{ name: 'Inception', technologies: ['Docker', 'NGINX', 'PostgreSQL'], bullets: ['Containerized stack'] }],
      skills: { frameworks: ['Next.js', 'NestJS', 'React'], cloudDevOps: ['Docker', 'NGINX'], databases: ['PostgreSQL'] },
      spokenLanguages: [{ language: 'English', fluency: 'Fluent' }, { language: 'French', fluency: 'Fluent' }]
    })
  };

  let authToken = '';
  let userId = '';
  let regularToken = '';

  before(async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({
        email: `freelance_test_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Nabil Freelance Test'
      });
    assert.equal(res.status, 201);
    authToken = res.body.token;
    userId = res.body.user.id;
    // Freelance Hub is admin-only: promote the main test user
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userId);

    const regular = await request(app)
      .post('/api/auth/signup')
      .send({
        email: `freelance_regular_${Date.now()}@example.com`,
        password: 'Password123!',
        fullName: 'Regular User'
      });
    assert.equal(regular.status, 201);
    regularToken = regular.body.token;
  });

  after(() => {
    if (userId) {
      db.prepare('DELETE FROM freelance_ingested_leads WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM freelance_sent_alerts WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM freelance_alert_settings WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM freelance_proposals WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM freelance_accounts WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM user_profile WHERE user_id = ? OR id = ?').run(userId, userId);
      db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    }
  });

  it('secretCrypto encrypts and decrypts OAuth tokens safely and masks previews', () => {
    const raw = 'fl_live_oauth_token_super_secret_9876';
    const enc = encryptSecret(raw);
    assert.ok(enc.startsWith('v1:'));
    assert.equal(enc.includes(raw), false);
    assert.equal(decryptSecret(enc), raw);
    const masked = maskSecret(enc);
    assert.equal(masked, '••••••9876');
    assert.equal(masked.includes('super_secret'), false);
  });

  it('scoreFreelanceOpportunity marks fresh low-bid matching project as SNIPE and crowded micro-budget clone trap as SKIP', () => {
    const snipeProject = {
      title: 'Fix Next.js API Auth & Docker Deploy on VPS',
      description: 'We need an engineer to fix our NestJS + PostgreSQL OAuth2 flow and deploy the Next.js frontend via Docker Compose and NGINX. Repo is ready with staging access.',
      skills: ['Next.js', 'NestJS', 'PostgreSQL', 'Docker'],
      type: 'fixed',
      currencyCode: 'USD',
      currencySign: '$',
      exchangeRate: 1,
      budgetMin: 250,
      budgetMax: 500,
      budgetUsdMin: 250,
      budgetUsdMax: 500,
      bidCount: 4,
      ageMinutes: 6,
      paymentVerified: true,
      clientHireRate: 80
    };
    const good = scoreFreelanceOpportunity(snipeProject, sampleProfile);
    assert.equal(good.verdict, 'SNIPE');
    assert.ok(good.dealScore >= 75);
    assert.ok(good.suggestedBid.amount >= 250);
    assert.ok(good.greenFlags.length >= 3);

    const trapProject = {
      title: 'Clone Uber and Facebook app',
      description: 'Build me a clone Uber app fast.',
      skills: ['Swift', 'Kotlin', 'Flutter', 'Ruby on Rails'],
      type: 'fixed',
      currencyCode: 'USD',
      currencySign: '$',
      exchangeRate: 1,
      budgetMin: 20,
      budgetMax: 40,
      budgetUsdMin: 20,
      budgetUsdMax: 40,
      bidCount: 58,
      ageMinutes: 3000,
      paymentVerified: false,
      clientHireRate: 10
    };
    const bad = scoreFreelanceOpportunity(trapProject, sampleProfile);
    assert.equal(bad.verdict, 'SKIP');
    assert.ok(bad.dealScore < 45);
    assert.ok(bad.redFlags.length >= 3);
  });

  it('verifyFreelancerOAuth & submitFreelancerOfficialBid use official freelancer-oauth-v1 header and validate anti-spam rules', async () => {
    let capturedHeaders = null;
    let capturedBody = null;
    const mockHttp = {
      get: async (url, cfg) => {
        capturedHeaders = cfg.headers;
        assert.ok(url.includes('/api/users/0.1/self/'));
        return {
          data: {
            status: 'success',
            result: {
              id: 421337,
              username: 'nabil_dev',
              public_name: 'Nabil B.',
              hourly_rate: 30,
              primary_currency: { code: 'USD' },
              reputation: { entire_history: { overall: 5.0, reviews: 3 } }
            }
          }
        };
      },
      post: async (url, body, cfg) => {
        assert.ok(url.includes('/api/projects/0.1/bids/'));
        assert.equal(cfg.headers['freelancer-oauth-v1'], 'test-oauth-xyz');
        capturedBody = body;
        return { data: { status: 'success', result: { id: 889900 } } };
      }
    };

    const verified = await verifyFreelancerOAuth({ oauthToken: 'test-oauth-xyz', environment: 'sandbox', httpClient: mockHttp });
    assert.equal(verified.bidderId, 421337);
    assert.equal(verified.username, 'nabil_dev');
    assert.equal(capturedHeaders['freelancer-oauth-v1'], 'test-oauth-xyz');

    // Anti-spam guard blocks tiny generic bids
    await assert.rejects(() => submitFreelancerOfficialBid({
      oauthToken: 'test-oauth-xyz',
      bidderId: 421337,
      projectId: 12345,
      amount: 200,
      period: 4,
      description: 'Hi I can do this',
      httpClient: mockHttp
    }), /at least 60 characters/i);

    const submitted = await submitFreelancerOfficialBid({
      oauthToken: 'test-oauth-xyz',
      bidderId: 421337,
      projectId: 12345,
      amount: 280,
      period: 5,
      milestonePercentage: 30,
      description: 'To ship your Next.js + NestJS Docker deployment without downtime, I propose 3 milestones: 30% container audit, 40% staging SSL setup, 30% final handoff.',
      environment: 'sandbox',
      httpClient: mockHttp
    });
    assert.equal(submitted.success, true);
    assert.equal(submitted.externalBidId, '889900');
    assert.equal(capturedBody.project_id, 12345);
    assert.equal(capturedBody.bidder_id, 421337);
    assert.equal(capturedBody.milestone_percentage, 30);
  });

  it('analyzeBriefAndDraftProposal produces non-generic Sniper Proposals for Upwork and Malt FR', async () => {
    const upworkRes = await analyzeBriefAndDraftProposal({
      platform: 'upwork',
      title: 'Fix Next.js SSR Hydration & Keycloak Auth Bug',
      description: 'Our Next.js + NestJS SaaS has intermittent 401 redirects behind NGINX and needs Stripe webhooks added.',
      budgetMin: 200,
      budgetMax: 400,
      bidCount: 6,
      paymentVerified: true,
      clientHireRate: 75,
      profile: sampleProfile
    });
    assert.equal(upworkRes.success, true);
    assert.equal(upworkRes.verdict, 'SNIPE');
    assert.ok(upworkRes.proposal.length > 100);
    assert.equal(/^Hi,?\s+I am\b/i.test(upworkRes.proposal), false);
    assert.equal(upworkRes.proposal.includes('—'), false);
    assert.ok(upworkRes.hookPreview.length <= 200);
    assert.ok(upworkRes.loomScript.length > 20);

    const maltRes = await analyzeBriefAndDraftProposal({
      platform: 'malt',
      title: 'Mission Développeur Full-Stack Next.js / NestJS / Docker',
      description: 'Nous cherchons un développeur freelance pour livrer un portail SaaS B2B sécurisé.',
      language: 'fr',
      profile: sampleProfile
    });
    assert.equal(maltRes.language, 'fr');
    assert.ok(maltRes.proposal.includes('1337') || maltRes.proposal.includes('ADS'));
  });

  it('generateFreelancePlaybook returns Upwork bio, 3 micro-niche Fiverr gigs, Malt FR profile, and readiness audit', () => {
    const pb = generateFreelancePlaybook({ profile: sampleProfile, connectedAccounts: [] });
    assert.equal(pb.candidateName, 'Nabil Baghoughi');
    assert.ok(pb.upwork.title.includes('Next.js'));
    assert.ok(pb.upwork.fullBio.includes('1337'));
    assert.equal(pb.fiverr.gigs.length, 3);
    for (const gig of pb.fiverr.gigs) {
      assert.ok(gig.title.length <= 85);
      assert.equal(gig.searchTags.length, 5);
      assert.equal(gig.packages.length, 3);
    }
    assert.ok(pb.malt.bio.includes('1337'));
    assert.ok(pb.auditChecks.length === 6);
  });

  it('Discord webhook validation blocks non-Discord SSRF URLs', () => {
    assert.equal(isValidDiscordWebhook('https://discord.com/api/webhooks/123456789/AbCdEf_123-xyz'), true);
    assert.equal(isValidDiscordWebhook('http://127.0.0.1:4000/internal'), false);
    assert.equal(isValidDiscordWebhook('https://evil.example.com/webhooks/123/abc'), false);
  });

  it('HTTP /api/freelance routes enforce auth, store encrypted tokens, track CRM proposals, and configure Sniper alerts', async () => {
    // 1. Auth guard
    const unauth = await request(app).get('/api/freelance/accounts');
    assert.equal(unauth.status, 401);

    // 1b. Admin-only guard: signed-in non-admins are refused on every route, including /radar
    for (const path of ['/api/freelance/accounts', '/api/freelance/radar', '/api/freelance/playbook']) {
      const forbidden = await request(app).get(path).set('Authorization', `Bearer ${regularToken}`);
      assert.equal(forbidden.status, 403, path);
      assert.equal(forbidden.body.code, 'ADMIN_REQUIRED');
    }
    const unauthRadar = await request(app).get('/api/freelance/radar');
    assert.equal(unauthRadar.status, 401);

    // 2. Connect Upwork & Freelancer (test mode skipVerify)
    const connUpwork = await request(app)
      .post('/api/freelance/accounts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ platform: 'upwork', username: 'nabil_b', profileUrl: 'https://www.upwork.com/freelancers/nabil', hourlyRate: 30, currency: 'USD' });
    assert.equal(connUpwork.status, 200);
    assert.equal(connUpwork.body.account.platform, 'upwork');

    const connFl = await request(app)
      .post('/api/freelance/accounts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ platform: 'freelancer', oauthToken: 'fl_secret_token_abcd', apiEnvironment: 'sandbox', skipVerify: true });
    assert.equal(connFl.status, 200);
    assert.equal(connFl.body.account.hasToken, true);
    assert.equal(connFl.body.account.tokenPreview, '••••••abcd');
    assert.equal(JSON.stringify(connFl.body).includes('fl_secret_token_abcd'), false);

    // 3. Playbook endpoint reflects connected accounts in readiness audit
    const pbRes = await request(app)
      .get('/api/freelance/playbook')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(pbRes.status, 200);
    assert.equal(pbRes.body.playbook.fiverr.gigs.length, 3);

    // 4. Proposal CRM CRUD + KPIs
    const createProp = await request(app)
      .post('/api/freelance/proposals')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ platform: 'upwork', title: 'Next.js Checkout Fix', bidAmount: 180, dealScore: 86, verdict: 'SNIPE', status: 'Submitted', proposalText: 'Diagnosis...' });
    assert.equal(createProp.status, 201);
    const propId = createProp.body.id;

    const patchProp = await request(app)
      .patch(`/api/freelance/proposals/${propId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ status: 'Won' });
    assert.equal(patchProp.status, 200);

    const listProps = await request(app)
      .get('/api/freelance/proposals')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(listProps.status, 200);
    assert.equal(listProps.body.stats.won, 1);
    assert.equal(listProps.body.stats.winRate, 100);

    // 5. Alerts config validation (rejects invalid Discord URL, accepts valid)
    const badAlert = await request(app)
      .put('/api/freelance/alerts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ enabled: true, discordWebhookUrl: 'http://127.0.0.1:9999/hook' });
    assert.equal(badAlert.status, 400);

    const saveAlert = await request(app)
      .put('/api/freelance/alerts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        enabled: true,
        telegramBotToken: '12345:TEST_TOKEN_9999',
        telegramChatId: '555123',
        discordWebhookUrl: 'https://discord.com/api/webhooks/111222333/Token_Abc-123',
        keywords: ['Next.js', 'NestJS', 'Docker'],
        minMatchScore: 55,
        maxBidCount: 20,
        maxAgeMinutes: 60,
        minBudgetUsd: 50
      });
    assert.equal(saveAlert.status, 200);

    const getAlert = await request(app)
      .get('/api/freelance/alerts')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(getAlert.status, 200);
    assert.equal(getAlert.body.settings.enabled, true);
    assert.equal(getAlert.body.settings.hasTelegramToken, true);
    assert.equal(getAlert.body.settings.hasDiscordWebhook, true);
    assert.equal(JSON.stringify(getAlert.body).includes('TEST_TOKEN_9999'), false);

    // 6. Sniper scan deduplicates sent alerts cleanly
    let dispatchedCount = 0;
    const fakeNowSec = Math.floor(Date.now() / 1000) - 180;
    const mockHttp = {
      get: async () => ({
        data: {
          status: 'success',
          result: {
            projects: [{
              id: 777001,
              title: 'Build Next.js + NestJS Docker API',
              description: 'Need a full-stack Next.js and NestJS developer to build a secure PostgreSQL API and containerize with Docker Compose and NGINX.',
              type: 'fixed',
              currency: { code: 'USD', sign: '$', exchange_rate: 1 },
              budget: { minimum: 250, maximum: 500 },
              bid_stats: { bid_count: 3, bid_avg: 320 },
              time_submitted: fakeNowSec,
              seo_url: 'nextjs/build-nextjs-nestjs-docker',
              jobs: [{ name: 'Next.js' }, { name: 'NestJS' }, { name: 'Docker' }, { name: 'PostgreSQL' }]
            }]
          }
        }
      })
    };
    const mockSend = async () => {
      dispatchedCount++;
      return { telegram: { ok: true }, discord: { ok: true } };
    };

    const scan1 = await runFreelanceSniperScanForUser(userId, { httpClient: mockHttp, sendAlertFn: mockSend });
    assert.equal(scan1.sent, 1);
    assert.equal(dispatchedCount, 1);

    // Second scan on same project must NOT re-alert (deduplication!)
    const scan2 = await runFreelanceSniperScanForUser(userId, { httpClient: mockHttp, sendAlertFn: mockSend });
    assert.equal(scan2.sent, 0);
    assert.equal(dispatchedCount, 1);

    // 7. Ingest external Upwork lead via webhook endpoint
    const ingestRes = await request(app)
      .post('/api/freelance/ingest')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        platform: 'upwork',
        title: 'Fix Next.js API + Docker Compose on VPS',
        description: 'Need urgent fix for Next.js SSR + NestJS backend with PostgreSQL.',
        budgetLabel: '$300 Fixed',
        budgetUsdMin: 300,
        budgetUsdMax: 300,
        bidCount: 3,
        paymentVerified: true,
        skills: ['Next.js', 'NestJS', 'Docker']
      });
    assert.equal(ingestRes.status, 201);
    assert.ok(ingestRes.body.id);
  });

  it('computeAccountWinChance calibrates % Win Chance to linked account stage and Codeur FR / Launcher generation works', async () => {
    const newUpworkAcc = [{ platform: 'upwork', meta: { accountStage: 'new' } }];
    const establishedUpworkAcc = [{ platform: 'upwork', meta: { accountStage: 'established', reviewsCount: 12 } }];

    const quickWinProject = {
      platform: 'upwork',
      title: 'Fix Next.js & NestJS Auth Bug',
      description: 'Quick bug fix on our Next.js + NestJS + PostgreSQL stack.',
      matchedSkills: ['Next.js', 'NestJS', 'PostgreSQL'],
      missingSkills: [],
      bidCount: 3,
      budgetUsdMax: 300,
      ageMinutes: 12,
      paymentVerified: true
    };
    const crowdedEnterprise = {
      platform: 'upwork',
      title: 'Massive Enterprise Migration',
      description: 'Enterprise migration for bank.',
      matchedSkills: ['Next.js'],
      missingSkills: ['Java', 'Oracle', 'SAP', 'Kubernetes'],
      bidCount: 45,
      budgetUsdMax: 8000,
      ageMinutes: 5000,
      paymentVerified: true
    };

    const winNew = computeAccountWinChance(quickWinProject, { profile: sampleProfile, connectedAccounts: newUpworkAcc });
    assert.equal(winNew.winTier, 'HIGH');
    assert.ok(winNew.winChancePct >= 75);
    assert.equal(winNew.isLinkedPlatform, true);

    const loseNew = computeAccountWinChance(crowdedEnterprise, { profile: sampleProfile, connectedAccounts: newUpworkAcc });
    assert.equal(loseNew.winTier, 'LOW');
    assert.ok(loseNew.winChancePct < 45);

    const estScore = computeAccountWinChance(crowdedEnterprise, { profile: sampleProfile, connectedAccounts: establishedUpworkAcc });
    assert.ok(estScore.winChancePct > loseNew.winChancePct);

    // Codeur RSS parser test
    const mockRss = {
      get: async () => ({
        data: `<rss><channel><item><title>Créer API NestJS et Next.js</title><link>https://www.codeur.com/projects/999-api</link><guid>999</guid><pubDate>${new Date().toUTCString()}</pubDate><description><![CDATA[<p>Budget : 1 000 € à 10 000 € - Catégories : Développement spécifique, API</p><p>Application web Next.js + PostgreSQL + Docker.</p>]]></description></item></channel></rss>`
      })
    };
    const codeur = await fetchCodeurProjects({ profile: sampleProfile, httpClient: mockRss });
    assert.equal(codeur.length, 1);
    assert.equal(codeur[0].platform, 'codeur');
    assert.equal(codeur[0].budgetMin, 1000);
    assert.equal(codeur[0].budgetMax, 10000);

    // Smart launchers pre-filter Upwork for 0-review stage
    const launchers = buildSmartPlatformLaunchers({ profile: sampleProfile, connectedAccounts: newUpworkAcc });
    assert.equal(launchers.length, 6);
    const upworkLauncher = launchers.find(l => l.platform === 'upwork');
    assert.equal(upworkLauncher.linked, true);
    assert.ok(upworkLauncher.url.includes('payment_verified=1'));
    assert.ok(upworkLauncher.url.includes('0-4'));

    // GitHub Paid Bounties parser + high win chance on 0-review accounts
    const mockGh = {
      get: async () => ({
        data: {
          items: [{
            id: 5001,
            title: 'Add Next.js + PostgreSQL caching layer ($350)',
            body: 'We offer a $350 bounty for adding Docker + PostgreSQL caching in TypeScript.',
            html_url: 'https://github.com/acme/repo/issues/5001',
            repository_url: 'https://api.github.com/repos/acme/repo',
            comments: 1,
            labels: [{ name: '💎 Bounty' }, { name: 'TypeScript' }],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          }]
        }
      })
    };
    const bounties = await fetchGitHubPaidBounties({ profile: sampleProfile, httpClient: mockGh });
    assert.equal(bounties.length, 1);
    assert.equal(bounties[0].platform, 'github_bounty');
    assert.equal(bounties[0].budgetUsdMax, 350);
    const bountyWin = computeAccountWinChance(bounties[0], { profile: sampleProfile, connectedAccounts: newUpworkAcc });
    assert.equal(bountyWin.winTier, 'HIGH');
    assert.ok(bountyWin.winChancePct >= 75);

    // WorkingNomads contract URLs sharing https://www. prefix MUST produce distinct IDs (prevents Svelte each_key_duplicate 500)
    const mockWn = {
      get: async (url) => {
        if (url.includes('workingnomads')) {
          return {
            data: [
              { url: 'https://www.workingnomads.com/jobs/contract-alpha', title: 'Contract React Dev', company_name: 'Alpha', location: 'Worldwide', description: 'Contract React TypeScript role', tags: 'react' },
              { url: 'https://www.workingnomads.com/jobs/contract-beta', title: 'Contract Node Dev', company_name: 'Beta', location: 'Worldwide', description: 'Contract Node.js API role', tags: 'nodejs' }
            ]
          };
        }
        return { data: { jobs: [] } };
      }
    };
    const remoteContracts = await fetchRemoteContractLeads({ profile: sampleProfile, httpClient: mockWn });
    assert.equal(remoteContracts.length, 2);
    assert.notEqual(remoteContracts[0].id, remoteContracts[1].id);
  });

  it('HTTP /api/freelance/accounts/audit, /daily-plan, and /proposals/:id/follow-up work end-to-end', async () => {
    const auditRes = await request(app)
      .post('/api/freelance/accounts/audit')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        platform: 'upwork',
        currentHeadline: 'Web Developer',
        currentBio: 'Hi, I am a developer looking for work.',
        hourlyRate: 70,
        accountStage: 'new'
      });
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.body.success, true);
    assert.ok(auditRes.body.conversionKillers.length >= 2);
    assert.ok(auditRes.body.upgradedHeadline.length > 10);
    assert.ok(auditRes.body.upgradedBioHook.length > 30);

    const createRes = await request(app)
      .post('/api/freelance/proposals')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ platform: 'codeur', title: 'Développement API NestJS', status: 'Submitted', proposalText: 'Bonjour...' });
    assert.equal(createRes.status, 201);

    const fuRes = await request(app)
      .post(`/api/freelance/proposals/${createRes.body.id}/follow-up`)
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(fuRes.status, 200);
    assert.equal(fuRes.body.language, 'fr');
    assert.ok(fuRes.body.followUpMessage.length > 40);
    assert.equal(fuRes.body.followUpMessage.includes('—'), false);

    const planRes = await request(app)
      .get('/api/freelance/daily-plan')
      .set('Authorization', `Bearer ${authToken}`);
    assert.equal(planRes.status, 200);
    assert.ok(Array.isArray(planRes.body.dailyActions) && planRes.body.dailyActions.length >= 2);
  });
});
