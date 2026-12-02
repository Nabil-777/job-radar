const axios = require('axios');

const DISCORD_WEBHOOK_RE = /^https:\/\/(?:(?:canary|ptb)\.)?(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/i;

function isValidDiscordWebhook(url) {
  return DISCORD_WEBHOOK_RE.test(String(url || '').trim());
}

function escapeTelegramMd(text) {
  return String(text || '').replace(/([_*`\[])/g, '\\$1');
}

async function sendTelegramAlert(job, overrides = {}) {
  const token = String(overrides.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(overrides.chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return { ok: false, skipped: true, reason: 'Telegram not configured' };

  const text = `🎯 *New JobRadar Alert!*\n\n` +
    `💼 *${escapeTelegramMd(job.title)}*\n` +
    `🏢 *Company:* ${escapeTelegramMd(job.company || 'Unknown')}\n` +
    `📍 *Location:* ${escapeTelegramMd(job.location || 'Remote')}\n` +
    `🎓 *Level:* ${escapeTelegramMd(job.experienceLevel || 'Entry / Internship')}\n` +
    `🔥 *Match Score:* ${job.matchScore || 'N/A'}%\n\n` +
    `🔗 [Apply Directly](${job.url || 'http://localhost:4000'})`;

  try {
    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId,
      text,
      parse_mode: 'Markdown',
      disable_web_page_preview: false
    }, { timeout: 8000 });
    return { ok: true };
  } catch (err) {
    console.error('[Notification] Telegram alert error:', err.message);
    return { ok: false, error: err.response?.data?.description || err.message };
  }
}

async function sendDiscordAlert(job, overrides = {}) {
  const webhookUrl = String(overrides.webhookUrl || process.env.DISCORD_WEBHOOK_URL || '').trim();
  if (!webhookUrl) return { ok: false, skipped: true, reason: 'Discord not configured' };
  if (!isValidDiscordWebhook(webhookUrl)) {
    return { ok: false, error: 'Invalid Discord webhook URL format (must start with https://discord.com/api/webhooks/...)' };
  }

  const payload = {
    embeds: [{
      title: `🎯 ${job.title}`,
      url: job.url || undefined,
      color: 6494965,
      fields: [
        { name: 'Company', value: job.company || 'Unknown', inline: true },
        { name: 'Location', value: job.location || 'Morocco / Remote', inline: true },
        { name: 'Match Score', value: `${job.matchScore || 85}%`, inline: true },
        { name: 'Source', value: job.source || 'JobRadar', inline: true }
      ],
      footer: { text: 'JobRadar Alert System' },
      timestamp: new Date().toISOString()
    }]
  };

  try {
    await axios.post(webhookUrl, payload, { timeout: 8000 });
    return { ok: true };
  } catch (err) {
    console.error('[Notification] Discord alert error:', err.message);
    return { ok: false, error: err.response?.data?.message || err.message };
  }
}

/**
 * Send rich Freelance Sniper Alert (Telegram + Discord) for a fresh low-competition opportunity.
 */
async function sendFreelanceSniperAlert({ project, telegramBotToken, telegramChatId, discordWebhookUrl }) {
  const results = { telegram: { ok: false, skipped: true }, discord: { ok: false, skipped: true } };
  const verdictIcon = project.verdict === 'SNIPE' ? '🔥 SNIPE NOW' : '⚡ GOOD FIT';
  const skillsStr = (project.matchedSkills || project.skills || []).slice(0, 5).join(', ') || 'Full-Stack';
  const budgetStr = project.budgetLabel || (project.budgetUsdMax ? `$${project.budgetUsdMin}-$${project.budgetUsdMax} USD` : 'Negotiable');

  const tgToken = String(telegramBotToken || '').trim();
  const tgChat = String(telegramChatId || '').trim();
  if (tgToken && tgChat) {
    const text =
      `${verdictIcon} *(${project.platformLabel || 'Freelancer.com'})*\n\n` +
      `📌 *${escapeTelegramMd(project.title)}*\n` +
      `💰 *Budget:* ${escapeTelegramMd(budgetStr)}\n` +
      `⏱ *Posted:* ${escapeTelegramMd(project.ageLabel || 'Just now')} | 👥 *Bids:* ${project.bidCount ?? 0}\n` +
      `🎯 *Deal Score:* ${project.dealScore || 80}/100 | *Suggested Bid:* ${escapeTelegramMd(project.suggestedBidLabel || 'See Copilot')}\n` +
      `🛠 *Stack:* ${escapeTelegramMd(skillsStr)}\n\n` +
      `🔗 [Open Project](${project.url || 'http://localhost:4000'})`;
    try {
      await axios.post(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        chat_id: tgChat,
        text,
        parse_mode: 'Markdown',
        disable_web_page_preview: true
      }, { timeout: 8000 });
      results.telegram = { ok: true };
    } catch (err) {
      results.telegram = { ok: false, error: err.response?.data?.description || err.message };
    }
  }

  const dcHook = String(discordWebhookUrl || '').trim();
  if (dcHook) {
    if (!isValidDiscordWebhook(dcHook)) {
      results.discord = { ok: false, error: 'Invalid Discord webhook URL' };
    } else {
      const payload = {
        embeds: [{
          title: `${verdictIcon} · ${project.title}`,
          url: project.url || undefined,
          description: String(project.description || '').slice(0, 260) + (String(project.description || '').length > 260 ? '...' : ''),
          color: project.verdict === 'SNIPE' ? 16744256 : 5793266,
          fields: [
            { name: 'Platform', value: project.platformLabel || 'Freelancer.com', inline: true },
            { name: 'Budget', value: budgetStr, inline: true },
            { name: 'Freshness & Bids', value: `${project.ageLabel || 'Fresh'} · ${project.bidCount ?? 0} bids`, inline: true },
            { name: 'Deal Score', value: `${project.dealScore || 80}/100`, inline: true },
            { name: 'Suggested Bid', value: project.suggestedBidLabel || 'Check Copilot', inline: true },
            { name: 'Matched Stack', value: skillsStr, inline: false }
          ],
          footer: { text: 'JobRadar Freelance Sniper · Review & Submit in 10s' },
          timestamp: new Date().toISOString()
        }]
      };
      try {
        await axios.post(dcHook, payload, { timeout: 8000 });
        results.discord = { ok: true };
      } catch (err) {
        results.discord = { ok: false, error: err.response?.data?.message || err.message };
      }
    }
  }

  return results;
}

async function sendTestFreelanceAlert({ telegramBotToken, telegramChatId, discordWebhookUrl }) {
  return sendFreelanceSniperAlert({
    project: {
      title: 'Test Sniper Alert — Next.js + NestJS API & Docker Deployment',
      platformLabel: 'Freelancer.com (Test)',
      budgetLabel: '$250 - $500 USD',
      ageLabel: '2m ago',
      bidCount: 3,
      dealScore: 92,
      verdict: 'SNIPE',
      suggestedBidLabel: '$320 USD (4 days)',
      matchedSkills: ['Next.js', 'NestJS', 'PostgreSQL', 'Docker'],
      description: 'Your JobRadar Freelance Sniper Alerts are LIVE! Whenever a fresh low-competition project matches your stack, you will get pinged here within minutes.',
      url: 'http://localhost:4000'
    },
    telegramBotToken,
    telegramChatId,
    discordWebhookUrl
  });
}

async function broadcastJobAlert(job) {
  await Promise.allSettled([
    sendTelegramAlert(job),
    sendDiscordAlert(job)
  ]);
}

module.exports = {
  isValidDiscordWebhook,
  sendTelegramAlert,
  sendDiscordAlert,
  sendFreelanceSniperAlert,
  sendTestFreelanceAlert,
  broadcastJobAlert
};
