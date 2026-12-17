const cron = require('node-cron');
const { logger } = require('../utils/logger');
const { db } = require('../db/database');
const { decryptSecret } = require('../utils/secretCrypto');
const { fetchFreelancerProjects } = require('../services/freelanceService');
const { fetchCodeurProjects, computeAccountWinChance } = require('../services/freelanceMultiRadarService');
const { sendFreelanceSniperAlert } = require('../services/notificationService');

let freelanceCronTask = null;

function resolveProfileForUser(userId) {
  let row = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(userId, userId);
  if (!row && userId === 'default') {
    row = db.prepare("SELECT * FROM user_profile WHERE id = 'usr_demo_account'").get();
  }
  return row || {
    full_name: 'Freelance Developer',
    title: 'Full-Stack Developer',
    skills_json: '["Next.js","React","Node.js","NestJS","TypeScript","Docker","PostgreSQL"]'
  };
}

/**
 * Scan Freelancer.com Official API for a single user's Sniper Alert criteria
 * and dispatch deduplicated Telegram / Discord notifications.
 */
async function runFreelanceSniperScanForUser(userId, { dryRun = false, httpClient, sendAlertFn = sendFreelanceSniperAlert } = {}) {
  const settings = db.prepare('SELECT * FROM freelance_alert_settings WHERE user_id = ?').get(userId);
  if (!settings) {
    return { scanned: 0, matched: 0, sent: 0, skippedReason: 'Alerts not configured yet', matches: [] };
  }

  let keywords = [];
  try {
    keywords = settings.keywords_json ? JSON.parse(settings.keywords_json) : [];
  } catch {
    keywords = [];
  }

  const profile = resolveProfileForUser(userId);
  const accRows = db.prepare('SELECT * FROM freelance_accounts WHERE user_id = ?').all(userId);
  const connectedAccounts = accRows.map(r => {
    let meta = {};
    try { meta = r.meta_json ? JSON.parse(r.meta_json) : {}; } catch {}
    return { platform: r.platform, hasToken: Boolean(r.oauth_token_enc), meta };
  });

  const query = Array.isArray(keywords) && keywords.length > 0 ? keywords.slice(0, 6).join(' ') : '';
  const radar = await fetchFreelancerProjects({
    query,
    limit: 25,
    maxBids: settings.max_bid_count ?? 20,
    maxAgeMin: settings.max_age_minutes ?? 30,
    minBudgetUsd: settings.min_budget_usd ?? 50,
    profile,
    forceRefresh: true,
    ...(httpClient ? { httpClient } : {})
  });

  let codeurItems = [];
  if (!httpClient) {
    try {
      const maxAge = Number(settings.max_age_minutes ?? 60);
      const rawCodeur = await fetchCodeurProjects({ query, profile });
      codeurItems = rawCodeur.filter(c => c.ageMinutes <= Math.max(maxAge, 60));
    } catch {
      codeurItems = [];
    }
  }

  const minScore = Number(settings.min_match_score ?? 60);
  const allFound = [...radar.projects, ...codeurItems].map(p => ({
    ...p,
    ...computeAccountWinChance(p, { profile, connectedAccounts })
  }));
  const candidates = allFound
    .filter(p => p.winChancePct >= minScore || p.dealScore >= minScore)
    .sort((a, b) => (b.winChancePct || 0) - (a.winChancePct || 0));

  const tgToken = decryptSecret(settings.telegram_bot_token_enc);
  const tgChatId = String(settings.telegram_chat_id || '').trim();
  const dcHook = decryptSecret(settings.discord_webhook_url_enc);
  const hasChannel = Boolean((tgToken && tgChatId) || dcHook);

  const checkSent = db.prepare('SELECT 1 FROM freelance_sent_alerts WHERE user_id = ? AND project_key = ?');
  const insertSent = db.prepare(`
    INSERT OR IGNORE INTO freelance_sent_alerts (user_id, project_key, platform, title, url, sent_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const newlyMatched = [];
  let sentCount = 0;
  const nowIso = new Date().toISOString();

  for (const project of candidates.slice(0, 5)) {
    const projectKey = project.id || `fl_${project.externalProjectId}`;
    const alreadySent = checkSent.get(userId, projectKey);
    if (alreadySent) continue;

    newlyMatched.push(project);
    if (!dryRun && hasChannel) {
      const delivery = await sendAlertFn({
        project,
        telegramBotToken: tgToken,
        telegramChatId: tgChatId,
        discordWebhookUrl: dcHook
      });
      if (delivery?.telegram?.ok || delivery?.discord?.ok) {
        insertSent.run(userId, projectKey, project.platform || 'freelancer', project.title, project.url || '', nowIso);
        sentCount++;
      }
    }
  }

  db.prepare('UPDATE freelance_alert_settings SET last_checked_at = ? WHERE user_id = ?').run(nowIso, userId);

  return {
    scanned: radar.totalFetched,
    matched: newlyMatched.length,
    sent: sentCount,
    hasChannel,
    matches: newlyMatched
  };
}

/**
 * Start background 5-minute Freelance Sniper Alert cron (runs only for users who enabled alerts).
 */
function startFreelanceAlertCron() {
  if (freelanceCronTask) return;
  const schedule = process.env.FREELANCE_CRON_SCHEDULE || '*/5 * * * *';
  logger.info(`[Freelance Sniper Cron] Armed with schedule "${schedule}" (active only for admins with alerts enabled).`);

  freelanceCronTask = cron.schedule(schedule, async () => {
    try {
      // Freelance Hub is admin-only, so only admins with alerts enabled are scanned
      const enabledUsers = db
        .prepare(
          `SELECT s.user_id FROM freelance_alert_settings s
           JOIN users u ON u.id = s.user_id
           WHERE s.enabled = 1 AND u.role = 'admin'`
        )
        .all();
      if (!enabledUsers.length) return;

      for (const row of enabledUsers) {
        try {
          const res = await runFreelanceSniperScanForUser(row.user_id);
          if (res.sent > 0) {
            logger.info({ userId: row.user_id, sent: res.sent, matched: res.matched }, '[Freelance Sniper Cron] Dispatched instant alerts');
          }
        } catch (err) {
          logger.warn({ userId: row.user_id, err: err.message }, '[Freelance Sniper Cron] User scan failed');
        }
      }
    } catch (err) {
      logger.error({ err: err.message }, '[Freelance Sniper Cron] Tick failed');
    }
  });
}

function stopFreelanceAlertCron() {
  if (freelanceCronTask) {
    freelanceCronTask.stop();
    freelanceCronTask = null;
  }
}

module.exports = {
  runFreelanceSniperScanForUser,
  startFreelanceAlertCron,
  stopFreelanceAlertCron
};
