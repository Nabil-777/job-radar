const express = require('express');
const { z } = require('zod');
const { db } = require('../db/database');
const { generateAIPitch, generateTailoredCV, polishResumeText, suggestFittingProject } = require('../services/aiService');
const { generateTailoredResume, detectLanguage } = require('../services/cvGeneratorService');
const { parseResumeText } = require('../services/cvParserService');
const { hasAnyLlmProvider } = require('../services/llmClient');
const { authRequired } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(authRequired);

const pitchRequestSchema = z.object({
  job: z.object({
    title: z.string().optional(),
    company: z.string().optional(),
    location: z.string().optional(),
    experienceLevel: z.string().optional(),
    description: z.string().optional(),
    companySummary: z.string().optional(),
    mustHaveSkills: z.array(z.string()).optional(),
    applicationTip: z.string().optional(),
    tags: z.array(z.string()).optional()
  }).optional(),
  jobId: z.string().optional(),
  format: z.string().optional(),
  templateId: z.string().optional(),
  jobTitle: z.string().optional(),
  company: z.string().optional(),
  location: z.string().optional(),
  language: z.string().optional().default('auto'),
  tone: z.enum(['natural', 'direct', 'formal']).optional().default('natural'),
  addressGaps: z.boolean().optional().default(true),
  template: z.string().optional().default('jake-ats'),
  sectionToggles: z.any().optional(),
  designSettings: z.any().optional(),
  boostKeywords: z.array(z.string().max(80)).max(25).optional().default([]),
  boostMode: z.enum(['skills_and_projects', 'skills_only']).optional().default('skills_and_projects'),
  customProjects: z.array(z.object({
    name: z.string().min(2).max(120),
    role: z.string().max(80).optional(),
    technologies: z.array(z.string().max(60)).max(12).optional().default([]),
    bullets: z.array(z.string().min(4).max(360)).min(1).max(5),
    buildTip: z.string().max(300).optional()
  })).max(3).optional().default([]),
  autoFitOpportunity: z.boolean().optional().default(false),
  replaceLeastRelevantProject: z.boolean().optional().default(false),
  customNotes: z.string().optional(),
  regenerate: z.boolean().optional(),
  rawCvText: z.string().optional(),
  targetRole: z.string().optional(),
  targetCompany: z.string().optional(),
  targetDescription: z.string().optional()
});

async function resolveCandidateProfile(userId) {
  let row = db.prepare('SELECT * FROM user_profile WHERE user_id = ? OR id = ?').get(userId, userId);
  if ((!row || !row.structured_cv_json || row.structured_cv_json.length < 500) && userId === 'default' && (!row || !row.raw_cv_text || row.raw_cv_text.length < 250)) {
    const demo = db.prepare("SELECT * FROM user_profile WHERE id = 'usr_demo_account'").get();
    if (demo && demo.structured_cv_json) row = demo;
  }
  if (row && (!row.structured_cv_json || row.structured_cv_json.length < 200) && row.raw_cv_text && row.raw_cv_text.length > 200) {
    try {
      const parsed = await parseResumeText(row.raw_cv_text);
      const serialized = JSON.stringify(parsed);
      row = { ...row, structured_cv_json: serialized };
      db.prepare('UPDATE user_profile SET structured_cv_json = ? WHERE id = ?').run(serialized, row.id);
    } catch (e) { /* keep existing row */ }
  }
  return row || {
    full_name: 'Tech Candidate',
    title: 'Software Developer',
    location: 'Morocco',
    skills_json: '["JavaScript","Python","React","Node.js","SQL","Docker"]'
  };
}

