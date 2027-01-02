// SportStrata video studio (D-225, storage D-226): rules shared by the
// KV-backed admin API, the public /videos pages and the render/upload tools.
//
// Two kinds are stored. Data videos are rendered by tools/videos/render-story.cjs
// from a published story, so every number on screen comes from the story's own
// frontmatter or charts, which passed the story number checker. Interview clips
// (D-246) are finals from the sportstrata-clips packet loop, uploaded only after
// Muse's QA passes, so the owner can post them from the dashboard. A clip is
// someone else's footage, so it is private, always: validateMeta refuses a
// public clip, and isPublic, which every public route checks before serving a
// byte, accepts data videos only. Ad hoc footage cuts (tools/videos/cut-clip.cjs)
// still stay on the owner's computer.
//
// Storage is Workers KV on the free plan (D-226): over a limit, a call fails
// instead of billing. Limits that shape this file: 25 MiB per value, 1 GB in
// all, 1,000 writes and 1,000 lists a day. So one `index` key holds every
// video's meta (no list calls), and uploads stop at STORAGE_LIMIT.

const ID_RE = /^[a-z0-9][a-z0-9-]{2,96}$/;
const KINDS = ['data', 'clip'];
const CLIP_ID_RE = /^clip-\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const VISIBILITY = ['public', 'private'];
const STATUS = ['ready', 'posted', 'archived'];
const SPORTS = ['nfl', 'ncaaf', 'nba', 'ncaab', 'mlb', 'wnba'];
const STORY_RE = /^(nfl|ncaaf|nba|ncaab|mlb|wnba)\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIKTOK_RE = /^https:\/\/www\.tiktok\.com\/@sportstrata\/video\/\d{8,25}$/;
const TEAM_RE = /^[A-Z0-9]{2,5}$/;
const MAX_BYTES = 24 * 1024 * 1024;          // KV caps one value at 25 MiB
const MAX_POSTER_BYTES = 2 * 1024 * 1024;
const STORAGE_LIMIT = 900 * 1024 * 1024;     // headroom under the free 1 GB
// Days a data video keeps its file, by status, from its date (D-NEXT). Clips:
// a posted one 14 days after posting (D-272), an unposted one 14 days after
// upload (D-NEXT).
const RETAIN_READY_DAYS = 14;
const RETAIN_ARCHIVED_DAYS = 7;
const RETAIN_POSTED_DAYS = 14;
const RETAIN_POSTED_CLIP_DAYS = 14;
const RETAIN_UNPOSTED_CLIP_DAYS = 14;

const INDEX_KEY = 'index';
const EXPIRE_BATCH = 10;                     // ids per expire call: each costs 2 KV deletes and 2 cache deletes
const fileKey = id => `video:${id}`;
const posterKey = id => `poster:${id}`;

function validateMeta(m) {
    const errs = [];
    if (!m || typeof m !== 'object') return ['meta must be an object'];
    if (!ID_RE.test(String(m.id || ''))) errs.push('id must be lowercase letters, digits and dashes');
    if (!KINDS.includes(m.kind)) errs.push('only data videos and QA-passed interview clips are stored; other footage stays on your computer');
    if (!VISIBILITY.includes(m.visibility)) errs.push(`visibility must be ${VISIBILITY.join('/')}`);
    if (m.kind === 'clip') {
        if (m.visibility !== 'private') errs.push('interview clips are dashboard-only: visibility must stay private');
        if (!CLIP_ID_RE.test(String(m.id || ''))) errs.push('clip id must be clip-<packet id>');
        if (m.story !== undefined && m.story !== null) errs.push('interview clips have no story');
    } else if (CLIP_ID_RE.test(String(m.id || ''))) {
        errs.push('the clip- id prefix is reserved for interview clips');
    }
    if (m.status !== undefined && !STATUS.includes(m.status)) errs.push(`status must be ${STATUS.join('/')}`);
    if (typeof m.title !== 'string' || !m.title.trim() || m.title.length > 140) errs.push('title is required (140 chars max)');
    if (m.caption !== undefined && (typeof m.caption !== 'string' || m.caption.length > 2200)) errs.push('caption must be text, 2200 chars max');
    // The pinned-comment line posted with the video (caption standard, D-NEXT-a).
    if (m.pinned !== undefined && m.pinned !== null && (typeof m.pinned !== 'string' || m.pinned.length > 150 || /\n/.test(m.pinned))) errs.push('pinned must be one line, 150 chars max');
    if (m.sport !== undefined && !SPORTS.includes(m.sport)) errs.push(`sport must be one of ${SPORTS.join('/')}`);
    if (m.date !== undefined && !DATE_RE.test(String(m.date))) errs.push('date must be YYYY-MM-DD');
    if (m.story !== undefined && m.story !== null && !STORY_RE.test(m.story)) errs.push('story must be "<sport>/<slug>"');
    if (m.teams !== undefined && (!Array.isArray(m.teams) || !m.teams.every(t => TEAM_RE.test(t)))) errs.push('teams must be uppercase abbreviations');
    if (m.tiktokUrl !== undefined && m.tiktokUrl !== null && !TIKTOK_RE.test(m.tiktokUrl)) errs.push('tiktokUrl must be a tiktok.com/@sportstrata/video/<id> link');
    return errs;
}

