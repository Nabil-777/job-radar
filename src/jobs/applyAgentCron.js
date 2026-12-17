const cron = require('node-cron');
const { runDueApplyAgents } = require('../services/applyAgentService');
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
    try {
      const res = await runDueApplyAgents();
      logger.info({ due: res.due, processed: res.processed }, '[Apply Agent Cron] run finished');
    } catch (err) {
      logger.error({ err: err.message }, '[Apply Agent Cron] tick failed');
    }
  }, { timezone: 'Africa/Casablanca' });
}

module.exports = { startApplyAgentCron };