function enrichWithCachedIntel(job, jobId) {
  try {
    const intelRow = jobId
      ? db.prepare('SELECT full_description, intel_json FROM job_intelligence WHERE job_id = ? OR job_key = ?').get(jobId, jobId)
      : (job.url ? db.prepare('SELECT full_description, intel_json FROM job_intelligence WHERE url = ?').get(job.url) : null);
    if (!intelRow) return job;

    const intel = JSON.parse(intelRow.intel_json || '{}');
    const richDesc = (intelRow.full_description && intelRow.full_description.length > String(job.description || '').length)
      ? intelRow.full_description
      : job.description;
    const extraTags = [
      ...(intel.techStack?.mustHave || []),
      ...(intel.techStack?.niceToHave || [])
    ];
    return {
      ...job,
      company: (intel.company?.name && !/^entreprise confidentielle/i.test(intel.company.name)) ? intel.company.name : job.company,
      description: richDesc || job.description || '',
      companySummary: job.companySummary || intel.company?.summary || '',
      mustHaveSkills: (job.mustHaveSkills && job.mustHaveSkills.length) ? job.mustHaveSkills : (intel.techStack?.mustHave || []),
      applicationTip: job.applicationTip || intel.applicationTip || '',
      tags: [...new Set([...(job.tags || []), ...extraTags])]
    };
  } catch {
    return job;
  }
}

function resolveJobData(body) {
  if (body.job) {
    return enrichWithCachedIntel(body.job, body.jobId || body.job.id);
  }
  if (body.jobId) {
    const dbJob = db.prepare('SELECT * FROM jobs WHERE id = ? OR external_id = ?').get(body.jobId, body.jobId);
    if (dbJob) {
      let tags = [];
      try {
        tags = dbJob.tags_json ? JSON.parse(dbJob.tags_json) : [];
      } catch (e) {}
      return enrichWithCachedIntel({
        title: dbJob.title,
        company: dbJob.company,
        location: dbJob.location || 'Morocco / Remote',
        experienceLevel: dbJob.experience_level || 'Entry / Mid',
        description: dbJob.description || '',
        url: dbJob.url || '',
        tags
      }, body.jobId);
    }
    // Check job_intelligence even if job wasn't persisted in top-30 jobs table
    const intelRow = db.prepare('SELECT company, url, full_description, intel_json FROM job_intelligence WHERE job_id = ? OR job_key = ?').get(body.jobId, body.jobId);
    if (intelRow) {
      try {
        const intel = JSON.parse(intelRow.intel_json || '{}');
        return {
          title: intel.title || body.targetRole || body.jobTitle || 'Software Engineer',
          company: intel.company?.name || intelRow.company || body.company || '',
          location: intel.location || body.location || 'Morocco / Remote',
          description: intelRow.full_description || '',
          companySummary: intel.company?.summary || '',
          mustHaveSkills: intel.techStack?.mustHave || [],
          applicationTip: intel.applicationTip || '',
          url: intelRow.url || '',
          tags: intel.techStack?.allDetected || []
        };
      } catch {}
    }
  }
  return {
    title: body.targetRole || body.jobTitle || 'Software Engineer',
    company: body.targetCompany || body.company || '',
    location: body.location || 'Morocco / Remote',
    description: body.targetDescription || ''
  };
}

