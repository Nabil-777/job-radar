const { scrapeJobs } = require('ts-jobspy');
const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('Indeed');

async function searchIndeed({ keywords = 'software engineer', location = '', experienceLevel = 'all', workType = 'all', limit = 15 } = {}) {
  try {
    const isMa = /morocco|maroc/i.test(location);
    const isRemote = workType === 'remote' || (location && location.toLowerCase().includes('remote'));
    const jobType = experienceLevel === 'internship' && !isMa ? 'internship' : undefined;
    const kw = isMa && /^software engineer$/i.test(keywords.trim()) ? '' : keywords.trim();
    const searchTerm = experienceLevel === 'internship'
      ? (isMa ? `stage OR PFE OR intern ${kw || 'développeur OR informatique'}`.trim() : `${kw || 'software engineer'} intern`)
      : (experienceLevel === 'entry' && !/junior|entry|débutant/i.test(kw) ? (isMa ? `${kw || 'développeur'} junior OR débutant` : `${kw || 'software engineer'} junior`) : (kw || (isMa ? 'développeur OR software' : 'software engineer')));

    const res = await scrapeJobs({
      sites: ['indeed'],
      searchTerm,
      country: isMa ? 'morocco' : undefined,
      location: isRemote ? 'Remote' : (location === 'Worldwide' ? '' : location),
      isRemote: isRemote ? true : undefined,
      jobType,
      resultsWanted: Math.min(limit, 20),
      timeoutMs: 10000
    });

    return (res?.jobs || []).filter(j => j.title && j.jobUrl).slice(0, limit).map(item => scraper.normalize({
      id: item.id || `in-${Buffer.from(item.title + (item.company || '')).toString('hex').slice(0, 10)}`,
      title: item.title,
      company: item.company || 'Unknown Company',
      location: item.location || (isRemote ? 'Remote' : 'Location Not Specified'),
      url: item.jobUrlDirect || item.jobUrl,
      datePosted: item.datePosted || 'Recently',
      remote: isRemote || Boolean(item.location && item.location.toLowerCase().includes('remote')),
      salary: item.salary?.min ? `$${item.salary.min.toLocaleString()} - $${item.salary.max?.toLocaleString()} ${item.salary.currency || ''}` : '',
      tags: [item.site || 'indeed'],
      descriptionSnippet: item.description || ''
    })).filter(job => (experienceLevel !== 'internship' || job.experienceLevel === 'Internship' || /\b(stage|pfe|stagiaire|intern|internship)\b/i.test(job.title)) && (experienceLevel !== 'entry' || ['Entry Level / Junior', 'Entry / Mid', 'Internship'].includes(job.experienceLevel)));
  } catch (err) {
    return [];
  }
}

module.exports = { searchIndeed };