// A video's short link (D-233): /v/<code>, behind its card on /follow (the
// bio page), so a tap there is counted for that video. Never shown in the
// video or its caption: TikTok holds back posts that carry links. The code is
// computed from the id (FNV-1a, 6 base-36 characters), so nothing is stored.
const LINK_CODE_RE = /^[0-9a-z]{6}$/;
function linkCode(id) {
    let h = 0x811c9dc5;
    for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return (h % 2176782336).toString(36).padStart(6, '0');
}

// The one gate for every public surface (/media, /videos, the rails, the
// sitemap, the post queue). Data videos only: an interview clip never passes,
// whatever its stored visibility says.
function isPublic(m) {
    return !!m && m.kind === 'data' && m.visibility === 'public' && m.status !== 'archived' && !isExpired(m) && validateMeta(m).length === 0;
}

// Fields a client may set. Server-owned fields (sizes, timestamps) are added by the API.
const EDITABLE = ['id', 'kind', 'visibility', 'status', 'title', 'caption', 'pinned', 'sport', 'date', 'story', 'teams', 'tiktokUrl', 'notes', 'durationSec', 'width', 'height'];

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

// An expired video is a tombstone: its file and poster are gone, its meta
// stays, so the render job, which makes a video for any recent story without
// one, doesn't make it again.
const isExpired = v => !!(v && v.expiredAt);

// The day a video's retention counts from: a data video's date, a posted
// clip's posting (clips posted before postedAt existed count from their last
// change, D-272), any other clip's upload. null when nothing says.
function retentionStart(v) {
    if (v.kind === 'clip') return String(v.status === 'posted' ? (v.postedAt || v.updatedAt || '') : (v.uploadedAt || v.createdAt || '')).slice(0, 10) || null;
    return String(v.date || v.createdAt || '').slice(0, 10) || null;
}

// Days a video keeps its file, or null for never.
function retentionDays(v) {
    if (v.kind === 'clip') return v.status === 'posted' ? RETAIN_POSTED_CLIP_DAYS : RETAIN_UNPOSTED_CLIP_DAYS;
    return { ready: RETAIN_READY_DAYS, archived: RETAIN_ARCHIVED_DAYS, posted: RETAIN_POSTED_DAYS }[v.status || 'ready'] ?? null;
}

// Videos past their retention window and not yet expired: the render job
// expires them so storage stays under the free 1 GB without anyone watching it.
function expired(videos, today) {
    const cutoff = days => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
    return (videos || []).filter(v => {
        if (isExpired(v)) return false;
        const days = retentionDays(v), from = retentionStart(v);
        return days != null && !!from && from < cutoff(days);
    });
}

// Stored bytes by kind, status and age, for the render job's dry run.
const AGE_BUCKETS = [[7, '0-7 days'], [14, '8-14 days'], [30, '15-30 days'], [60, '31-60 days'], [Infinity, 'over 60 days']];
function ageBucket(v, today) {
    const from = retentionStart(v);
    if (!from) return 'unknown age';
    const days = Math.floor((Date.parse(today) - Date.parse(from)) / 86400000);
    return AGE_BUCKETS.find(([max]) => days <= max)[1];
}
function storageBreakdown(videos, today) {
    const rows = new Map();
    for (const v of videos || []) {
        const key = [v.kind || 'data', isExpired(v) ? 'expired' : (v.status || 'ready'), isExpired(v) ? '-' : ageBucket(v, today)].join('|');
        const r = rows.get(key) || { kind: v.kind || 'data', status: key.split('|')[1], age: key.split('|')[2], count: 0, bytes: 0 };
        r.count++; r.bytes += storageUsed([v]);
        rows.set(key, r);
    }
    const order = (a, b) => a.kind.localeCompare(b.kind) || a.status.localeCompare(b.status) || AGE_BUCKETS.findIndex(x => x[1] === a.age) - AGE_BUCKETS.findIndex(x => x[1] === b.age);
    return [...rows.values()].sort(order);
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = {
    ID_RE, CLIP_ID_RE, KINDS, VISIBILITY, STATUS, SPORTS, MAX_BYTES, MAX_POSTER_BYTES, STORAGE_LIMIT,
    RETAIN_READY_DAYS, RETAIN_ARCHIVED_DAYS, RETAIN_POSTED_DAYS, RETAIN_POSTED_CLIP_DAYS, RETAIN_UNPOSTED_CLIP_DAYS, EXPIRE_BATCH,
    INDEX_KEY, fileKey, posterKey, validateMeta, isPublic, pickEditable, downloadName, storageUsed,
    isExpired, retentionStart, retentionDays, expired, storageBreakdown,
    esc, LINK_CODE_RE, linkCode,
};
