// SportStrata video studio (D-225, storage D-226): rules shared by the
// KV-backed admin API, the public /videos pages and the render/upload tools.
//
// Only data videos are stored: rendered by tools/videos/render-story.cjs from
// a published story, so every number on screen comes from the story's own
// frontmatter or charts, which passed the story number checker. Footage clips
// (tools/videos/cut-clip.cjs) stay on the owner's computer and are never
// uploaded: validateMeta refuses any other kind, and the public media route
// checks isPublic again before serving a byte.
//
// Storage is Workers KV on the free plan (D-226): over a limit, a call fails
// instead of billing. Limits that shape this file: 25 MiB per value, 1 GB in
// all, 1,000 writes and 1,000 lists a day. So one `index` key holds every
// video's meta (no list calls), and uploads stop at STORAGE_LIMIT.

const storyCore = require('../stories/story-core.cjs');

const ID_RE = /^[a-z0-9][a-z0-9-]{2,96}$/;
const KINDS = ['data'];
const VISIBILITY = ['public', 'private'];
const STATUS = ['ready', 'posted', 'archived'];
const SPORTS = ['nfl', 'ncaaf', 'nba', 'ncaab', 'mlb', 'wnba'];
const STORY_RE = /^(nfl|ncaaf|nba|ncaab|mlb|wnba)\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIKTOK_RE = /^https:\/\/www\.tiktok\.com\/@[a-z0-9_.]+\/video\/\d{8,25}$/;
const TEAM_RE = /^[A-Z0-9]{2,5}$/;
const MAX_BYTES = 24 * 1024 * 1024;          // KV caps one value at 25 MiB
const MAX_POSTER_BYTES = 2 * 1024 * 1024;
const STORAGE_LIMIT = 900 * 1024 * 1024;     // headroom under the free 1 GB
const RETAIN_POSTED_DAYS = 60;

const INDEX_KEY = 'index';
const fileKey = id => `video:${id}`;
const posterKey = id => `poster:${id}`;

function validateMeta(m) {
    const errs = [];
    if (!m || typeof m !== 'object') return ['meta must be an object'];
    if (!ID_RE.test(String(m.id || ''))) errs.push('id must be lowercase letters, digits and dashes');
    if (!KINDS.includes(m.kind)) errs.push('only data videos are stored; footage stays on your computer');
    if (!VISIBILITY.includes(m.visibility)) errs.push(`visibility must be ${VISIBILITY.join('/')}`);
    if (m.status !== undefined && !STATUS.includes(m.status)) errs.push(`status must be ${STATUS.join('/')}`);
    if (typeof m.title !== 'string' || !m.title.trim() || m.title.length > 140) errs.push('title is required (140 chars max)');
    if (m.caption !== undefined && (typeof m.caption !== 'string' || m.caption.length > 2200)) errs.push('caption must be text, 2200 chars max');
    if (m.sport !== undefined && !SPORTS.includes(m.sport)) errs.push(`sport must be one of ${SPORTS.join('/')}`);
    if (m.date !== undefined && !DATE_RE.test(String(m.date))) errs.push('date must be YYYY-MM-DD');
    if (m.story !== undefined && m.story !== null && !STORY_RE.test(m.story)) errs.push('story must be "<sport>/<slug>"');
    if (m.teams !== undefined && (!Array.isArray(m.teams) || !m.teams.every(t => TEAM_RE.test(t)))) errs.push('teams must be uppercase abbreviations');
    if (m.tiktokUrl !== undefined && m.tiktokUrl !== null && !TIKTOK_RE.test(m.tiktokUrl)) errs.push('tiktokUrl must be a tiktok.com/@account/video/<id> link');
    return errs;
}

function isPublic(m) {
    return !!m && m.kind === 'data' && m.visibility === 'public' && m.status !== 'archived' && validateMeta(m).length === 0;
}

// Fields a client may set. Server-owned fields (sizes, timestamps) are added by the API.
const EDITABLE = ['id', 'kind', 'visibility', 'status', 'title', 'caption', 'sport', 'date', 'story', 'teams', 'tiktokUrl', 'notes', 'durationSec', 'width', 'height'];

function pickEditable(input) {
    const out = {};
    for (const k of EDITABLE) if (input && input[k] !== undefined) out[k] = input[k];
    if (typeof out.notes === 'string') out.notes = out.notes.slice(0, 2000);
    return out;
}

function downloadName(m) {
    return `sportstrata-${m.id}.mp4`;
}

function storageUsed(videos) {
    return (videos || []).reduce((n, v) => n + (Number(v.bytes) || 0) + (Number(v.posterBytes) || 0), 0);
}

