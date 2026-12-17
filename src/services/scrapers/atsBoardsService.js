const { BaseScraper, matchesKeywords } = require('./baseScraper');
const scraper = new BaseScraper('ATS Boards (Greenhouse/Lever)');

// Public job-board APIs. Add a company here by its board token (the name in its jobs URL).
const GREENHOUSE = ['canonical', 'wikimedia', 'mozilla', 'gitlab', 'stripe', 'consensys', 'turing', 'brave'];
const LEVER = ['contentsquare', 'swile', 'pigment', 'toptal'];

const MOROCCO = /morocco|maroc|casablanca|rabat|tanger|tangier|marrakech|agadir|kenitra|oujda|\bfes\b|\bfès\b/i;
const MARKER = /remote|home[\s-]?based|work from home|t[ée]l[ée]travail|roles?|worldwide|anywhere|global|emea|international|(?<!south\s)africa/gi;

// Open to someone in Morocco: based in Morocco, or one location entry made only of
// remote/open-region words ("Home based - EMEA", "Global - Remote", "Remote").
// "Remote Germany", "Remote, Germany, EMEA" or "South Africa" name a country, so they are out.
function moroccoEligible(location = '', workplaceType = '') {
  if (MOROCCO.test(location)) return true;
  if (!location.trim()) return workplaceType === 'remote';
  return location.split(/[;|]/).some(part => /\S/.test(part) && part.replace(MARKER, '').replace(/[\s,()\-–/]+/g, '') === ''
    && (/remote|home|anywhere|worldwide|global/i.test(part) || workplaceType === 'remote'));
}

const boardJobs = (ats, token) => (ats === 'gh'
  ? scraper.fetchJson(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`).then(d => (d.jobs || []).map(j => ({ title: j.title, location: j.location?.name || '', url: j.absolute_url, date: j.first_published || j.updated_at, company: j.company_name || token })))
  : scraper.fetchJson(`https://api.lever.co/v0/postings/${token}?mode=json`).then(d => (Array.isArray(d) ? d : []).map(j => ({ title: j.text, location: j.categories?.location || '', workplaceType: j.workplaceType, url: j.hostedUrl, date: j.createdAt ? new Date(j.createdAt).toISOString() : null, company: token, snippet: (j.descriptionPlain || '').slice(0, 260) })))
).catch(() => []);

async function searchAtsBoards({ keywords = '', experienceLevel = 'all', limit = 60 } = {}) {
  const boards = [...GREENHOUSE.map(t => ['gh', t]), ...LEVER.map(t => ['lv', t])];
  const perBoard = (await Promise.all(boards.map(([ats, t]) => boardJobs(ats, t))))
    .map(list => list.filter(j => j.title && j.url && moroccoEligible(j.location, j.workplaceType) && matchesKeywords(keywords, j.title)));
  // Round-robin across companies so one big board (Canonical) does not fill the whole limit
  const all = Array.from({ length: Math.max(0, ...perBoard.map(l => l.length)) }, (_, i) => perBoard.map(l => l[i]).filter(Boolean)).flat();
  const jobs = [];
  for (const j of all) {
    if (jobs.length >= limit) break;
    const company = j.company.charAt(0).toUpperCase() + j.company.slice(1);
    const job = scraper.normalize({ id: `ats-${Buffer.from(j.url).toString('hex').slice(-16)}`, title: j.title, company, location: j.location || 'Remote', url: j.url, date: j.date, remote: !MOROCCO.test(j.location), tags: ['ats', 'remote-emea', 'morocco-eligible'], descriptionSnippet: j.snippet || '' });
    if (experienceLevel === 'internship' && job.experienceLevel !== 'Internship') continue;
    if (experienceLevel === 'entry' && !['Entry Level / Junior', 'Entry / Mid', 'Internship'].includes(job.experienceLevel)) continue;
    if (experienceLevel === 'senior' && job.experienceLevel !== 'Senior') continue;
    jobs.push(job);
  }
  return jobs;
}

module.exports = { searchAtsBoards, moroccoEligible };
