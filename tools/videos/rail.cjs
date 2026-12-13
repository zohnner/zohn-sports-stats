// Videos on the site (D-228): the "Latest videos" rail, the player at the top
// of a story page, the public video list and the video sitemap. All read the
// public entries of the KV video index (functions/_videos.js publicVideos),
// so a video the owner hides, archives or deletes in /admin/videos leaves
// every surface with no other step. js/clips.js renders the rail in the
// browser from /media/videos.json; tests/videoRail.test.js fails if the two
// render differently.

const core = require('./video-core.cjs');

const SPORT_LABEL = { nfl: 'NFL', ncaaf: 'NCAAF', nba: 'NBA', ncaab: 'NCAAB', mlb: 'MLB', wnba: 'WNBA' };
const ID_RE = /^[a-z0-9][a-z0-9-]{2,96}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STORY_RE = /^(nfl|ncaaf|nba|ncaab|mlb|wnba)\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
// SportStrata's own account only: a link to any other account never shows on the site.
const TIKTOK_RE = /^https:\/\/www\.tiktok\.com\/@sportstrata\/video\/(\d{8,25})$/;
const TEAM_RE = /^[A-Z0-9]{2,5}$/;

// The /follow page's buttons: SportStrata's account only.
const ACCOUNTS = [
    { handle: 'sportstrata', label: 'SportStrata', pitch: 'Presser and locker-room clips, then what the data says.' },
];

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function prettyDate(d) {
    const [y, m, day] = String(d).split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// The fields a page may see. Captions, notes, sizes and timestamps stay in
// the admin API. Anything malformed is dropped rather than rendered.
function publicEntry(m) {
    if (!m || !ID_RE.test(String(m.id || '')) || !SPORT_LABEL[m.sport] || !DATE_RE.test(String(m.date || ''))) return null;
    if (typeof m.title !== 'string' || !m.title.trim()) return null;
    const e = { id: m.id, title: m.title.slice(0, 160), sport: m.sport, date: m.date, poster: !!m.posterBytes };
    if (STORY_RE.test(String(m.story || ''))) e.story = m.story;
    const teams = Array.isArray(m.teams) ? m.teams.filter(t => TEAM_RE.test(t)) : [];
    if (teams.length) e.teams = teams;
    if (TIKTOK_RE.test(String(m.tiktokUrl || ''))) e.tiktokUrl = m.tiktokUrl;
    if (Number(m.durationSec) > 0) e.durationSec = Math.round(Number(m.durationSec) * 10) / 10;
    return e;
}

function publicList(videos, limit = 60) {
    return (videos || []).map(publicEntry).filter(Boolean)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, limit);
}

// Videos for a page, newest first within each tier: this story's video, then
// videos about any of `teams` in `sport`, then (with `fill`) the newest in
// `sport`, or in any sport when `sport` is not given. `exclude` drops an id.
function pickVideos(list, { story, teams, sport, exclude, limit = 4, fill = true } = {}) {
    const all = (list || []).filter(v => v && v.id !== exclude);
    const want = new Set((teams || []).map(t => String(t).toUpperCase()));
    const out = [];
    const push = v => { if (out.length < limit && !out.includes(v)) out.push(v); };
    if (story) all.filter(v => v.story === story).forEach(push);
    if (want.size) all.filter(v => (!sport || v.sport === sport) && (v.teams || []).some(t => want.has(t))).forEach(push);
    if (fill) all.filter(v => !sport || v.sport === sport).forEach(push);
    return out;
}

// The swipe feed behind /videos/<id>: that video, then the rest of its
// sport newest first, then every other sport newest first.
function feedOrder(current, list, max = 30) {
    if (!current) return [];
    const rest = (list || []).filter(v => v && v.id !== current.id);
    const same = rest.filter(v => v.sport === current.sport);
    const other = rest.filter(v => v.sport !== current.sport);
    return [current, ...same, ...other].slice(0, max);
}

function watchHref(v) {
    return `/videos/${v.id}`;
}

// One card: poster, sport and date, title. Links to the watch page; with
// `tiktok` (the /follow page, opened from inside TikTok, so the visitor has
// usually just watched it) it links to the story through the video's short
// link, which counts the tap for that video (D-233, functions/v/[code].js).
function cardHtml(v, { tiktok = false } = {}) {
    const viaLink = tiktok && v.story;
    const href = viaLink ? `/v/${core.linkCode(v.id)}?from=bio` : watchHref(v);
    return `<li class="vrail-item"><a class="vrail-card" href="${esc(href)}"${viaLink ? ' rel="nofollow"' : ''}>` +
        (v.poster ? `<img class="vrail-poster" src="/media/${esc(v.id)}.jpg" alt="" loading="lazy" width="270" height="480">` : '<span class="vrail-poster vrail-poster--none"></span>') +
        `<span class="vrail-meta">${esc(SPORT_LABEL[v.sport])} · <time datetime="${esc(v.date)}">${esc(prettyDate(v.date))}</time></span>` +
        `<span class="vrail-title">${esc(v.title)}</span>` +
        (viaLink ? '<span class="vrail-go">Read the story</span>' : '') +
        `</a></li>`;
}

