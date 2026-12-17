const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const { db } = require('../db/database');
const { authRequired, adminRequired } = require('../middleware/auth.middleware');
const { encryptSecret, decryptSecret, maskSecret } = require('../utils/secretCrypto');
const {
  verifyFreelancerOAuth,
  submitFreelancerOfficialBid,
  analyzeBriefAndDraftProposal,
  generateFreelancePlaybook,
  auditLinkedFreelanceProfile,
  generateProposalFollowUp
} = require('../services/freelanceService');
const {
  fetchMultiPlatformOpportunities,
  computeAccountWinChance
} = require('../services/freelanceMultiRadarService');
const { sendTestFreelanceAlert, isValidDiscordWebhook } = require('../services/notificationService');
const { runFreelanceSniperScanForUser } = require('../jobs/freelanceAlertCron');

const router = express.Router();

// Freelance Hub is admin-only: every /api/freelance route requires an admin session
router.use(authRequired, adminRequired);

const PLATFORMS = ['upwork', 'fiverr', 'freelancer', 'codeur', 'malt', 'comeup'];
const ALL_LEAD_PLATFORMS = ['upwork', 'fiverr', 'freelancer', 'codeur', 'malt', 'comeup', 'github_bounty', 'hn_freelance', 'remote_contract'];

function resolveProfile(userId) {
  let row = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(userId, userId);
  if ((!row || !row.structured_cv_json) && (!userId || userId === 'default')) {
    const demo = db.prepare("SELECT * FROM user_profile WHERE id = 'usr_demo_account'").get();
    if (demo) row = demo;
  }
  return row || {
    full_name: 'Freelance Developer',
    title: 'Full-Stack Developer',
    location: 'Morocco',
    skills_json: '["Next.js","React","NestJS","Node.js","TypeScript","PostgreSQL","Docker"]'
  };
}

function serializeAccountRow(row) {
  let meta = {};
  try {
    meta = row.meta_json ? JSON.parse(row.meta_json) : {};
  } catch {
    meta = {};
  }
  const hasToken = Boolean(row.oauth_token_enc);
  return {
    id: row.id,
    platform: row.platform,
    profileUrl: row.profile_url || '',
    username: row.username || '',
    headline: row.headline || '',
    hourlyRate: row.hourly_rate,
    currency: row.currency || 'USD',
    status: row.status || 'connected',
    apiEnvironment: row.api_environment || 'production',
    externalUserId: row.external_user_id || '',
    hasToken,
    tokenPreview: hasToken ? maskSecret(row.oauth_token_enc) : '',
    meta,
    updatedAt: row.updated_at
  };
}

