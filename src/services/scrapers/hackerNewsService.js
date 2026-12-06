const { BaseScraper } = require('./baseScraper');
const scraper = new BaseScraper('HackerNews (YC)');

async function searchHackerNews({ keywords = '', experienceLevel = 'all', limit = 15 } = {}) {
  try {
    const stories = await scraper.fetchJson('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=6');
    const thread = (stories?.hits || []).find((h) => /who is hiring/i.test(h.title || ''));
    if (!thread?.objectID) return [];
    const data = await scraper.fetchJson(`https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_${thread.objectID}&hitsPerPage=60`);
    const kwTokens = keywords.toLowerCase().trim().split(/\s+/).filter((t) => t.length > 2 && t !== 'or');
    const threadId = Number(thread.objectID);
    const jobs = [];
    for (const c of data?.hits || []) {
      if (jobs.length >= limit) break;
      if (c.parent_id !== threadId || !c.comment_text) continue;
      const rawText = c.comment_text.replace(/<[^>]*>?/gm, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#x2F;/g, '/').replace(/\s+/g, ' ').trim();
      if (kwTokens.length && !kwTokens.some((tok) => rawText.toLowerCase().includes(tok))) continue;
      const parts = rawText.slice(0, 140).split('|').map((p) => p.trim());
      const job = scraper.normalize({
        id: `hn-${c.objectID}`,
        title: parts[1] || 'Software / AI Engineer',
        company: parts[0] || 'Tech Startup (YC)',
        location: parts[2] || 'Remote / Hybrid',
        url: `https://news.ycombinator.com/item?id=${c.objectID}`,
        date: c.created_at || null,
        remote: /remote/i.test(rawText),
        tags: ['y-combinator', 'who-is-hiring', 'startup', 'abroad'],
        descriptionSnippet: rawText.slice(0, 260)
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

module.exports = { searchHackerNews };
