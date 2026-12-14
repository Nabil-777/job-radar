const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('Joblia.ma');

async function searchJoblia({ keywords = '', experienceLevel = 'all', limit = 15 } = {}) {
  try {
    const rawKw = /^software engineer$/i.test(keywords.trim()) ? '' : keywords.trim();
    const q = experienceLevel === 'internship' ? (rawKw ? `PFE ${rawKw}` : 'PFE') : (rawKw || 'informatique');
    const urls = [`https://joblia.ma/?s=${encodeURIComponent(q)}`];
    if (!rawKw && experienceLevel !== 'senior') urls.push('https://joblia.ma/?s=UM6P');

    const seen = new Set();
    const jobs = [];
    const techRx = /dev|dével|inform|soft|data|cloud|web|mobile|cyber|réseau|système|logiciel|full.?stack|devops|qa|tech|\bia\b|ai\b|llm|um6p|pfe|stage|ingénieur/i;
    const skipRx = /\b(postdoc|professeur|cabin crew|accueil|secrétaire|marketing|rh\b|comptab)/i;

    for (const url of urls) {
      if (jobs.length >= limit) break;
      const $ = await scraper.fetchHtml(url);
      $('h2 a, h3 a, article a').each((_, el) => {
        if (jobs.length >= limit) return false;
        const link = $(el).attr('href') || '';
        const title = $(el).text().replace(/\s+/g, ' ').trim();
        if (!link.includes('/offres-emploi/') || seen.has(link) || title.length < 12) return;
        if (!rawKw && !techRx.test(title)) return;
        if (skipRx.test(title) && !/\b(it|data|dev|ia|ai|cloud|devops|qa|informatique|ingénieur)\b/i.test(title)) return;
        seen.add(link);

        const m = title.match(/^(?:L['’])?([A-ZÀ-ÿ0-9][\wÀ-ÿ&\-\s]{1,28}?)\s+(?:recrute|propose|ouvre|lance)/i);
        const card = $(el).closest('article, div');
        const job = scraper.normalize({
          id: `joblia-${Buffer.from(link).toString('base64url').slice(0, 14)}`,
          title, company: m ? m[1].trim() : 'Recrutement Maroc',
          location: /benguerir|ben guerir|um6p/i.test(title) ? 'Ben Guerir, Maroc' : 'Maroc',
          url: link, date: card.find('time').attr('datetime') || card.find('time, .date').text().trim() || null,
          remote: /remote|télétravail|hybride/i.test(title),
          tags: ['joblia', 'maroc', /um6p/i.test(title) ? 'um6p' : 'pfe'],
          descriptionSnippet: card.find('p').first().text().replace(/\s+/g, ' ').trim() || title
        });
        if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship' && !/\b(stage|pfe|stagiaire|intern)\b/i.test(title)) return;
        if (experienceLevel === 'entry' && !['Entry Level / Junior', 'Entry / Mid', 'Internship'].includes(job.experienceLevel)) return;
        if (experienceLevel === 'senior' && job.experienceLevel !== 'Senior') return;
        jobs.push(job);
      });
    }
    return jobs;
  } catch (err) { return []; }
}
module.exports = { searchJoblia };
