const express = require('express');
const { z } = require('zod');
const { searchJobs } = require('../services/aggregator');
const { db } = require('../db/database');
const { calculateMatchScore } = require('../services/matchingEngine');
const { parsePostedDate, formatPostedDateLabel, isFreshPosting, shouldIngest } = require('../utils/parsePostedDate');
const { detectContractType } = require('../services/scrapers/baseScraper');
const { researchJobAndCompany } = require('../services/companyResearchService');
const { searchRemoteMoroccoEntryJobs } = require('../services/remoteMoroccoService');
const { fetchVibeCoderJobs } = require('../services/vibeCodersService');
const { logger } = require('../utils/logger');
const { optionalAuth, authRequired, adminRequired } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(optionalAuth);

// GET /api/jobs and GET /api/jobs/search
router.get(['/', '/search'], async (req, res) => {
  try {
    const {
      domain = 'all',
      keywords = '',
      q,
      contract = 'all',
      contractType,
      experienceLevel = 'all',
      location = 'Worldwide',
      source = 'all',
      workType = 'all',
      limit = '50',
      refresh = 'false',
      postedAfter,
      postedBefore,
      maxAgeDays,
      dateStatus
    } = req.query;

    const finalKeywords = keywords || q || '';
    const selectedContract = contract !== 'all' ? contract : (contractType && contractType !== 'all' ? contractType : 'all');
    const contractLower = selectedContract.toLowerCase();
    let searchLevel = experienceLevel;
    if (searchLevel === 'all') {
      if (contractLower.includes('stage') || contractLower.includes('pfe') || contractLower.includes('intern')) {
        searchLevel = 'internship';
      } else if (contractLower.includes('entry') || contractLower.includes('junior')) {
        searchLevel = 'entry';
      }
    }

    const profileUserId = req.user && !req.user.isGuest ? req.user.id : 'default';
    let userProfile = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(profileUserId, profileUserId);
    if (!userProfile && profileUserId !== 'default') {
      userProfile = db.prepare('SELECT * FROM user_profile WHERE id = ?').get('default');
    }

    const result = await searchJobs({
      domain,
      keywords: finalKeywords,
      experienceLevel: searchLevel,
      location,
      source,
      workType,
      limit: parseInt(limit, 10) || 50,
      forceRefresh: refresh === 'true'
    });

    const now = Date.now();

    // Attach AI match scores and normalized date metadata to jobs
    const jobsWithScores = (result.jobs || []).map(job => {
      const match = calculateMatchScore(job, userProfile);
      const rawDate = job.dateRaw !== undefined ? job.dateRaw : (job.date || job.datePosted || job.publishedAt || job.published_at || job.postedAt || null);
      const parsedDate = job.postedAt instanceof Date ? job.postedAt : (job.postedAt ? new Date(job.postedAt) : parsePostedDate(rawDate, now));
      const postedAt = parsedDate && !isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null;
      const computedDateStatus = job.dateStatus || (postedAt ? 'parsed' : 'unknown');
      const isFresh = isFreshPosting(parsedDate, now);
      const postedAtLabel = formatPostedDateLabel(parsedDate, now);
      const expLevel = job.experienceLevel || 'Entry / Mid';
      const detectedContract = detectContractType(job.title, job.tags, job.descriptionSnippet || job.description);
      const rawContract = job.contract || job.contractType || detectedContract;
      let finalContract = (rawContract === 'CDI' && detectedContract !== 'CDI') ? detectedContract : (rawContract || detectedContract);
      if ((expLevel.toLowerCase().includes('intern') || /\b(stage|pfe|stagiaire)\b/i.test(job.title || '')) && !/stage|pfe/i.test(finalContract)) {
        finalContract = 'Stage / PFE';
      }

      return {
        ...job,
        description: job.description || job.descriptionSnippet || '',
        contract: finalContract,
        contractType: finalContract,
        postedAt,
        datePosted: postedAt || job.datePosted || '',
        publishedAt: postedAt || job.publishedAt || '',
        dateRaw: rawDate != null ? String(rawDate) : null,
        dateStatus: computedDateStatus,
        isFresh,
        postedAtLabel,
        matchScore: match.matchScore,
        matchedSkills: match.matchedSkills,
        missingSkills: match.missingSkills
      };
    });

    // Apply API Query Filters (Date filtering)
    let filteredJobs = jobsWithScores;

    // Contract & Entry-Level Filter
    if (selectedContract && selectedContract !== 'all') {
      const target = selectedContract.toLowerCase();
      filteredJobs = filteredJobs.filter(j => {
        const c = (j.contract || j.contractType || '').toLowerCase();
        const exp = (j.experienceLevel || '').toLowerCase();
        const t = (j.title || '').toLowerCase();
        if (target === 'stage' || target.includes('pfe') || target.includes('intern')) {
          return c.includes('stage') || c.includes('pfe') || exp.includes('intern') || /\b(stage|pfe|stagiaire|intern|internship)\b/i.test(t);
        }
        if (target === 'entry' || target.includes('junior')) {
          return exp.includes('entry') || exp.includes('junior') || exp.includes('intern') || c.includes('stage') || c.includes('pfe') || /\b(junior|débutant|entry|stage|pfe|intern)\b/i.test(t);
        }
        if (target === 'freelance' || target.includes('b2b')) {
          return c.includes('free') || c.includes('b2b');
        }
        if (target === 'cdi') {
          return c.includes('cdi') || (!c.includes('stage') && !c.includes('pfe') && !c.includes('free') && !c.includes('b2b'));
        }
        return c.includes(target);
      });
    } else if (searchLevel === 'entry') {
      filteredJobs = filteredJobs.filter(j => !/senior|lead|staff|principal/i.test(j.experienceLevel || ''));
    }

    if (postedAfter) {
      const afterTime = new Date(postedAfter).getTime();
      if (!isNaN(afterTime)) {
        filteredJobs = filteredJobs.filter(j => j.postedAt && new Date(j.postedAt).getTime() >= afterTime);
      }
    }

    if (postedBefore) {
      const beforeTime = new Date(postedBefore).getTime();
      if (!isNaN(beforeTime)) {
        filteredJobs = filteredJobs.filter(j => j.postedAt && new Date(j.postedAt).getTime() <= beforeTime);
      }
    }

    if (maxAgeDays && !isNaN(Number(maxAgeDays))) {
      const cutoffTime = now - Number(maxAgeDays) * 86400e3;
      filteredJobs = filteredJobs.filter(j => j.postedAt && new Date(j.postedAt).getTime() >= cutoffTime);
    }

    if (dateStatus && dateStatus !== 'all') {
      filteredJobs = filteredJobs.filter(j => j.dateStatus === dateStatus);
    }

    // Default sorting:
    // Fresh-first (parsed -> inferred -> unknown), then actual posted_at DESC, then matchScore DESC
    filteredJobs.sort((a, b) => {
      const rankA = a.dateStatus === 'parsed' ? 0 : (a.dateStatus === 'inferred' ? 1 : 2);
      const rankB = b.dateStatus === 'parsed' ? 0 : (b.dateStatus === 'inferred' ? 1 : 2);
      if (rankA !== rankB) return rankA - rankB;

      const timeA = a.postedAt ? new Date(a.postedAt).getTime() : 0;
      const timeB = b.postedAt ? new Date(b.postedAt).getTime() : 0;
      if (timeA !== timeB) return timeB - timeA;

      return (b.matchScore || 0) - (a.matchScore || 0);
    });

    // Async persist eligible jobs to SQLite in background inside a transaction
    setImmediate(() => {
      try {
        const insertJob = db.prepare(`
          INSERT INTO jobs (
            id, external_id, title, company, location, is_remote, category, experience_level,
            contract_type, salary_range, description, tags_json, url, source, fingerprint,
            published_at, posted_at, date_raw, date_status, created_at, fetched_at, match_score, is_new
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT(fingerprint) DO UPDATE SET
            fetched_at = excluded.fetched_at,
            match_score = excluded.match_score,
            posted_at = COALESCE(excluded.posted_at, jobs.posted_at),
            date_status = CASE WHEN excluded.posted_at IS NOT NULL THEN excluded.date_status ELSE jobs.date_status END
        `);

        const insertJobsBatch = db.transaction((jobs) => {
          for (const j of jobs) {
            if (!j.fingerprint) continue;
            // Staleness Cutoff at ingestion: drops jobs older than MAX_JOB_AGE_DAYS or undated
            if (!shouldIngest(j)) {
              logger.info({ provider: j.source, url: j.url, dateRaw: j.dateRaw }, 'job rejected: stale or undated');
              continue;
            }

            const nowIso = new Date().toISOString();
            insertJob.run(
              j.id,
              j.id,
              j.title,
              j.company,
              j.location,
              j.remote ? 1 : 0,
              j.category || 'tech',
              j.experienceLevel || 'Entry',
              j.contractType || 'CDI',
              j.salary || '',
              j.description || j.descriptionSnippet || '',
              JSON.stringify(j.tags || []),
              j.url,
              j.source,
              j.fingerprint,
              j.postedAt || null,
              j.postedAt || null,
              j.dateRaw || null,
              j.dateStatus || 'unknown',
              nowIso,
              nowIso,
              j.matchScore || 70
            );
          }
        });

        insertJobsBatch(filteredJobs.slice(0, 30));
      } catch (e) {
        // non-blocking
      }
    });

    const stats = {
      ...(result.stats || {}),
      total: filteredJobs.length,
      byLevel: {
        internship: filteredJobs.filter(j => (j.experienceLevel || '').toLowerCase().includes('intern')).length,
        entry: filteredJobs.filter(j => /entry|junior/i.test(j.experienceLevel || '')).length,
        senior: filteredJobs.filter(j => (j.experienceLevel || '').toLowerCase().includes('senior')).length,
        other: 0
      }
    };
    stats.byLevel.other = Math.max(0, stats.total - (stats.byLevel.internship + stats.byLevel.entry + stats.byLevel.senior));

    res.json({
      success: true,
      jobs: filteredJobs,
      stats,
      fromCache: result.fromCache || false
    });
  } catch (err) {
    logger.error({ err: err.stack || err.message }, '[Jobs Route Error]');
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/jobs/refresh and POST /api/jobs/search (Forces fresh scrape)
router.post(['/refresh', '/search'], async (req, res) => {
  try {
    const { domain = 'all', keywords = '', location = 'Morocco', force = false } = req.body || {};
    const result = await searchJobs({
      domain,
      keywords,
      location,
      source: 'all',
      forceRefresh: true
    });
    const jobsCount = result.jobs ? result.jobs.length : 0;
    res.json({ success: true, message: 'Platform sweep refreshed', count: jobsCount, total: jobsCount });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/jobs/remote-morocco (Verified Worldwide/EMEA Entry-Level IT & No-Strict-Requirement Remote jobs accepting Morocco)
router.get('/remote-morocco', async (req, res) => {
  try {
    const {
      track = 'all',
      q = '',
      keywords = '',
      freshOnly = 'false',
      limit = '80',
      refresh = 'false'
    } = req.query;

    const profileUserId = req.user && !req.user.isGuest ? req.user.id : 'default';
    let userProfile = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(profileUserId, profileUserId);
    if (!userProfile && profileUserId !== 'default') {
      userProfile = db.prepare('SELECT * FROM user_profile WHERE id = ?').get('default');
    }

    const result = await searchRemoteMoroccoEntryJobs({
      track,
      keywords: keywords || q || '',
      freshOnly: freshOnly === 'true',
      limit: parseInt(limit, 10) || 80,
      forceRefresh: refresh === 'true'
    });

    const jobsWithMatch = (result.jobs || []).map(job => {
      const match = calculateMatchScore(job, userProfile);
      return {
        ...job,
        matchScore: match.matchScore,
        matchedSkills: match.matchedSkills,
        missingSkills: match.missingSkills
      };
    });

    // Persist top remote-morocco jobs to SQLite in background so CV Studio, Pitch & Deep Scan resolve them cleanly
    setImmediate(() => {
      try {
        const insertJob = db.prepare(`
          INSERT INTO jobs (
            id, external_id, title, company, location, is_remote, category, experience_level,
            contract_type, salary_range, description, tags_json, url, source, fingerprint,
            published_at, posted_at, date_raw, date_status, created_at, fetched_at, match_score, is_new
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT(fingerprint) DO UPDATE SET
            fetched_at = excluded.fetched_at,
            description = CASE WHEN LENGTH(excluded.description) > LENGTH(COALESCE(jobs.description, '')) THEN excluded.description ELSE jobs.description END
        `);
        const batch = db.transaction((items) => {
          const nowIso = new Date().toISOString();
          for (const j of items) {
            if (!j.fingerprint) continue;
            insertJob.run(
              j.id, j.id, j.title, j.company, j.location,
              j.remoteCategory || 'remote',
              j.experienceLevel || 'Entry Level / Junior',
              j.contractType || 'Remote',
              j.salary || '',
              j.description || j.descriptionSnippet || '',
              JSON.stringify(j.tags || []),
              j.url, j.source, j.fingerprint,
              j.postedAt || null, j.postedAt || null, j.dateRaw || null, j.dateStatus || 'unknown',
              nowIso, nowIso, j.matchScore || 70
            );
          }
        });
        batch(jobsWithMatch.slice(0, 40));
      } catch {}
    });

    res.json({
      success: true,
      jobs: jobsWithMatch,
      stats: result.stats,
      fromCache: result.fromCache || false
    });
  } catch (err) {
    logger.error({ err: err.message }, '[Remote Morocco Route Error]');
    res.status(500).json({ success: false, error: 'Failed to fetch Remote Morocco opportunities.' });
  }
});

// GET /api/jobs/vibe-coders (Dedicated Vibe Coder / AI-Native Builder / AI Agents / n8n Automation / No-Code MVP jobs & freelance gigs)
// Vibe Coders Hub is admin-only
router.get('/vibe-coders', authRequired, adminRequired, async (req, res) => {
  try {
    const {
      track = 'all',
      workType = 'all',
      moroccoOnly = 'false',
      q = '',
      keywords = '',
      tool = '',
      freshOnly = 'false',
      limit = '80',
      refresh = 'false'
    } = req.query;

    const profileUserId = req.user && !req.user.isGuest ? req.user.id : 'default';
    let userProfile = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(profileUserId, profileUserId);
    if (!userProfile && profileUserId !== 'default') {
      userProfile = db.prepare('SELECT * FROM user_profile WHERE id = ?').get('default');
    }

    const result = await fetchVibeCoderJobs({
      track,
      workType,
      moroccoOnly: moroccoOnly === 'true',
      q: keywords || q || '',
      tool,
      freshOnly: freshOnly === 'true',
      limit: parseInt(limit, 10) || 80,
      forceRefresh: refresh === 'true',
      profile: userProfile
    });

    // Background-persist top Vibe Coder jobs to SQLite so Deep Scan, Company Research, CV Studio & Cold Email resolve them cleanly
    setImmediate(() => {
      try {
        const insertJob = db.prepare(`
          INSERT INTO jobs (
            id, external_id, title, company, location, is_remote, category, experience_level,
            contract_type, salary_range, description, tags_json, url, source, fingerprint,
            published_at, posted_at, date_raw, date_status, created_at, fetched_at, match_score, is_new
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          ON CONFLICT(fingerprint) DO UPDATE SET
            fetched_at = excluded.fetched_at,
            description = CASE WHEN LENGTH(excluded.description) > LENGTH(COALESCE(jobs.description, '')) THEN excluded.description ELSE jobs.description END
        `);
        const batch = db.transaction((items) => {
          const nowIso = new Date().toISOString();
          for (const j of items) {
            if (!j.fingerprint) continue;
            insertJob.run(
              j.id, j.id, j.title, j.company, j.location,
              j.vibeTrack || 'vibe-coders',
              j.experienceLevel || 'AI-Native Builder',
              j.contractType || 'Remote',
              j.salary || '',
              j.description || '',
              JSON.stringify(j.tags || []),
              j.url, j.source, j.fingerprint,
              j.postedAt || null, j.postedAt || null, j.dateRaw || null, j.dateStatus || 'parsed',
              nowIso, nowIso, j.matchScore || 75
            );
          }
        });
        batch((result.jobs || []).slice(0, 40));
      } catch {}
    });

    res.json({
      success: true,
      jobs: result.jobs || [],
      stats: result.stats,
      fromCache: result.fromCache || false
    });
  } catch (err) {
    logger.error({ err: err.message }, '[Vibe Coders Route Error]');
    res.status(500).json({ success: false, error: 'Failed to fetch Vibe Coders opportunities.' });
  }
});

// POST /api/jobs/research (Deep scrape job posting + extract exact tech stack + research company & find hiring emails)
const researchSchema = z.object({
  id: z.string().optional(),
  jobId: z.string().optional(),
  title: z.string().optional(),
  company: z.string().optional(),
  location: z.string().optional(),
  url: z.string().optional(),
  description: z.string().optional(),
  source: z.string().optional(),
  contract: z.string().optional(),
  experienceLevel: z.string().optional(),
  tags: z.array(z.string()).optional(),
  forceRefresh: z.boolean().optional().default(false)
});

router.post('/research', async (req, res) => {
  try {
    const body = researchSchema.parse(req.body || {});
    const lookupId = body.jobId || body.id || '';
    let dbJob = null;
    if (lookupId) {
      dbJob = db.prepare('SELECT * FROM jobs WHERE id = ? OR external_id = ?').get(lookupId, lookupId);
    }

    let dbTags = [];
    if (dbJob && dbJob.tags_json) {
      try { dbTags = JSON.parse(dbJob.tags_json); } catch {}
    }

    const jobPayload = {
      id: lookupId || (dbJob ? dbJob.id : ''),
      title: body.title || (dbJob ? dbJob.title : ''),
      company: body.company || (dbJob ? dbJob.company : ''),
      location: body.location || (dbJob ? dbJob.location : ''),
      url: body.url || (dbJob ? dbJob.url : ''),
      description: body.description || (dbJob ? dbJob.description : ''),
      source: body.source || (dbJob ? dbJob.source : ''),
      contract: body.contract || (dbJob ? dbJob.contract_type : ''),
      experienceLevel: body.experienceLevel || (dbJob ? dbJob.experience_level : ''),
      tags: Array.isArray(body.tags) && body.tags.length ? body.tags : dbTags
    };

    if (!jobPayload.title && !jobPayload.url && !jobPayload.company) {
      return res.status(400).json({ success: false, error: 'Job details (title, company, or url) are required for research.' });
    }

    const profileUserId = req.user && !req.user.isGuest ? req.user.id : 'default';
    let userProfile = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(profileUserId, profileUserId);
    if (!userProfile && profileUserId !== 'default') {
      userProfile = db.prepare('SELECT * FROM user_profile WHERE id = ?').get('default');
    }

    const research = await researchJobAndCompany(jobPayload, {
      forceRefresh: body.forceRefresh,
      userProfile
    });

    res.json(research);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(i => i.message).join(', ') });
    }
    logger.error({ err: err.message }, '[Job Research Route Error]');
    res.status(500).json({ success: false, error: 'Failed to research job and company.' });
  }
});

module.exports = router;
