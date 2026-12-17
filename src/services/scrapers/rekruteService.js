const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('Rekrute');

async function searchRekrute({ keywords = 'informatique', experienceLevel = 'all', limit = 25 } = {}) {
  try {
    let kw = (keywords || '').trim();
    if (/^software engineer$/i.test(kw)) kw = '';
    const extra = experienceLevel === 'internship' ? `&contractType=5&keyword=${encodeURIComponent(kw ? `stage ${kw}` : 'stage')}` : (experienceLevel === 'entry' ? `&workExperienceId%5B0%5D=2&workExperienceId%5B1%5D=3${kw ? `&keyword=${encodeURIComponent(kw)}` : ''}` : (kw ? `&keyword=${encodeURIComponent(kw)}` : ''));
    const jobs = [];
    await scraper.eachPage(page => `https://www.rekrute.com/offres.html?s=1&p=${page}&o=1&sectorId%5B0%5D=24${extra}`, 5, $ => {
      const cards = $('.post-id');
      cards.each((i, el) => {
        if (jobs.length >= limit) return false;
        const card = $(el);
        const titleEl = card.find('.titreJob');
        const title = titleEl.text().trim();
        let link = titleEl.attr('href');
        if (!title || !link) return;
        if (!link.startsWith('http')) link = 'https://www.rekrute.com' + link;

        const company = (card.find('img.photo').attr('alt') || card.find('img.photo').attr('title') || card.find('.info ul li a[href*="/recrutement-"]').first().text() || '').trim() || 'Entreprise Confidentielle (Maroc)';
        const location = card.find('.info ul li:contains("Région")').text().replace('Région :', '').trim() ||
                         card.find('.info ul li:contains("Ville")').text().replace('Ville :', '').trim() || 'Casablanca / Maroc';

        const job = scraper.normalize({
          id: `rekrute-${card.attr('id') || Math.random().toString(36).slice(2, 8)}`,
          title, company, location, url: link,
          datePosted: card.find('.date').text().trim(),
          logo: card.find('img').attr('src') || '',
          remote: false,
          tags: ['rekrute', 'morocco', 'it'],
          descriptionSnippet: card.find('.text-info').text().trim()
        });

        if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship' && !/\b(stage|pfe|stagiaire)\b/i.test(title)) return;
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

module.exports = { searchRekrute };