// POST /api/ai/pitch
router.post('/pitch', async (req, res) => {
  try {
    const body = pitchRequestSchema.parse(req.body);
    const job = resolveJobData(body);
    const userId = req.user?.id || 'default';
    const profile = await resolveCandidateProfile(userId);
    const resolvedLang = (!body.language || body.language === 'auto')
      ? (detectLanguage('auto', job) === 'fr' ? 'French' : 'English')
      : body.language;

    const result = await generateAIPitch({
      job,
      profile,
      language: resolvedLang,
      customNotes: body.customNotes || '',
      tone: body.tone || 'natural',
      addressGaps: body.addressGaps !== false
    });

    let pitch = result.coverLetter;
    if (body.format === 'linkedin') {
      pitch = result.linkedinNote || result.coverLetter;
    } else if (body.format === 'email') {
      pitch = result.coldEmail || result.coverLetter;
    } else if (body.format === 'cv') {
      pitch = Array.isArray(result.cvTips) ? result.cvTips.map(t => `• ${t}`).join('\n') : '';
    }

    res.json({
      ...result,
      pitch,
      pitchContent: pitch,
      byokRequired: Boolean(req.user?.role !== 'admin' && !hasAnyLlmProvider())
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(e => e.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/ai/tailored-cv (Fact-Preserving ATS-Optimized A4 Resume Generator)
router.post('/tailored-cv', async (req, res) => {
  try {
    const body = pitchRequestSchema.parse(req.body);
    const job = resolveJobData(body);
    const userId = req.user?.id || 'default';
    let profile = await resolveCandidateProfile(userId);

    if (body.rawCvText) {
      const parsed = await parseResumeText(body.rawCvText);
      profile = {
        ...profile,
        structured_cv_json: parsed,
        raw_cv_text: body.rawCvText
      };
    }

    const templateMap = {
      'jake': 'jake-ats',
      'morocco': 'morocco-pfe',
      'modern': 'modern-split',
      'timeline': 'timeline',
      'swiss': 'swiss',
      'minimalist': 'minimalist'
    };
    const finalTemplate = templateMap[body.templateId] || body.template || 'jake-ats';

    const result = await generateTailoredResume({
      job,
      profile,
      language: body.language || 'auto',
      template: finalTemplate,
      customNotes: body.customNotes || '',
      sectionToggles: body.sectionToggles || {},
      designSettings: body.designSettings || {},
      boostKeywords: body.boostKeywords || [],
      boostMode: body.boostMode || 'skills_and_projects',
      customProjects: body.customProjects || [],
      autoFitOpportunity: Boolean(body.autoFitOpportunity),
      replaceLeastRelevantProject: Boolean(body.replaceLeastRelevantProject),
      regenerate: Boolean(body.regenerate)
    });

    const resumeJson = result.tailoredResumeJson;
    const personalInfo = {
      name: resumeJson.basics.fullName,
      email: resumeJson.basics.email,
      phone: resumeJson.basics.phone,
      location: resumeJson.basics.location,
      linkedin: resumeJson.basics.links?.linkedin || '',
      github: resumeJson.basics.links?.github || '',
      portfolio: resumeJson.basics.links?.portfolio || ''
    };

    const header = {
      fullName: resumeJson.basics.fullName,
      jobTitle: resumeJson.header.jobTitle,
      email: resumeJson.basics.email,
      phone: resumeJson.basics.phone,
      location: resumeJson.basics.location,
      linkedin: resumeJson.basics.links?.linkedin || '',
      github: resumeJson.basics.links?.github || ''
    };

    const skillsGrouped = (resumeJson.skillGroups && resumeJson.skillGroups.length)
      ? resumeJson.skillGroups.map(g => ({ category: g.category, items: g.items }))
      : [
          { category: "Langages", items: resumeJson.skills.languages || [] },
          { category: "Frameworks & Bibliothèques", items: resumeJson.skills.frameworks || [] },
          { category: "Cloud, DevOps & Architecture", items: resumeJson.skills.cloudDevOps || [] },
          { category: "Bases de données", items: resumeJson.skills.databases || [] }
        ];

    const experienceFormatted = (resumeJson.workExperience || []).map(exp => ({
      role: exp.role,
      title: exp.role,
      company: exp.company,
      location: exp.location,
      startDate: exp.startDate,
      endDate: exp.endDate,
      highlights: exp.bullets || []
    }));

    const projectsFormatted = (resumeJson.projects || []).map(proj => ({
      name: proj.name,
      role: proj.role || '',
      techStack: proj.technologies || [],
      technologies: proj.technologies || [],
      highlights: proj.bullets || []
    }));

    const educationFormatted = (resumeJson.education || []).map(edu => ({
      degree: edu.degree,
      institution: edu.institution,
      school: edu.institution,
      location: edu.location,
      startDate: edu.startDate,
      endDate: edu.endDate,
      graduationDate: edu.endDate,
      highlights: edu.highlights || edu.details || []
    }));

    const spokenLanguagesFormatted = (resumeJson.spokenLanguages || []).map(l => ({
      language: l.language,
      fluency: l.fluency
    }));

    const cvFormatted = {
      header,
      personalInfo,
      jobTitle: resumeJson.header.jobTitle,
      summary: resumeJson.basics.summary,
      headline: resumeJson.basics.headline,
      skills: skillsGrouped,
      skillGroups: resumeJson.skillGroups,
      spokenLanguages: spokenLanguagesFormatted,
      experience: experienceFormatted,
      projects: projectsFormatted,
      education: educationFormatted,
      skillsByCategory: {
        languages: resumeJson.skills.languages || [],
        frameworks: resumeJson.skills.frameworks || [],
        databases: resumeJson.skills.databases || [],
        tools: [
          ...(resumeJson.skills.cloudDevOps || []),
          ...(resumeJson.skills.engineeringPractices || [])
        ],
        aiCyberData: resumeJson.skills.aiCyberData || []
      }
    };

    res.json({
      success: true,
      targetLanguage: result.targetLanguage,
      template: result.template,
      header,
      summary: resumeJson.basics.summary,
      skills: skillsGrouped,
      experience: experienceFormatted,
      projects: projectsFormatted,
      education: educationFormatted,
      spokenLanguages: spokenLanguagesFormatted,
      tailoredResumeJson: resumeJson,
      atsAnalysis: result.atsAnalysis,
      warnings: result.warnings || [],
      tailoringMetadata: result.tailoringMetadata || null,
      renderedHtml: result.renderedHtml,
      markdown: result.markdown,
      cv: cvFormatted,
      html: result.renderedHtml,
      // Backward compatibility object
      tailoredCv: {
        success: true,
        candidateName: resumeJson.basics.fullName,
        targetedTitle: resumeJson.basics.headline,
        summary: resumeJson.basics.summary,
        markdown: result.markdown,
        matchScore: result.atsAnalysis.score,
        matchedSkills: result.atsAnalysis.matchedKeywords,
        missingSkills: result.atsAnalysis.missingKeywords,
        contact: {
          email: resumeJson.basics.email,
          phone: resumeJson.basics.phone,
          location: resumeJson.basics.location
        },
        skillsByCategory: {
          coreStack: resumeJson.skills.languages,
          frameworksAndDatabases: [
            ...(resumeJson.skills.frameworks || []),
            ...(resumeJson.skills.databases || [])
          ],
          toolsAndDevOps: resumeJson.skills.cloudDevOps
        },
        experience: resumeJson.workExperience,
        education: resumeJson.education,
        projects: resumeJson.projects
      }
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(e => e.message).join(', ') });
    }
    console.error('[Tailored CV Route Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Backward compatibility alias for /api/cover-letter/generate
router.post('/cover-letter', async (req, res) => {
  try {
    const { jobTitle, company, location, language = 'English', customNotes = '' } = req.body;
    if (!jobTitle || !company) {
      return res.status(400).json({ success: false, error: 'jobTitle and company are required' });
    }

    const userId = req.user?.id || 'default';
    const profile = await resolveCandidateProfile(userId);

    const result = await generateAIPitch({
      job: { title: jobTitle, company, location },
      profile,
      language,
      customNotes
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/ai/polish (Inline bullet / summary refiner inspired by magic-resume)
router.post('/polish', async (req, res) => {
  try {
    const schema = z.object({
      text: z.string().min(4).max(2000),
      mode: z.enum(['impact', 'concise', 'executive', 'translate']).optional().default('impact'),
      language: z.string().optional().default('fr'),
      jobTitle: z.string().optional().default(''),
      company: z.string().optional().default('')
    });
    const body = schema.parse(req.body);
    const result = await polishResumeText(body);
    res.json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(e => e.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/ai/suggest-project (Generate a portfolio-ready project tailored to the opportunity & its missing keywords)
router.post('/suggest-project', async (req, res) => {
  try {
    const schema = z.object({
      jobId: z.string().optional(),
      job: z.object({
        title: z.string().optional(),
        company: z.string().optional(),
        location: z.string().optional(),
        description: z.string().optional(),
        tags: z.array(z.string()).optional()
      }).optional(),
      missingKeywords: z.array(z.string().max(60)).max(20).optional().default([]),
      language: z.string().optional().default('fr')
    });
    const body = schema.parse(req.body || {});
    const job = resolveJobData(body);
    const userId = req.user?.id || 'default';
    const profile = await resolveCandidateProfile(userId);
    const result = await suggestFittingProject({
      job,
      profile,
      missingKeywords: body.missingKeywords,
      language: body.language
    });
    res.json(result);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ success: false, error: err.issues.map(e => e.message).join(', ') });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