// The rail, or '' when there is nothing to show: no empty box.
function railHtml(videos, { heading = 'Latest videos', tiktok = false, footer = true } = {}) {
    if (!videos || !videos.length) return '';
    return `<section class="vrail" aria-label="${esc(heading)}">` +
        `<p class="eyebrow">${esc(heading)}</p>` +
        `<ul class="vrail-list">${videos.map(v => cardHtml(v, { tiktok })).join('')}</ul>` +
        (footer ? '<p class="vrail-foot"><a href="/videos">All videos</a> · <a href="/follow">Follow @sportstrata on TikTok</a></p>' : '') +
        `</section>`;
}

// The story's own video, near the top of its page. Plays inline, only when
// tapped: no autoplay, and preload="none" so a reader who skips it downloads
// nothing but the poster.
// A story's own video (D-239): one row near the top, and the player opens in
// place on a tap (js/clips.js, which also logs vplay:<link code>). Without the
// script the row is a link to the watch page. A full 9:16 player here used to
// push the story's first sentence below a phone's first screen, and TikTok
// arrivals had just watched it; the page hides the row for them
// (ss-from-tiktok, functions/_stories.js). No "Video page" caption: the row
// already links there, and the extra line cost the body its first screen.
function storyPlayerHtml(v) {
    if (!v) return '';
    const len = v.durationSec ? `${Math.round(v.durationSec)} seconds` : 'a short video';
    return `<figure class="ss-story__video" data-vplay="${esc(core.linkCode(v.id))}" data-sport="${esc(v.sport)}">` +
        `<a class="ss-vrow" href="${esc(watchHref(v))}">` +
        (v.poster ? `<img class="ss-vrow__poster" src="/media/${esc(v.id)}.jpg" alt="" width="45" height="80">` : '<span class="ss-vrow__poster"></span>') +
        `<span class="ss-vrow__text"><span class="ss-vrow__label">` +
        `<svg class="ss-vrow__icon" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M2 1l7 4-7 4z"/></svg>` +
        `The story in ${len}</span><span class="ss-vrow__sub">Watch here</span></span></a>` +
        `<video controls playsinline preload="none" width="1080" height="1920"${v.poster ? ` poster="/media/${esc(v.id)}.jpg"` : ''}>` +
        `<source src="/media/${esc(v.id)}.mp4" type="video/mp4"></video>` +
        (v.tiktokUrl ? `<figcaption><a href="${esc(v.tiktokUrl)}" rel="noopener">On TikTok</a></figcaption>` : '') +
        `</figure>`;
}

function isoDuration(sec) {
    const s = Math.max(1, Math.round(Number(sec) || 0));
    return `PT${Math.floor(s / 60) ? Math.floor(s / 60) + 'M' : ''}${s % 60}S`;
}

// Google video sitemap. Each entry points at the watch page, where the video
// is the main content; story pages are not listed as video pages.
function videoSitemapXml(list, origin = 'https://sportstrata.cc') {
    const x = s => esc(s).replace(/&#39;/g, '&apos;');
    const urls = (list || []).filter(v => v.poster).map(v =>
        `<url><loc>${origin}/videos/${x(v.id)}</loc><video:video>` +
        `<video:thumbnail_loc>${origin}/media/${x(v.id)}.jpg</video:thumbnail_loc>` +
        `<video:title>${x(v.title.slice(0, 100))}</video:title>` +
        `<video:description>${x(`${v.title}. A short SportStrata video; every number comes from our data story.`.slice(0, 2048))}</video:description>` +
        `<video:content_loc>${origin}/media/${x(v.id)}.mp4</video:content_loc>` +
        (v.durationSec ? `<video:duration>${Math.max(1, Math.round(v.durationSec))}</video:duration>` : '') +
        `<video:publication_date>${x(v.date)}</video:publication_date>` +
        `<video:family_friendly>yes</video:family_friendly>` +
        `</video:video></url>`).join('');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">${urls}</urlset>\n`;
}

module.exports = { ACCOUNTS, SPORT_LABEL, TIKTOK_RE, esc, prettyDate, publicEntry, publicList, pickVideos, feedOrder, cardHtml, railHtml, storyPlayerHtml, isoDuration, videoSitemapXml };
