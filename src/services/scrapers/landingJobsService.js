const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('Landing.jobs (EU)');

function extractCompanyFromUrl(url) {
  const m = String(url || '').match(/landing\.jobs\/at\/([^/]+)/i);
  return m ? m[1].replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'European Tech Company';
}

async function searchLandingJobs({ keywords = '', experienceLevel = 'all', limit = 20 } = {}) {
  try {
    const items = await scraper.fetchJson('https://landing.jobs/api/v1/jobs?limit=50');
    if (!Array.isArray(items)) return [];
    const kwTokens = keywords.toLowerCase().trim().split(/\s+/).filter((t) => t.length > 2 && t !== 'or');
    const jobs = [];
    for (const item of items) {
      if (jobs.length >= limit || !item?.title || !item?.url) continue;
      const tags = Array.isArray(item.tags) ? item.tags.map(String) : [];
      const hay = `${item.title} ${tags.join(' ')} ${item.role_description || ''} ${item.main_requirements || ''}`.toLowerCase();
      if (kwTokens.length && !kwTokens.some((tok) => hay.includes(tok))) continue;
      const locs = Array.isArray(item.locations) ? item.locations.map((l) => [l.city, l.country_code].filter(Boolean).join(', ')).filter(Boolean) : [];
      const salary = item.gross_salary_low && item.gross_salary_high ? `${item.gross_salary_low}-${item.gross_salary_high} ${item.currency_code || 'EUR'}` : null;
      const job = scraper.normalize({
        id: `landingjobs-${item.id}`,
        title: item.title,
        company: extractCompanyFromUrl(item.url),
        location: locs.join(' / ') || (item.remote ? 'Remote (Europe)' : 'Europe'),
        url: item.url,
        date: item.published_at || item.created_at || null,
        remote: Boolean(item.remote),
        salary,
        tags: [...tags, ...(item.relocation_paid ? ['relocation-paid'] : []), 'europe'],
        descriptionSnippet: item.role_description || item.main_requirements || ''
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

module.exports = { searchLandingJobs };
