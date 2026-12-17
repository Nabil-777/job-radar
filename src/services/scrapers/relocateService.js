const { BaseScraper, matchesKeywords } = require('./baseScraper');
const scraper = new BaseScraper('Relocate.me (Visa)');

async function searchRelocate({ keywords = '', experienceLevel = 'all', limit = 20 } = {}) {
  try {
    // Generic query → browse the full list and filter locally; else use the site search
    const q = /^(software engineer|developer)?$/i.test(keywords.trim()) ? '' : keywords.trim();
    const jobs = [];
    await scraper.eachPage(page => `https://relocate.me/search?page=${page}${q ? `&query=${encodeURIComponent(q)}` : ''}`, 3, $ => {
      // 2026 markup: <li class="sn-row"> rows; skip the featured paid-listing row
      const rows = $('li.sn-row').not('.sn-row--featured');
      rows.each((i, el) => {
        if (jobs.length >= limit) return false;
        const card = $(el);
        const titleEl = card.find('.sn-row__title a').first();
        const href = titleEl.attr('href');
        const city = titleEl.find('.sn-row__city').text().replace(/^in\s+/i, '').trim();
        const title = titleEl.clone().children().remove().end().text().replace(/\s+/g, ' ').trim();
        if (!title || !href || /paid-option/.test(href)) return;
        const url = href.startsWith('http') ? href : `https://relocate.me${href}`;
        const facts = card.find('.sn-fact').map((j, f) => $(f).text().replace(/\s+/g, ' ').trim()).get();
        const company = facts[1] || 'Tech Company';
        const preview = card.find('.sn-row__preview').text().replace(/\s+/g, ' ').trim();
        if (!matchesKeywords(keywords, title, company, preview)) return;

        const job = scraper.normalize({
          id: `relocate-${Buffer.from(url).toString('hex').slice(0, 10)}`,
          title,
          company,
          location: [city, facts[0]].filter(Boolean).join(', ') || 'Europe (Visa Sponsored)',
          url,
          remote: false,
          tags: ['visa-sponsorship', 'relocation', 'europe'],
          descriptionSnippet: preview
        });
        if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship') return;
        if (experienceLevel === 'entry' && !['Entry Level / Junior', 'Internship'].includes(job.experienceLevel)) return;
        if (experienceLevel === 'senior' && job.experienceLevel !== 'Senior') return;
        if (!jobs.some(j => j.url === job.url)) jobs.push(job);
      });
      return rows.length;
    }, () => jobs.length >= limit);
    return jobs;
  } catch (err) {
    return [];
  }
}

module.exports = { searchRelocate };
