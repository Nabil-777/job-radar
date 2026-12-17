const { BaseScraper, matchesKeywords } = require('./baseScraper');
const scraper = new BaseScraper('Dreamjob.ma');

async function searchDreamjob({ keywords = '', experienceLevel = 'all', limit = 15 } = {}) {
  try {
    const rawKw = /^software engineer$/i.test(keywords.trim()) ? '' : keywords.trim();
    const kw = experienceLevel === 'internship' ? (rawKw ? `stage ${rawKw}` : 'stage informatique') : (rawKw || 'informatique');
    const jobs = [];
    await scraper.eachPage(page => page === 1 ? `https://www.dreamjob.ma/?s=${encodeURIComponent(kw)}` : `https://www.dreamjob.ma/page/${page}/?s=${encodeURIComponent(kw)}`, 3, $ => {
      const cards = $('article, .post, .entry-title');
      cards.each((i, el) => {
        if (jobs.length >= limit) return false;
        const a = $(el).is('a') ? $(el) : $(el).find('a').first();
        const title = a.text().replace(/\s+/g, ' ').trim();
        const link = a.attr('href');
        if (!title || !link || !link.startsWith('http') || title.length < 12) return;
        if (!matchesKeywords(rawKw, title)) return;

        const words = title.split(' ');
        const company = (words.length > 0 && words[0].length > 2) ? words[0] : 'Recrutement Maroc';

        const job = scraper.normalize({
          id: `dreamjob-${Buffer.from(link).toString('hex').slice(0, 10)}`,
          title,
          company,
          location: 'Maroc',
          url: link,
          datePosted: $(el).find('time, .date').text().trim(),
          remote: false,
          tags: ['dreamjob', 'maroc'],
          descriptionSnippet: $(el).find('p, .entry-content').text().trim() || title
        });

        if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship' && !/\b(stage|pfe|stagiaire|intern)\b/i.test(title)) return;
        if (experienceLevel === 'entry' && !['Entry Level / Junior', 'Entry / Mid', 'Internship'].includes(job.experienceLevel)) return;
        if (experienceLevel === 'senior' && job.experienceLevel !== 'Senior') return;

        if (!jobs.some(j => j.url === job.url)) jobs.push(job);
      });
      return cards.length;
    }, () => jobs.length >= limit);
    return jobs;
  } catch (err) {
    return [];
  }
}

module.exports = { searchDreamjob };