// GET /api/freelance/radar (Unified Multi-Platform High-Win-Chance Opportunity Hunter)
router.get('/radar', async (req, res) => {
  try {
    const userId = req.user?.id || 'default';
    const profile = resolveProfile(userId);
    const connectedAccounts = req.user?.id
      ? db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ?').all(req.user.id).map(serializeAccountRow)
      : [];
    const ingestedLeads = req.user?.id
      ? db.prepare('SELECT * FROM freelance_ingested_leads WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(req.user.id)
      : [];

    const query = String(req.query.q || '').trim();
    const platform = String(req.query.platform || 'all').trim();
    const onlyHighChance = req.query.highChance === 'true' || req.query.highChance === '1';
    const onlyLinked = req.query.onlyLinked === 'true' || req.query.onlyLinked === '1';
    const limit = Math.min(60, Math.max(5, Number(req.query.limit) || 35));
    const maxBids = req.query.maxBids !== undefined && req.query.maxBids !== '' ? Number(req.query.maxBids) : null;
    const maxAgeMin = req.query.maxAgeMin !== undefined && req.query.maxAgeMin !== '' ? Number(req.query.maxAgeMin) : null;
    const minBudgetUsd = req.query.minBudgetUsd !== undefined && req.query.minBudgetUsd !== '' ? Number(req.query.minBudgetUsd) : null;
    const environment = req.query.env === 'sandbox' ? 'sandbox' : 'production';
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';

    const result = await fetchMultiPlatformOpportunities({
      query,
      platform,
      onlyHighChance,
      onlyLinked,
      limit,
      maxBids,
      maxAgeMin,
      minBudgetUsd,
      environment,
      profile,
      connectedAccounts,
      ingestedLeads,
      forceRefresh
    });

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(502).json({
      success: false,
      error: `Unable to load Multi-Platform Freelance Radar: ${err.message}`
    });
  }
});

// POST /api/freelance/ingest (Ingest external Upwork/Fiverr/Malt alert via webhook/Zapier/n8n or manual quick-add)
const ingestSchema = z.object({
  platform: z.enum(ALL_LEAD_PLATFORMS).default('upwork'),
  title: z.string().min(3).max(240),
  description: z.string().max(6000).optional().default(''),
  url: z.string().max(500).optional().default(''),
  budgetLabel: z.string().max(120).optional().default(''),
  budgetUsdMin: z.number().optional().default(0),
  budgetUsdMax: z.number().optional().default(0),
  bidCount: z.number().int().nullable().optional(),
  paymentVerified: z.boolean().optional(),
  skills: z.array(z.string()).optional().default([]),
  postedAt: z.string().optional()
});

router.post('/ingest', authRequired, (req, res) => {
  try {
    const body = ingestSchema.parse(req.body || {});
    const id = `flead_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO freelance_ingested_leads (
        id, user_id, platform, title, description, url, budget_label, budget_usd_min, budget_usd_max,
        bid_count, payment_verified, skills_json, posted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.user.id,
      body.platform,
      body.title,
      body.description,
      body.url,
      body.budgetLabel,
      body.budgetUsdMin,
      body.budgetUsdMax,
      body.bidCount ?? null,
      body.paymentVerified === true ? 1 : body.paymentVerified === false ? 0 : null,
      JSON.stringify(body.skills),
      body.postedAt || now,
      now
    );
    res.status(201).json({ success: true, id });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/freelance/accounts
router.get('/accounts', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ? ORDER BY updated_at DESC').all(req.user.id);
  res.json({
    success: true,
    accounts: rows.map(serializeAccountRow)
  });
});

// POST /api/freelance/accounts (Connect or update a freelance platform account)
const accountSchema = z.object({
  platform: z.enum(PLATFORMS),
  profileUrl: z.string().max(400).optional().default(''),
  username: z.string().max(120).optional().default(''),
  headline: z.string().max(220).optional().default(''),
  hourlyRate: z.union([z.number(), z.string(), z.null()]).optional(),
  currency: z.string().max(8).optional().default('USD'),
  oauthToken: z.string().max(400).optional().default(''),
  apiEnvironment: z.enum(['production', 'sandbox']).optional().default('production'),
  meta: z.record(z.string(), z.any()).optional().default({}),
  skipVerify: z.boolean().optional().default(false)
});

router.post('/accounts', authRequired, async (req, res) => {
  try {
    const body = accountSchema.parse(req.body || {});
    const existing = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ? AND platform = ?').get(req.user.id, body.platform);

    let tokenEnc = existing?.oauth_token_enc || '';
    let externalUserId = existing?.external_user_id || '';
    let username = body.username || existing?.username || '';
    let profileUrl = body.profileUrl || existing?.profile_url || '';
    let hourlyRate = body.hourlyRate !== undefined && body.hourlyRate !== '' && body.hourlyRate !== null
      ? Number(body.hourlyRate)
      : (existing?.hourly_rate ?? null);
    let currency = body.currency || existing?.currency || 'USD';
    let status = 'connected';
    let meta = { ...(existing?.meta_json ? JSON.parse(existing.meta_json) : {}), ...(body.meta || {}) };
    let verification = null;

    // If connecting Freelancer.com with an Official OAuth token, verify live via official API!
    if (body.platform === 'freelancer' && body.oauthToken && body.oauthToken.trim()) {
      const cleanToken = body.oauthToken.trim();
      if (!body.skipVerify || process.env.NODE_ENV !== 'test') {
        verification = await verifyFreelancerOAuth({
          oauthToken: cleanToken,
          environment: body.apiEnvironment
        });
        externalUserId = String(verification.bidderId);
        username = username || verification.username;
        profileUrl = profileUrl || verification.profileUrl;
        if (!hourlyRate && verification.hourlyRate) hourlyRate = Number(verification.hourlyRate);
        currency = verification.currency || currency;
        status = 'verified_api';
        meta = {
          ...meta,
          displayName: verification.displayName,
          country: verification.country,
          rating: verification.rating,
          reviewsCount: verification.reviewsCount,
          verifiedAt: new Date().toISOString()
        };
      } else {
        externalUserId = String(body.meta?.bidderId || '999001');
        status = 'verified_api';
      }
      tokenEnc = encryptSecret(cleanToken);
    }

    const now = new Date().toISOString();
    const id = existing?.id || `flacc_${crypto.randomUUID().slice(0, 12)}`;

    if (existing) {
      db.prepare(`
        UPDATE freelance_accounts
        SET profile_url = ?, username = ?, headline = ?, hourly_rate = ?, currency = ?,
            status = ?, oauth_token_enc = ?, api_environment = ?, external_user_id = ?, meta_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
        profileUrl,
        username,
        body.headline || existing.headline || '',
        Number.isFinite(hourlyRate) ? hourlyRate : null,
        currency,
        status,
        tokenEnc,
        body.apiEnvironment,
        externalUserId,
        JSON.stringify(meta),
        now,
        id,
        req.user.id
      );
    } else {
      db.prepare(`
        INSERT INTO freelance_accounts (
          id, user_id, platform, profile_url, username, headline, hourly_rate, currency,
          status, oauth_token_enc, api_environment, external_user_id, meta_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        req.user.id,
        body.platform,
        profileUrl,
        username,
        body.headline || '',
        Number.isFinite(hourlyRate) ? hourlyRate : null,
        currency,
        status,
        tokenEnc,
        body.apiEnvironment,
        externalUserId,
        JSON.stringify(meta),
        now
      );
    }

    const saved = db.prepare('SELECT * FROM freelance_accounts WHERE id = ?').get(id);
    res.json({
      success: true,
      account: serializeAccountRow(saved),
      verification
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(400).json({ success: false, error: err.message });
  }
});

// DELETE /api/freelance/accounts/:platform
router.delete('/accounts/:platform', authRequired, (req, res) => {
  const platform = String(req.params.platform || '').toLowerCase();
  db.prepare('DELETE FROM freelance_accounts WHERE user_id = ? AND platform = ?').run(req.user.id, platform);
  res.json({ success: true, removed: platform });
});

// POST /api/freelance/analyze-brief (Score deal + Account-Aware Win Chance + Platform Sniper Proposal)
const briefSchema = z.object({
  platform: z.enum(ALL_LEAD_PLATFORMS).optional().default('upwork'),
  title: z.string().min(2).max(240),
  description: z.string().max(8000).optional().default(''),
  budgetLabel: z.string().max(120).optional().default(''),
  budgetMin: z.number().optional().default(0),
  budgetMax: z.number().optional().default(0),
  currencyCode: z.string().max(8).optional().default('USD'),
  currencySign: z.string().max(6).optional().default('$'),
  exchangeRate: z.number().optional().default(1),
  type: z.enum(['fixed', 'hourly']).optional().default('fixed'),
  bidCount: z.number().nullable().optional(),
  ageMinutes: z.number().nullable().optional(),
  paymentVerified: z.boolean().optional(),
  clientHireRate: z.number().min(0).max(100).optional(),
  skills: z.array(z.string()).optional().default([]),
  language: z.string().optional().default('auto'),
  customNotes: z.string().max(1000).optional().default('')
});

router.post('/analyze-brief', authRequired, async (req, res) => {
  try {
    const body = briefSchema.parse(req.body || {});
    const profile = resolveProfile(req.user.id);
    const connectedAccounts = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ?').all(req.user.id).map(serializeAccountRow);
    const mappedPlatform = body.platform === 'codeur' ? 'malt' : (body.platform === 'hn_freelance' || body.platform === 'remote_contract' ? 'upwork' : body.platform);
    const result = await analyzeBriefAndDraftProposal({ ...body, platform: mappedPlatform, profile });
    const win = computeAccountWinChance({ ...body, ...result, budgetUsdMax: (body.budgetMax || 0) * (body.exchangeRate || 1) }, { profile, connectedAccounts });
    res.json({ ...result, platform: body.platform, ...win });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/freelance/freelancer/bid (Submit Official Freelancer.com API Bid after Human Review)
const bidSchema = z.object({
  projectId: z.union([z.number(), z.string()]),
  title: z.string().max(240).optional().default('Freelancer.com Project'),
  url: z.string().max(500).optional().default(''),
  budgetLabel: z.string().max(120).optional().default(''),
  currency: z.string().max(8).optional().default('USD'),
  amount: z.number().positive(),
  period: z.number().int().min(1).max(365),
  milestonePercentage: z.number().int().min(10).max(100).optional().default(50),
  description: z.string().min(60).max(4000),
  dealScore: z.number().optional().default(0),
  verdict: z.string().optional().default('SNIPE')
});

router.post('/freelancer/bid', authRequired, async (req, res) => {
  try {
    const body = bidSchema.parse(req.body || {});
    const acc = db.prepare("SELECT * FROM freelance_accounts WHERE user_id = ? AND platform = 'freelancer'").get(req.user.id);
    if (!acc || !acc.oauth_token_enc) {
      return res.status(400).json({
        success: false,
        error: 'No Freelancer.com Official OAuth Token connected yet. Add your token in the Connected Accounts tab first.'
      });
    }

    const oauthToken = decryptSecret(acc.oauth_token_enc);
    const bidResult = await submitFreelancerOfficialBid({
      oauthToken,
      bidderId: acc.external_user_id,
      projectId: Number(body.projectId),
      amount: body.amount,
      period: body.period,
      milestonePercentage: body.milestonePercentage,
      description: body.description,
      environment: acc.api_environment || 'production'
    });

    const now = new Date().toISOString();
    const followUp = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const propId = `fprop_${crypto.randomUUID().slice(0, 12)}`;

    db.prepare(`
      INSERT INTO freelance_proposals (
        id, user_id, platform, external_project_id, external_bid_id, title, url, budget_label,
        bid_amount, currency, delivery_days, milestone_pct, proposal_text, deal_score, verdict,
        status, submitted_via, follow_up_at, created_at, updated_at
      ) VALUES (?, ?, 'freelancer', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', 'freelancer-api', ?, ?, ?)
    `).run(
      propId,
      req.user.id,
      String(body.projectId),
      bidResult.externalBidId,
      body.title,
      body.url,
      body.budgetLabel,
      body.amount,
      body.currency,
      body.period,
      body.milestonePercentage,
      body.description,
      body.dealScore,
      body.verdict,
      followUp,
      now,
      now
    );

    res.status(201).json({
      success: true,
      bid: bidResult,
      proposalId: propId
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(400).json({ success: false, error: err.message });
  }
});

// GET /api/freelance/proposals (CRM + Win-Rate KPIs)
router.get('/proposals', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM freelance_proposals WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(req.user.id);
  const total = rows.length;
  const submitted = rows.filter(r => r.status !== 'Draft').length;
  const interviews = rows.filter(r => r.status === 'Interview' || r.status === 'Won').length;
  const won = rows.filter(r => r.status === 'Won').length;
  const avgDealScore = total ? Math.round(rows.reduce((s, r) => s + (Number(r.deal_score) || 0), 0) / total) : 0;

  res.json({
    success: true,
    stats: {
      total,
      submitted,
      interviews,
      won,
      replyRate: submitted ? Math.round((interviews / submitted) * 100) : 0,
      winRate: submitted ? Math.round((won / submitted) * 100) : 0,
      avgDealScore
    },
    proposals: rows.map(r => ({
      id: r.id,
      platform: r.platform,
      externalProjectId: r.external_project_id,
      externalBidId: r.external_bid_id,
      title: r.title,
      clientName: r.client_name || '',
      url: r.url || '',
      budgetLabel: r.budget_label || '',
      bidAmount: r.bid_amount,
      currency: r.currency || 'USD',
      deliveryDays: r.delivery_days,
      milestonePct: r.milestone_pct,
      proposalText: r.proposal_text || '',
      dealScore: r.deal_score || 0,
      verdict: r.verdict || 'CONSIDER',
      status: r.status || 'Draft',
      submittedVia: r.submitted_via || 'copilot-manual',
      followUpAt: r.follow_up_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }))
  });
});

// POST /api/freelance/proposals (Save drafted/manual Upwork/Fiverr/Malt/Codeur proposal to CRM)
const saveProposalSchema = z.object({
  platform: z.enum(ALL_LEAD_PLATFORMS).default('upwork'),
  externalProjectId: z.string().optional().default(''),
  title: z.string().min(2).max(240),
  clientName: z.string().max(120).optional().default(''),
  url: z.string().max(500).optional().default(''),
  budgetLabel: z.string().max(120).optional().default(''),
  bidAmount: z.number().optional().nullable(),
  currency: z.string().max(8).optional().default('USD'),
  deliveryDays: z.number().int().optional().nullable(),
  milestonePct: z.number().int().optional().default(50),
  proposalText: z.string().max(6000).optional().default(''),
  dealScore: z.number().optional().default(0),
  verdict: z.string().optional().default('CONSIDER'),
  status: z.enum(['Draft', 'Submitted', 'Interview', 'Won', 'Lost']).optional().default('Submitted')
});

router.post('/proposals', authRequired, (req, res) => {
  try {
    const body = saveProposalSchema.parse(req.body || {});
    const now = new Date().toISOString();
    const followUp = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const id = `fprop_${crypto.randomUUID().slice(0, 12)}`;

    db.prepare(`
      INSERT INTO freelance_proposals (
        id, user_id, platform, external_project_id, title, client_name, url, budget_label,
        bid_amount, currency, delivery_days, milestone_pct, proposal_text, deal_score, verdict,
        status, submitted_via, follow_up_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'copilot-manual', ?, ?, ?)
    `).run(
      id,
      req.user.id,
      body.platform,
      body.externalProjectId,
      body.title,
      body.clientName,
      body.url,
      body.budgetLabel,
      body.bidAmount ?? null,
      body.currency,
      body.deliveryDays ?? null,
      body.milestonePct,
      body.proposalText,
      body.dealScore,
      body.verdict,
      body.status,
      followUp,
      now,
      now
    );

    res.status(201).json({ success: true, id });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// PATCH /api/freelance/proposals/:id
router.patch('/proposals/:id', authRequired, (req, res) => {
  const status = String(req.body?.status || '');
  if (!['Draft', 'Submitted', 'Interview', 'Won', 'Lost'].includes(status)) {
    return res.status(400).json({ success: false, error: 'Invalid proposal status' });
  }
  const now = new Date().toISOString();
  const info = db.prepare('UPDATE freelance_proposals SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(status, now, req.params.id, req.user.id);
  if (!info.changes) return res.status(404).json({ success: false, error: 'Proposal not found' });
  res.json({ success: true, id: req.params.id, status });
});

// DELETE /api/freelance/proposals/:id
router.delete('/proposals/:id', authRequired, (req, res) => {
  db.prepare('DELETE FROM freelance_proposals WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

// GET /api/freelance/playbook (Personalized Profile Audit + Upwork Bio + 3 Fiverr Gigs + Malt FR + Freelancer Kit)
router.get('/playbook', authRequired, (req, res) => {
  const profile = resolveProfile(req.user.id);
  const accRows = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ?').all(req.user.id);
  const playbook = generateFreelancePlaybook({
    profile,
    connectedAccounts: accRows.map(serializeAccountRow)
  });
  res.json({ success: true, playbook });
});

// GET /api/freelance/alerts
router.get('/alerts', authRequired, (req, res) => {
  const row = db.prepare('SELECT * FROM freelance_alert_settings WHERE user_id = ?').get(req.user.id);
  const history = db.prepare('SELECT project_key, platform, title, url, sent_at FROM freelance_sent_alerts WHERE user_id = ? ORDER BY sent_at DESC LIMIT 20').all(req.user.id);

  let keywords = ['Next.js', 'NestJS', 'React', 'Node.js', 'Docker', 'PostgreSQL'];
  if (row?.keywords_json) {
    try {
      const parsed = JSON.parse(row.keywords_json);
      if (Array.isArray(parsed) && parsed.length) keywords = parsed;
    } catch {}
  }

  res.json({
    success: true,
    settings: {
      enabled: Boolean(row?.enabled),
      hasTelegramToken: Boolean(row?.telegram_bot_token_enc),
      telegramTokenPreview: row?.telegram_bot_token_enc ? maskSecret(row.telegram_bot_token_enc) : '',
      telegramChatId: row?.telegram_chat_id || '',
      hasDiscordWebhook: Boolean(row?.discord_webhook_url_enc),
      discordWebhookPreview: row?.discord_webhook_url_enc ? maskSecret(row.discord_webhook_url_enc) : '',
      keywords,
      minMatchScore: row?.min_match_score ?? 60,
      maxBidCount: row?.max_bid_count ?? 20,
      maxAgeMinutes: row?.max_age_minutes ?? 30,
      minBudgetUsd: row?.min_budget_usd ?? 50,
      pollIntervalMinutes: row?.poll_interval_minutes ?? 5,
      lastCheckedAt: row?.last_checked_at || null
    },
    history
  });
});

// PUT /api/freelance/alerts
const alertsSchema = z.object({
  enabled: z.boolean().optional().default(false),
  telegramBotToken: z.string().max(300).optional(),
  telegramChatId: z.string().max(80).optional(),
  discordWebhookUrl: z.string().max(500).optional(),
  clearTelegram: z.boolean().optional().default(false),
  clearDiscord: z.boolean().optional().default(false),
  keywords: z.array(z.string().max(60)).max(15).optional(),
  minMatchScore: z.number().int().min(10).max(100).optional().default(60),
  maxBidCount: z.number().int().min(1).max(200).optional().default(20),
  maxAgeMinutes: z.number().int().min(5).max(1440).optional().default(30),
  minBudgetUsd: z.number().min(0).max(50000).optional().default(50)
});

router.put('/alerts', authRequired, (req, res) => {
  try {
    const body = alertsSchema.parse(req.body || {});
    const existing = db.prepare('SELECT * FROM freelance_alert_settings WHERE user_id = ?').get(req.user.id);

    if (body.discordWebhookUrl && body.discordWebhookUrl.trim() && !isValidDiscordWebhook(body.discordWebhookUrl)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Discord Webhook URL. Must start with https://discord.com/api/webhooks/...'
      });
    }

    const tgTokenEnc = body.clearTelegram
      ? ''
      : (body.telegramBotToken && body.telegramBotToken.trim()
        ? encryptSecret(body.telegramBotToken.trim())
        : (existing?.telegram_bot_token_enc || ''));

    const tgChatId = body.clearTelegram
      ? ''
      : (body.telegramChatId !== undefined ? body.telegramChatId.trim() : (existing?.telegram_chat_id || ''));

    const dcHookEnc = body.clearDiscord
      ? ''
      : (body.discordWebhookUrl && body.discordWebhookUrl.trim()
        ? encryptSecret(body.discordWebhookUrl.trim())
        : (existing?.discord_webhook_url_enc || ''));

    const keywordsJson = JSON.stringify(
      body.keywords && body.keywords.length
        ? body.keywords
        : (existing?.keywords_json ? JSON.parse(existing.keywords_json) : ['Next.js', 'NestJS', 'React', 'Node.js', 'Docker'])
    );
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO freelance_alert_settings (
        user_id, enabled, telegram_bot_token_enc, telegram_chat_id, discord_webhook_url_enc,
        keywords_json, min_match_score, max_bid_count, max_age_minutes, min_budget_usd,
        poll_interval_minutes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 5, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        enabled = excluded.enabled,
        telegram_bot_token_enc = excluded.telegram_bot_token_enc,
        telegram_chat_id = excluded.telegram_chat_id,
        discord_webhook_url_enc = excluded.discord_webhook_url_enc,
        keywords_json = excluded.keywords_json,
        min_match_score = excluded.min_match_score,
        max_bid_count = excluded.max_bid_count,
        max_age_minutes = excluded.max_age_minutes,
        min_budget_usd = excluded.min_budget_usd,
        updated_at = excluded.updated_at
    `).run(
      req.user.id,
      body.enabled ? 1 : 0,
      tgTokenEnc,
      tgChatId,
      dcHookEnc,
      keywordsJson,
      body.minMatchScore,
      body.maxBidCount,
      body.maxAgeMinutes,
      body.minBudgetUsd,
      now
    );

    res.json({
      success: true,
      enabled: body.enabled,
      hasTelegramToken: Boolean(tgTokenEnc),
      telegramChatId: tgChatId,
      hasDiscordWebhook: Boolean(dcHookEnc)
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/freelance/alerts/test (Send a real test Sniper Alert to Telegram &/or Discord)
router.post('/alerts/test', authRequired, async (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM freelance_alert_settings WHERE user_id = ?').get(req.user.id);
    const tgToken = String(req.body?.telegramBotToken || '').trim() || decryptSecret(existing?.telegram_bot_token_enc);
    const tgChatId = String(req.body?.telegramChatId || '').trim() || String(existing?.telegram_chat_id || '').trim();
    const dcHook = String(req.body?.discordWebhookUrl || '').trim() || decryptSecret(existing?.discord_webhook_url_enc);

    if ((!tgToken || !tgChatId) && !dcHook) {
      return res.status(400).json({
        success: false,
        error: 'Configure a Telegram Bot Token + Chat ID or a Discord Webhook URL first.'
      });
    }

    const delivery = await sendTestFreelanceAlert({
      telegramBotToken: tgToken,
      telegramChatId: tgChatId,
      discordWebhookUrl: dcHook
    });

    const anyOk = Boolean(delivery.telegram?.ok || delivery.discord?.ok);
    res.status(anyOk ? 200 : 400).json({
      success: anyOk,
      delivery,
      error: anyOk ? undefined : (delivery.telegram?.error || delivery.discord?.error || 'Alert delivery failed')
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/freelance/alerts/scan-now (Run an instant Freelancer.com + Codeur FR Sniper Scan)
router.post('/alerts/scan-now', authRequired, async (req, res) => {
  try {
    const dryRun = Boolean(req.body?.dryRun);
    const result = await runFreelanceSniperScanForUser(req.user.id, { dryRun });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/freelance/accounts/audit (AI Conversion Audit for any linked freelance profile)
const auditSchema = z.object({
  platform: z.enum(PLATFORMS).default('upwork'),
  currentHeadline: z.string().max(300).optional().default(''),
  currentBio: z.string().max(4000).optional().default(''),
  hourlyRate: z.union([z.number(), z.string(), z.null()]).optional(),
  accountStage: z.enum(['new', 'growing', 'established']).optional().default('new')
});

router.post('/accounts/audit', authRequired, async (req, res) => {
  try {
    const body = auditSchema.parse(req.body || {});
    const profile = resolveProfile(req.user.id);
    const acc = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ? AND platform = ?').get(req.user.id, body.platform);
    const serialized = acc ? serializeAccountRow(acc) : null;
    const result = await auditLinkedFreelanceProfile({
      platform: body.platform,
      currentHeadline: body.currentHeadline || serialized?.headline || '',
      currentBio: body.currentBio || '',
      hourlyRate: body.hourlyRate ?? serialized?.hourlyRate ?? null,
      accountStage: body.accountStage || serialized?.meta?.accountStage || 'new',
      profile
    });
    res.json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/freelance/proposals/:id/follow-up (Generate a crisp 48h value-add follow-up bump)
router.post('/proposals/:id/follow-up', authRequired, async (req, res) => {
  try {
    const row = db.prepare('SELECT * FROM freelance_proposals WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!row) return res.status(404).json({ success: false, error: 'Proposal not found' });
    const profile = resolveProfile(req.user.id);
    const result = await generateProposalFollowUp({
      proposal: {
        id: row.id,
        platform: row.platform,
        title: row.title,
        proposalText: row.proposal_text
      },
      profile
    });
    const nextFollowUp = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    db.prepare('UPDATE freelance_proposals SET follow_up_at = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(nextFollowUp, new Date().toISOString(), row.id, req.user.id);
    res.json({ ...result, proposalId: row.id, nextFollowUpAt: nextFollowUp });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/freelance/daily-plan (Overdue Follow-ups + Today's Winning Freelance Routine)
router.get('/daily-plan', authRequired, (req, res) => {
  const nowIso = new Date().toISOString();
  const accRows = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ?').all(req.user.id).map(serializeAccountRow);
  const propRows = db.prepare("SELECT * FROM freelance_proposals WHERE user_id = ? AND status IN ('Submitted','Interview') ORDER BY created_at DESC").all(req.user.id);
  const dueFollowUps = propRows
    .filter(p => !p.follow_up_at || p.follow_up_at <= nowIso)
    .slice(0, 6)
    .map(p => ({
      id: p.id,
      platform: p.platform,
      title: p.title,
      url: p.url || '',
      status: p.status,
      submittedAt: p.created_at,
      followUpAt: p.follow_up_at
    }));

  const alertRow = db.prepare('SELECT enabled FROM freelance_alert_settings WHERE user_id = ?').get(req.user.id);
  const linkedPlatforms = new Set(accRows.map(a => a.platform));

  const dailyActions = [
    {
      id: 'snipe_radar',
      priority: 'HIGH',
      title: 'Send 2-3 High-Win-Chance pitches (≥ 66% Win Chance) on Live Radar',
      detail: 'Start with Codeur.com FR, open GitHub Paid Bounties (0 Connects!), and fresh Freelancer.com (< 10 bids) listings.'
    },
    ...(dueFollowUps.length > 0 ? [{
      id: 'follow_ups',
      priority: 'HIGH',
      title: `Follow up on ${dueFollowUps.length} open proposal(s) due today`,
      detail: 'A 45-word value-add follow-up after 48h recovers ~35% of silent clients.'
    }] : []),
    {
      id: 'upwork_sniper',
      priority: 'MEDIUM',
      title: 'Run 10-minute Upwork 0-9 Proposals Pre-Filtered Sniper check',
      detail: 'Use the Pre-Filtered Upwork Sniper link at the top of Live Radar (Payment Verified + Fixed $50-$999 + Newest).'
    },
    ...(!linkedPlatforms.has('malt') ? [{
      id: 'launch_malt',
      priority: 'MEDIUM',
      title: 'Activate your Malt.fr EU profile & copy your FR Bio from Playbook',
      detail: 'As a trilingual 1337 dev on GMT+1, EU French clients pay 260€-380€/day with far less competition.'
    }] : [{
      id: 'refresh_malt',
      priority: 'LOW',
      title: 'Click "Disponible" on Malt.fr once this week to stay boosted in EU search',
      detail: 'Malt\'s ranking algorithm prioritizes profiles updated within the last 7 days.'
    }]),
    ...(!alertRow?.enabled ? [{
      id: 'arm_alerts',
      priority: 'MEDIUM',
      title: 'Arm Telegram / Discord 5-Min Sniper Alerts so you pitch within 5 minutes',
      detail: 'Proposals sent in the first 5-15 minutes receive 3x more replies than those sent hours later.'
    }] : [])
  ];

  res.json({
    success: true,
    linkedCount: accRows.length,
    activeProposalsCount: propRows.length,
    dueFollowUps,
    dailyActions
  });
});

module.exports = router;
