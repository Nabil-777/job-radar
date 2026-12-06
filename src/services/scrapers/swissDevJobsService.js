const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('SwissDevJobs');
const readXmlTag = (b, t) => (b.match(new RegExp(`<${t}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${t}>`, 'i'))?.[1] || '').trim();

async function searchSwissDevJobs({ keywords = '', experienceLevel = 'all', limit = 20 } = {}) {
  try {
    const res = await scraper.fetchWithRetry('https://swissdevjobs.ch/job_feed.xml', { responseType: 'text' });
    const xml = typeof res?.data === 'string' ? res.data : '';
    if (!xml || !xml.includes('<job')) return [];
    const kwTokens = keywords.toLowerCase().trim().split(/\s+/).filter((t) => t.length > 2 && t !== 'or');
    const jobs = [];
    for (const raw of xml.split(/<job\b[^>]*>/i).slice(1)) {
      if (jobs.length >= limit) break;
      const block = raw.split(/<\/job>/i)[0] || '';
      const title = readXmlTag(block, 'title') || readXmlTag(block, 'name');
      const url = readXmlTag(block, 'url') || readXmlTag(block, 'link') || readXmlTag(block, 'apply_url');
      if (!title || !url) continue;
      const company = readXmlTag(block, 'company') || 'Swiss Tech Company';
      const city = readXmlTag(block, 'city') || readXmlTag(block, 'location') || 'Switzerland';
      const description = readXmlTag(block, 'description');
      const hay = `${title} ${company} ${city} ${description}`.toLowerCase();
      if (kwTokens.length && !kwTokens.some((tok) => hay.includes(tok))) continue;
      const job = scraper.normalize({
        id: `swissdev-${readXmlTag(block, 'id') || Math.random().toString(36).slice(2, 10)}`,
        title,
        company,
        location: `${city}, Switzerland`,
        url,
        date: readXmlTag(block, 'pubdate') || null,
        remote: /remote|home office/i.test(hay),
        salary: readXmlTag(block, 'salary') || null,
        tags: ['switzerland', 'europe', 'tech'],
        descriptionSnippet: description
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

module.exports = { searchSwissDevJobs };
