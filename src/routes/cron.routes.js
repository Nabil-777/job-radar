const express = require('express');
const crypto = require('crypto');
const { runDueApplyAgents } = require('../services/applyAgentService');
const { pullRemoteDatabase, pushRemoteDatabase, isRemoteSyncEnabled } = require('../db/remoteSync');
const { logger } = require('../utils/logger');

const router = express.Router();

// Vercel Cron calls with "Authorization: Bearer <CRON_SECRET>". Without a secret
// configured the endpoint stays closed, so nobody can trigger LLM runs.
function cronAuth(req, res, next) {
  const secret = String(process.env.CRON_SECRET || '');
  if (secret.length < 16) {
    return res.status(503).json({ success: false, error: 'Cron is not configured (CRON_SECRET missing or too short).' });
  }
  const given = Buffer.from(String(req.headers.authorization || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }
  return next();
}

// GET /api/cron/apply-agent: daily Apply Queue run (Vercel Cron sends GET)
// Starts no new user after 35 s so the 60 s function limit is never hit mid-run;
// users left over go first on the next call.
router.get('/apply-agent', cronAuth, async (req, res) => {
  try {
    if (isRemoteSyncEnabled()) await pullRemoteDatabase({ force: true });
    const result = await runDueApplyAgents({ startBeforeMs: 35000 });
    if (isRemoteSyncEnabled() && result.processed > 0) await pushRemoteDatabase();
    logger.info({ due: result.due, processed: result.processed, remaining: result.remaining }, '[Cron] apply-agent done');
    res.json({
      success: true,
      due: result.due,
      processed: result.processed,
      remaining: result.remaining,
      prepared: result.results.reduce((n, r) => n + (r.prepared || 0), 0)
    });
  } catch (err) {
    logger.error({ err: err.message }, '[Cron] apply-agent failed');
    res.status(500).json({ success: false, error: 'Cron run failed' });
  }
});

module.exports = router;
