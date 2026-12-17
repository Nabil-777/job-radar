const cron = require('node-cron');
const { db } = require('../db/database');
const { runApplyAgent } = require('../services/applyAgentService');
const { logger } = require('../utils/logger');

let applyAgentTask = null;

/**
 * Once a day, prepare the Apply Queue for every user who switched the agent on.
 * Only prepares drafts; nothing is sent.
 */
function startApplyAgentCron() {
  if (applyAgentTask) return;
  const schedule = process.env.APPLY_AGENT_CRON_SCHEDULE || '0 7 * * *';
  logger.info(`[Apply Agent Cron] Armed with schedule "${schedule}" (Africa/Casablanca).`);

  applyAgentTask = cron.schedule(schedule, async () => {
    const users = db.prepare('SELECT user_id FROM apply_agent_settings WHERE enabled = 1').all();
    for (const { user_id: userId } of users) {
      try {
        const res = await runApplyAgent(userId);
        logger.info({ userId, ...res }, '[Apply Agent Cron] user done');
      } catch (err) {
        logger.warn({ userId, err: err.message }, '[Apply Agent Cron] user run failed');
      }
    }
  }, { timezone: 'Africa/Casablanca' });
}

module.exports = { startApplyAgentCron };
