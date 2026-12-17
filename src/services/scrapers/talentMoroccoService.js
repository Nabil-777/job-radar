const { BaseScraper, matchesKeywords } = require('./baseScraper');
const scraper = new BaseScraper('Talent.com (Maroc)');

async function searchTalentMorocco({ keywords = '', experienceLevel = 'all', limit = 20 } = {}) {
  try {
    const rawKw = /^software engineer$/i.test(keywords.trim()) ? '' : keywords.trim();
    const kw = experienceLevel === 'internship' ? (rawKw ? `stage ${rawKw}` : 'stage informatique') : (rawKw || 'informatique');
    const jobs = [];
    await scraper.eachPage(page => `https://ma.talent.com/jobs?k=${encodeURIComponent(kw)}&l=Morocco${page > 1 ? `&p=${page}` : ''}`, 3, $ => {
      const cards = $('a[aria-label*="Voir plus for"], [class*="JobCard_readMoreLink"]');
      cards.each((i, el) => {
        if (jobs.length >= limit) return false;
        const aria = $(el).attr('aria-label') || '';
        const href = $(el).attr('href');
        if (!href) return;

        let title = '', company = 'Entreprise au Maroc';
        const match = aria.match(/Voir plus for (.+) at (.+)/i);
        if (match) {
          title = match[1].trim(); company = match[2].trim();
        } else {
          title = $(el).closest('[class*="JobCard"]').find('h2, [class*="title"]').text().trim();
        }
        if (!title || title === 'Voir plus') return;
        if (!matchesKeywords(rawKw, title, company)) return;

        const job = scraper.normalize({
          id: `talent-ma-${Buffer.from(href).toString('hex').slice(0, 10)}`,
          title, company, location: 'Maroc',
          url: href.startsWith('http') ? href : `https://ma.talent.com${href}`,
          remote: false,
          tags: ['talent.com', 'maroc']
        });

        if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship' && !/\b(stage|pfe|stagiaire|intern)\b/i.test(title)) return;
        if (experienceLevel === 'entry' && !['Entry Level / Junior', 'Entry / Mid', 'Internship'].includes(job.experienceLevel)) return;
        if (experienceLevel === 'senior' && job.experienceLevel !== 'Senior') return;
        if (!jobs.some(j => j.url === job.url)) jobs.push(job);
      });
      return cards.length;
    }, () => jobs.length >= limit);
    return jobs;
  } catch (err) { return []; }
}

module.exports = { searchTalentMorocco };
