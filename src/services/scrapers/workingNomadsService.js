const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('WorkingNomads');

async function searchWorkingNomads({ keywords = '', experienceLevel = 'all', limit = 20 } = {}) {
  try {
    const items = await scraper.fetchJson('https://www.workingnomads.com/api/exposed_jobs/');
    if (!Array.isArray(items)) return [];

    const kwTokens = keywords.toLowerCase().trim().split(/\s+/).filter((t) => t.length > 2 && t !== 'or');
    const jobs = [];

    for (const item of items) {
      if (jobs.length >= limit) break;
      if (!item?.title || !item?.url) continue;

      const tags = typeof item.tags === 'string'
        ? item.tags.split(',').map((t) => t.trim()).filter(Boolean)
        : [];
      const haystack = `${item.title} ${item.category_name || ''} ${tags.join(' ')} ${item.description || ''}`.toLowerCase();

      if (kwTokens.length && !kwTokens.some((tok) => haystack.includes(tok))) continue;

      const job = scraper.normalize({
        id: `workingnomads-${Buffer.from(item.url).toString('base64url').slice(0, 16)}`,
        title: item.title,
        company: item.company_name || 'Remote Startup',
        location: item.location || 'Remote Worldwide',
        url: item.url,
        date: item.pub_date || null,
        remote: true,
        tags: [...tags, 'remote', 'abroad'],
        descriptionSnippet: item.description || ''
      });

      if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship') continue;
      if (experienceLevel === 'entry' && !['Entry Level / Junior', 'Internship'].includes(job.experienceLevel)) continue;
      if (experienceLevel === 'senior' && job.experienceLevel !== 'Senior') continue;

      jobs.push(job);
    }
    return jobs;
  } catch (err) {
    return [];
  }
}

module.exports = { searchWorkingNomads };
