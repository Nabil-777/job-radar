const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../server');
const { db } = require('../src/db/database');
const {
  classifyVibeCoderOpportunity,
  fetchVibeCoderJobs,
  clearVibeCache
} = require('../src/services/vibeCodersService');

describe('Vibe Coders Hub (Classifier, Multi-Feed Aggregator & API Route)', () => {
  beforeEach(() => {
    clearVibeCache();
  });

  after(() => {
    clearVibeCache();
  });

  it('classifies AI-Native / Cursor / Lovable / Supabase roles into ai-coding track', () => {
    const res = classifyVibeCoderOpportunity({
      title: 'AI-Native Founding Product Engineer (Cursor + Claude Code + Supabase)',
      company: 'ShipFast AI',
      location: 'Worldwide (Remote)',
      description: 'Build 0-to-1 SaaS MVPs using Cursor, Claude Code, Lovable and Supabase.',
      url: 'https://example.com/jobs/vibe-1',
      source: 'WeWorkRemotely',
      workType: 'job',
      postedAt: new Date().toISOString()
    });

    assert.ok(res, 'Should accept genuine AI-native Vibe Coder job');
    assert.equal(res.vibeTrack, 'ai-coding');
    assert.ok(res.vibeTools.includes('Cursor'));
    assert.ok(res.vibeTools.includes('Claude Code'));
    assert.ok(res.vibeTools.includes('Lovable'));
    assert.equal(res.acceptsMorocco, true);
    assert.equal(res.moroccoBadge, 'Worldwide / MA OK');
    assert.equal(res.workType, 'job');
    assert.match(res.id, /^vibe_[0-9a-f]{14}$/);
  });

  it('classifies AI Agents, n8n Automation, and No-Code MVP gigs into their respective tracks', () => {
    const agent = classifyVibeCoderOpportunity({
      title: 'AI Agents Engineer (LangGraph + CrewAI + Voice AI)',
      company: 'Agentic Labs',
      location: 'EMEA Remote',
      description: 'Design autonomous multi-agent workflows and MCP servers using LangGraph and Retell AI.',
      url: 'https://example.com/jobs/agent-1',
      source: 'RemoteOK',
      workType: 'job'
    });
    assert.equal(agent.vibeTrack, 'ai-agents');
    assert.equal(agent.acceptsMorocco, true);
    assert.equal(agent.moroccoBadge, 'EMEA / MA OK');

    const auto = classifyVibeCoderOpportunity({
      title: 'n8n & Make.com AI Workflow Automation Specialist',
      company: 'Freelancer.com Client (4 bids)',
      location: 'Worldwide (Freelance)',
      description: 'Build automated CRM lead workflows in n8n and Make.com integrated with OpenAI.',
      url: 'https://www.freelancer.com/projects/n8n-workflow',
      source: 'Freelancer.com',
      workType: 'gig'
    });
    assert.equal(auto.vibeTrack, 'automation');
    assert.equal(auto.workType, 'gig');
    assert.equal(auto.contract, 'Freelance Gig');
    assert.equal(auto.acceptsMorocco, true);

    const nocode = classifyVibeCoderOpportunity({
      title: 'Bubble.io & Webflow No-Code MVP Builder',
      company: 'Studio MVP',
      location: 'Worldwide',
      description: 'Rapidly launch a SaaS MVP in Bubble.io and Webflow.',
      url: 'https://example.com/jobs/nocode-1',
      source: 'Remotive',
      workType: 'job'
    });
    assert.equal(nocode.vibeTrack, 'nocode-mvp');
  });

  it('rejects non-builder roles (Canva flyers, content reviewers, telemarketers) and generic non-vibe roles', () => {
    const canva = classifyVibeCoderOpportunity({
      title: 'Canva Content & Social Media Manager (AI tools)',
      company: 'Agency',
      location: 'Worldwide',
      description: 'Create social posts using Canva and ChatGPT.',
      source: 'Freelancer.com',
      workType: 'gig'
    });
    assert.equal(canva, null);

    const generic = classifyVibeCoderOpportunity({
      title: 'Senior Accounting Manager',
      company: 'Corp',
      location: 'Worldwide',
      description: 'Manage payroll and quarterly audits.',
      source: 'RemoteOK',
      workType: 'job'
    });
    assert.equal(generic, null);
  });

  it('marks US-only roles as acceptsMorocco: false with empty moroccoBadge and guarantees unique SHA-1 IDs', () => {
    const usOnly = classifyVibeCoderOpportunity({
      title: 'AI Automation Engineer (n8n + Zapier)',
      company: 'US Corp',
      location: 'US Only',
      description: 'Must reside in the US. Build n8n automations.',
      url: 'https://www.workingnomads.com/jobs/very-long-shared-prefix-11111',
      source: 'WorkingNomads',
      workType: 'job'
    });
    const usOnly2 = classifyVibeCoderOpportunity({
      title: 'AI Automation Engineer 2 (n8n + Zapier)',
      company: 'US Corp',
      location: 'US Only',
      description: 'Must reside in the US. Build n8n automations.',
      url: 'https://www.workingnomads.com/jobs/very-long-shared-prefix-22222',
      source: 'WorkingNomads',
      workType: 'job'
    });

    assert.equal(usOnly.acceptsMorocco, false);
    assert.equal(usOnly.moroccoBadge, '');
    assert.notEqual(usOnly.id, usOnly2.id, 'SHA-1 IDs must never collide on shared URL prefixes');
  });

  it('aggregates, deduplicates, computes stats, and filters across mocked multi-source feeds', async () => {
    const nowIso = new Date().toISOString();
    const mockHttp = {
      async get(url) {
        if (url.includes('weworkremotely.com')) {
          return {
            data: `<rss><channel>
              <item>
                <title>Acme AI: Vibe Coder &amp; Cursor Full-Stack Builder</title>
                <link>https://weworkremotely.com/remote-jobs/acme-vibe-1</link>
                <pubDate>${new Date().toUTCString()}</pubDate>
                <region>Worldwide</region>
                <description>Ship MVPs fast using Cursor, Claude Code and Supabase.</description>
              </item>
            </channel></rss>`
          };
        }
        if (url.includes('remoteok.com')) {
          return {
            data: [
              { legal: 'header' },
              {
                position: 'AI Agents & Prompt Engineer (LangGraph)',
                company: 'SynthFlow',
                location: 'US Only',
                description: 'Build multi-agent RAG workflows with LangGraph and OpenAI API.',
                tags: ['ai agents', 'langchain'],
                salary_min: 120000,
                salary_max: 160000,
                url: 'https://remoteok.com/remote-jobs/synth-1',
                date: nowIso
              }
            ]
          };
        }
        if (url.includes('freelancer.com')) {
          return {
            data: {
              result: {
                projects: [
                  {
                    id: 9901,
                    title: 'Build n8n AI Lead Automation Pipeline',
                    description: 'Need an n8n and Make.com automation engineer to connect WhatsApp and CRM.',
                    currency: { sign: '$', code: 'USD' },
                    budget: { minimum: 400, maximum: 900 },
                    type: 'fixed',
                    bid_stats: { bid_count: 3 },
                    jobs: [{ name: 'n8n' }, { name: 'Automation' }],
                    seo_url: 'n8n-ai-lead-pipeline-9901',
                    time_submitted: Math.floor(Date.now() / 1000)
                  }
                ]
              }
            }
          };
        }
        if (url.includes('codeur.com')) {
          return {
            data: `<rss><channel>
              <item>
                <title>Création MVP SaaS avec Lovable + Supabase</title>
                <link>https://www.codeur.com/projects/mvp-lovable-1</link>
                <pubDate>${new Date().toUTCString()}</pubDate>
                <description>Budget : 1500 EUR - Développement rapide application web Lovable et Supabase.</description>
              </item>
            </channel></rss>`
          };
        }
        return { data: { jobs: [] } };
      }
    };

    const allRes = await fetchVibeCoderJobs({ forceRefresh: true, httpClient: mockHttp });
    assert.equal(allRes.stats.total, 4);
    assert.equal(allRes.stats.jobsCount, 2);
    assert.equal(allRes.stats.gigsCount, 2);
    assert.equal(allRes.stats.moroccoOkCount, 3);
    assert.ok(allRes.stats.topTools.length >= 3);

    const maOnly = await fetchVibeCoderJobs({ moroccoOnly: true, httpClient: mockHttp });
    assert.equal(maOnly.jobs.length, 3);
    assert.ok(maOnly.jobs.every(j => j.acceptsMorocco === true));

    const gigsOnly = await fetchVibeCoderJobs({ workType: 'gig', httpClient: mockHttp });
    assert.equal(gigsOnly.jobs.length, 2);
    assert.ok(gigsOnly.jobs.every(j => j.workType === 'gig'));

    const n8nFiltered = await fetchVibeCoderJobs({ tool: 'n8n', httpClient: mockHttp });
    assert.equal(n8nFiltered.jobs.length, 1);
    assert.equal(n8nFiltered.jobs[0].vibeTrack, 'automation');

    // Vibe Coders Hub is admin-only: anonymous → 401, regular user → 403, admin → 200
    const anon = await request(app).get('/api/jobs/vibe-coders');
    assert.equal(anon.status, 401);

    const stamp = Date.now();
    const regular = await request(app)
      .post('/api/auth/signup')
      .send({ email: `vibe_regular_${stamp}@example.com`, password: 'Password123!', fullName: 'Regular User' });
    assert.equal(regular.status, 201);
    const forbidden = await request(app)
      .get('/api/jobs/vibe-coders')
      .set('Authorization', `Bearer ${regular.body.token}`);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.code, 'ADMIN_REQUIRED');

    const admin = await request(app)
      .post('/api/auth/signup')
      .send({ email: `vibe_admin_${stamp}@example.com`, password: 'Password123!', fullName: 'Admin User' });
    assert.equal(admin.status, 201);
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.body.user.id);

    // Now verify GET /api/jobs/vibe-coders serves cleanly from the warm cache
    const routeRes = await request(app)
      .get('/api/jobs/vibe-coders?moroccoOnly=true&track=ai-coding')
      .set('Authorization', `Bearer ${admin.body.token}`);
    assert.equal(routeRes.status, 200);
    assert.equal(routeRes.body.success, true);
    assert.ok(Array.isArray(routeRes.body.jobs));
    assert.equal(routeRes.body.jobs.length, 2);
    assert.equal(routeRes.body.stats.total, 4);
  });
});
