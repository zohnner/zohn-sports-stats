// TikTok clips registry (D-220): content/clips.json, read by the /follow page,
// the home "Latest clips" rail and story pages. Clips are links OUT to the
// TikTok post. Nothing here fetches TikTok, embeds a player or hotlinks a
// video file or thumbnail; the site shows text and links only.
//
// Shape: { accounts: [{handle, label, pitch}], clips: [{url, date, title,
// sport, account, teams?, story?}] }. `story` is "<sport>/<slug>" of a
// published SportStrata story; `teams` are the abbreviations stories use.

const ACCOUNTS = ['sportstrata', 'checkthetape_'];
const SPORTS = ['nfl', 'ncaaf', 'nba', 'ncaab', 'mlb', 'wnba'];
const URL_RE = /^https:\/\/www\.tiktok\.com\/@([a-z0-9_.]+)\/video\/(\d{8,25})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STORY_RE = /^(nfl|ncaaf|nba|ncaab|mlb|wnba)\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const TEAM_RE = /^[A-Z0-9]{2,5}$/;
const MAX_TITLE = 120;

function validateClip(c) {
    const errs = [];
    if (!c || typeof c !== 'object') return ['not an object'];
    const m = URL_RE.exec(String(c.url || ''));
    if (!m) errs.push(`url must be https://www.tiktok.com/@<account>/video/<id>: ${c.url}`);
    else if (!ACCOUNTS.includes(m[1])) errs.push(`url account @${m[1]} is not one of ours`);
    else if (c.account !== m[1]) errs.push(`account "${c.account}" does not match the url's @${m[1]}`);
    if (!DATE_RE.test(String(c.date || '')) || Number.isNaN(Date.parse(c.date))) errs.push(`date must be YYYY-MM-DD: ${c.date}`);
    if (typeof c.title !== 'string' || !c.title.trim()) errs.push('title is required');
    else if (c.title.length > MAX_TITLE) errs.push(`title over ${MAX_TITLE} chars`);
    if (!SPORTS.includes(c.sport)) errs.push(`sport must be one of ${SPORTS.join('/')}: ${c.sport}`);
    if (c.teams != null && (!Array.isArray(c.teams) || !c.teams.every(t => TEAM_RE.test(t)))) errs.push('teams must be uppercase abbreviations');
    if (c.story != null && !STORY_RE.test(c.story)) errs.push(`story must be "<sport>/<slug>": ${c.story}`);
    return errs;
}

function validateRegistry(reg) {
    const errs = [];
    if (!reg || !Array.isArray(reg.clips) || !Array.isArray(reg.accounts)) return ['needs accounts[] and clips[]'];
    for (const a of reg.accounts) if (!ACCOUNTS.includes(a && a.handle)) errs.push(`unknown account ${a && a.handle}`);
    const seen = new Set();
    reg.clips.forEach((c, i) => {
        for (const e of validateClip(c)) errs.push(`clips[${i}]: ${e}`);
        if (seen.has(c && c.url)) errs.push(`clips[${i}]: duplicate url`);
        seen.add(c && c.url);
    });
    return errs;
}

// Valid clips only, newest first. A bad row is dropped, never rendered.
function cleanClips(reg) {
    const list = (reg && Array.isArray(reg.clips)) ? reg.clips : [];
    return list.filter(c => validateClip(c).length === 0)
        .slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

// Clips for a page: the clip made from this story first, then clips about any
// of its teams, then (only with `fill`) the newest from the same sport.
function pickClips(reg, { story, teams, sport, limit = 3, fill = false } = {}) {
    const all = cleanClips(reg);
    const want = new Set((teams || []).map(t => String(t).toUpperCase()));
    const out = [];
    const push = c => { if (out.length < limit && !out.includes(c)) out.push(c); };
    if (story) all.filter(c => c.story === story).forEach(push);
    if (want.size) all.filter(c => c.sport === sport && (c.teams || []).some(t => want.has(t))).forEach(push);
    if (fill) all.filter(c => !sport || c.sport === sport).forEach(push);
    return out;
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

const SPORT_LABEL = { nfl: 'NFL', ncaaf: 'NCAAF', nba: 'NBA', ncaab: 'NCAAB', mlb: 'MLB', wnba: 'WNBA' };

function prettyDate(d) {
    const [y, m, day] = String(d).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// One clip row: a plain link out, labelled so a reader knows it leaves the site.
function clipRowHtml(c, { utm } = {}) {
    const href = utm ? `${c.url}?utm_source=sportstrata&utm_medium=${encodeURIComponent(utm)}` : c.url;
    return `<li class="clip-row"><a class="clip-link" href="${esc(href)}" target="_blank" rel="noopener">` +
        `<span class="clip-meta">${esc(SPORT_LABEL[c.sport] || '')} · <time datetime="${esc(c.date)}">${esc(prettyDate(c.date))}</time> · @${esc(c.account)}</span>` +
        `<span class="clip-title">${esc(c.title)}</span>` +
        `<span class="clip-go">Watch on TikTok <span aria-hidden="true">↗</span></span></a></li>`;
}

// The rail, or '' when there is nothing to show: no empty box, no placeholder.
function clipsRailHtml(clips, { heading = 'Latest clips', utm } = {}) {
    if (!clips || !clips.length) return '';
    return `<section class="clips-rail" aria-label="${esc(heading)}">` +
        `<p class="eyebrow">${esc(heading)}</p>` +
        `<ul class="clip-list">${clips.map(c => clipRowHtml(c, { utm })).join('')}</ul>` +
        `<p class="clip-follow"><a href="/follow">Follow @sportstrata on TikTok</a></p></section>`;
}

module.exports = { ACCOUNTS, SPORTS, URL_RE, validateClip, validateRegistry, cleanClips, pickClips, clipsRailHtml, clipRowHtml, esc };