// Posted videos older than the retention window: the render job deletes them
// so storage stays under the free 1 GB without anyone watching it.
function expired(videos, today, days = RETAIN_POSTED_DAYS) {
    const cutoff = new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
    return (videos || []).filter(v => v.status === 'posted' && String(v.date || '') < cutoff);
}

// ---- story -> scene plan -------------------------------------------------

const LEAD_NUM = /^(.*?)([+\-−–]?\d[\d,]*(?:\.\d+)?)(%?)(.*)$/;

// "58 points scored in 5 games" -> { prefix:'', value:58, decimals:0, suffix:'', label:'points scored in 5 games' }
function parseHero(heroStat) {
    const s = String(heroStat || '').trim();
    const m = LEAD_NUM.exec(s);
    if (!m) return { prefix: '', text: s, value: null, decimals: 0, suffix: '', label: '' };
    const raw = m[2];
    const decimals = (raw.split('.')[1] || '').length;
    return {
        prefix: m[1].trim(),
        text: raw + m[3],
        value: Number(raw.replace(/,/g, '').replace(/[−–]/, '-')),
        decimals,
        grouped: raw.includes(','),
        suffix: m[3],
        label: m[4].trim(),
    };
}

const SPORT_TAG = { nfl: 'NFL', ncaaf: 'CollegeFootball', nba: 'NBA', ncaab: 'CollegeBasketball', mlb: 'MLB', wnba: 'WNBA' };
const DEFAULT_ACCENT = '#4cc9f0';

function storyChart(body) {
    for (const block of storyCore.chartBlocks(body)) {
        let c;
        try { c = storyCore.parseChart(block); } catch (_) { continue; }
        if (c.type !== 'bars') continue;
        const rows = c.rows.slice(0, 8);
        if (c.rows.length > 8 && !rows.some(r => r.hi)) {
            const hi = c.rows.find(r => r.hi);
            if (hi) rows[rows.length - 1] = hi;
        }
        return { title: c.title, rows: rows.map(r => ({ label: r.label, value: r.values[0], display: r.raws[0], hi: r.hi })) };
    }
    return null;
}

// Everything the template draws. Text only from the story; no new numbers.
function storyScenes(sport, slug, text) {
    const { meta, body } = storyCore.parseStory(text);
    const problems = storyCore.validateMeta(meta, sport);
    if (problems.length) throw new Error(`${sport}/${slug}: ${problems.join('; ')}`);
    const chart = storyChart(body);
    const plan = {
        id: `${sport}-${slug}`.slice(0, 97),
        sport,
        story: `${sport}/${slug}`,
        eyebrow: storyCore.storyEyebrow(meta, sport),
        title: String(meta.title),
        dek: String(meta.dek),
        hero: parseHero(meta.hero_stat),
        chart,
        accent: meta.accent || DEFAULT_ACCENT,
        url: `sportstrata.cc${storyCore.storyUrl(slug, sport)}`,
        teams: Array.isArray(meta.teams) ? meta.teams : [],
        date: String(meta.date),
    };
    plan.timeline = timeline(plan);
    plan.durationSec = plan.timeline[plan.timeline.length - 1].end;
    return plan;
}

// Scene windows in seconds. Short enough to rewatch: 15-22s.
function timeline(plan) {
    const out = [];
    let t = 0;
    const add = (scene, len) => { out.push({ scene, start: t, end: t + len }); t += len; };
    add('hook', 3.5);
    add('hero', 4.5);
    if (plan.chart) add('chart', 4 + Math.min(plan.chart.rows.length, 8) * 0.3);
    add('dek', 4.5);
    add('outro', 3);
    return out.map(s => ({ ...s, start: +s.start.toFixed(2), end: +s.end.toFixed(2) }));
}

function storyCaption(plan) {
    const tags = ['#' + SPORT_TAG[plan.sport], '#sportsstats', '#sportstrata'];
    return `${plan.title}\n\nFull breakdown: ${plan.url}\n\n${tags.join(' ')}`;
}

function storyMeta(plan) {
    return {
        id: plan.id, kind: 'data', visibility: 'public', status: 'ready',
        title: plan.title, caption: storyCaption(plan), sport: plan.sport,
        date: plan.date, story: plan.story, teams: plan.teams.filter(t => TEAM_RE.test(t)),
        durationSec: plan.durationSec, width: 1080, height: 1920,
    };
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = {
    ID_RE, KINDS, VISIBILITY, STATUS, SPORTS, MAX_BYTES, MAX_POSTER_BYTES, STORAGE_LIMIT, RETAIN_POSTED_DAYS,
    INDEX_KEY, fileKey, posterKey, validateMeta, isPublic, pickEditable, downloadName, storageUsed, expired,
    parseHero, storyChart, storyScenes, timeline, storyCaption, storyMeta, esc,
};
