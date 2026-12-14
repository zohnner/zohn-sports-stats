// Read-only aggregates over the anonymous page_views log, for the scheduled
// desk and audit runs, which cannot reach D1. Gated by a shared secret because
// the numbers are the owner's, not because any row is personal: the table
// holds no user id, IP or user agent, and this route never returns a row.
import { core, readIndex } from '../_videos.js';

const DAY_MS = 86400000;
// page_views.view is written by the open /api/track route, so a "story:" row can
// carry any text. Only the published-story filename shape is passed on to agents.
const SLUG_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const TAP_RE = /^vlink:([0-9a-z]{6})(:bio)?$/;
const PLAY_RE = /^vplay:([0-9a-z]{6})$/;
// Video link taps (functions/v/[code].js, D-233) and story video plays
// (js/clips.js, D-239) are not page views.
const NOT_TAP = "view NOT LIKE 'vlink:%' AND view NOT LIKE 'vplay:%'";

export const QUERIES = {
    bySport: `SELECT sport, COUNT(*) AS views, SUM(CASE WHEN seq = 1 AND is_new = 1 THEN 1 ELSE 0 END) AS new_sessions FROM page_views WHERE created_at > ? AND ${NOT_TAP} GROUP BY sport ORDER BY views DESC`,
    byChannel: "SELECT COALESCE(ref, 'unknown') AS channel, COUNT(*) AS entries FROM page_views WHERE seq = 1 AND created_at > ? GROUP BY channel ORDER BY entries DESC",
    topEntries: 'SELECT entry_path AS path, COUNT(*) AS entries FROM page_views WHERE seq = 1 AND entry_path IS NOT NULL AND created_at > ? GROUP BY entry_path ORDER BY entries DESC LIMIT 25',
    stories: "SELECT view, COUNT(*) AS views, SUM(CASE WHEN seq = 1 THEN 1 ELSE 0 END) AS entries FROM page_views WHERE view LIKE 'story:%' AND created_at > ? GROUP BY view ORDER BY views DESC LIMIT 100",
    daily: `SELECT date(created_at / 1000, 'unixepoch') AS day, COUNT(*) AS views, SUM(CASE WHEN seq = 1 THEN 1 ELSE 0 END) AS entries FROM page_views WHERE created_at > ? AND ${NOT_TAP} GROUP BY day ORDER BY day`,
    taps: "SELECT view, COUNT(*) AS taps FROM page_views WHERE view LIKE 'vlink:%' AND created_at > ? GROUP BY view",
    tiktokEntries: "SELECT view, COUNT(*) AS entries FROM page_views WHERE view LIKE 'story:%' AND seq = 1 AND ref = 'tiktok' AND created_at > ? GROUP BY view",
    // Watch-page opens, logged as video:<id> (capped at 64 chars) since 2026-12-03.
    watch: "SELECT view, COUNT(*) AS views, SUM(CASE WHEN seq = 1 THEN 1 ELSE 0 END) AS entries FROM page_views WHERE view LIKE 'video:%' AND created_at > ? GROUP BY view",
    // Taps on a story's own video row, logged as vplay:<link code> (D-239).
    plays: "SELECT view, COUNT(*) AS plays FROM page_views WHERE view LIKE 'vplay:%' AND created_at > ? GROUP BY view",
    // Arrivals from X by landing page and day (D-254): 'x-ps' is a Practice Squad
    // link, 'x' anything else. Days are Phoenix time (UTC-7 all year), because an
    // evening post there would otherwise straddle two UTC days.
    xEntries: "SELECT date(created_at / 1000 - 25200, 'unixepoch') AS day, ref AS channel, entry_path AS path, COUNT(*) AS entries, SUM(CASE WHEN is_new = 1 THEN 1 ELSE 0 END) AS new_entries FROM page_views WHERE seq = 1 AND ref IN ('x', 'x-ps') AND created_at > ? GROUP BY day, channel, path ORDER BY day DESC, entries DESC LIMIT 200",
};

// D-237 (migration 0011). Run as their own batch: D1 batches are all-or-nothing,
// so before the migration these fail alone and the response says why.
export const CONTEXT_QUERIES = {
    byContext: `SELECT COALESCE(ctx, 'unknown') AS ctx, COUNT(*) AS views, SUM(CASE WHEN seq = 1 THEN 1 ELSE 0 END) AS entries, SUM(CASE WHEN seq = 1 AND is_new = 0 THEN 1 ELSE 0 END) AS returning_entries, SUM(CASE WHEN seq = 2 THEN 1 ELSE 0 END) AS second_pages FROM page_views WHERE created_at > ? AND ${NOT_TAP} GROUP BY ctx ORDER BY views DESC`,
    depthByChannel: `SELECT COALESCE(entry_ref, 'unknown') AS channel, COUNT(*) AS views, SUM(CASE WHEN seq = 1 THEN 1 ELSE 0 END) AS entries, SUM(CASE WHEN seq = 2 THEN 1 ELSE 0 END) AS second_pages FROM page_views WHERE created_at > ? AND ${NOT_TAP} GROUP BY channel ORDER BY entries DESC`,
    installedDaily: `SELECT date(created_at / 1000, 'unixepoch') AS day, SUM(CASE WHEN ctx = 'standalone' THEN 1 ELSE 0 END) AS installed, SUM(CASE WHEN ctx IS NOT NULL THEN 1 ELSE 0 END) AS known FROM page_views WHERE seq = 1 AND created_at > ? GROUP BY day ORDER BY day`,
};

// A rate is a share of entries; with none it is unknown, not 0.
const rate = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);

export function shapeContext(results) {
    const [byContext, depth, installed] = results.map(r => (r && r.results) || []);
    return {
        byContext: byContext.map(r => ({ ctx: r.ctx, views: r.views, entries: r.entries || 0, returningEntries: r.returning_entries || 0,
            secondPages: r.second_pages || 0, secondPageRate: rate(r.second_pages || 0, r.entries || 0) })),
        depthByChannel: depth.map(r => ({ channel: r.channel, entries: r.entries || 0, secondPages: r.second_pages || 0, views: r.views,
            secondPageRate: rate(r.second_pages || 0, r.entries || 0), pagesPerEntry: r.entries ? Math.round((r.views / r.entries) * 100) / 100 : null })),
        installedDaily: installed.map(r => ({ day: r.day, installedEntries: r.installed || 0, knownEntries: r.known || 0 })),
    };
}

export function windowDays(value) {
    const n = parseInt(value, 10);
    if (!Number.isFinite(n)) return 14;
    return Math.min(Math.max(n, 1), 90);
}

// Per-story TikTok entries, keyed by slug.
function tiktokBySlug(rows) {
    const out = new Map();
    for (const r of rows) {
        const slug = String(r.view || '').slice(6);
        if (SLUG_RE.test(slug)) out.set(slug, r.entries || 0);
    }
    return out;
}

// One row per video that was tapped, watched or whose story was read: its link
// taps (typed from the video vs from the /follow page), its watch-page opens,
// and what its story drew.
// Only codes that belong to a video in the index are reported, so a forged
// row can't name anything.
export function videoRanking(tapRows, videos, storyRows, tiktok, watchRows = [], playRows = []) {
    const plays = new Map();
    for (const r of playRows) {
        const m = PLAY_RE.exec(String(r.view || ''));
        if (m) plays.set(m[1], (plays.get(m[1]) || 0) + (r.plays || 0));
    }
    const watch = new Map(watchRows.map(r => [String(r.view || ''), r]));
    const taps = new Map();
    for (const r of tapRows) {
        const m = TAP_RE.exec(String(r.view || ''));
        if (!m) continue;
        const t = taps.get(m[1]) || { typed: 0, bio: 0 };
        t[m[2] ? 'bio' : 'typed'] += r.taps || 0;
        taps.set(m[1], t);
    }
    const storyBySlug = new Map(storyRows.map(s => [s.slug, s]));
    const out = [];
    for (const v of videos || []) {
        if (!v || !v.id || !/^[a-z]+\/\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(String(v.story || ''))) continue;
        const code = core.linkCode(v.id);
        const slug = v.story.split('/')[1];
        const t = taps.get(code) || { typed: 0, bio: 0 };
        const st = storyBySlug.get(slug) || { views: 0, entries: 0 };
        const w = watch.get(`video:${v.id}`.slice(0, 64)) || { views: 0, entries: 0 };
        const row = { id: v.id, code, story: v.story, posted: !!v.tiktokUrl, taps: t.typed + t.bio, tapsTyped: t.typed, tapsBio: t.bio,
            storyViews: st.views, storyEntries: st.entries, storyTiktokEntries: tiktok.get(slug) || 0,
            watchViews: w.views || 0, watchEntries: w.entries || 0, storyPlays: plays.get(code) || 0 };
        if (row.taps || row.storyViews || row.storyTiktokEntries || row.watchViews || row.storyPlays) out.push(row);
    }
    return out.sort((a, b) => b.taps - a.taps || b.storyTiktokEntries - a.storyTiktokEntries || b.storyEntries - a.storyEntries
        || b.watchEntries - a.watchEntries || b.storyViews - a.storyViews || b.watchViews - a.watchViews);
}

export function shape(days, since, now, results, videos = []) {
    const [bySport, byChannel, topEntries, storyRaw, daily, taps = [], tiktokRows = [], watchRows = [], playRows = [], xRows = []] = results.map(r => (r && r.results) || []);
    const tiktok = tiktokBySlug(tiktokRows);
    const stories = storyRaw.map(r => ({ slug: String(r.view).slice(6), views: r.views, entries: r.entries || 0 }))
        .filter(s => SLUG_RE.test(s.slug))
        .map(s => ({ ...s, tiktokEntries: tiktok.get(s.slug) || 0 }));
    return {
        days, since, generatedAt: now,
        bySport: bySport.map(r => ({ sport: r.sport, views: r.views, newSessions: r.new_sessions || 0 })),
        byChannel: byChannel.map(r => ({ channel: r.channel, entries: r.entries })),
        topEntries: topEntries.map(r => ({ path: r.path, entries: r.entries })),
        stories,
        // D-233: stories by the readers they brought in (entries, then views).
        storiesByEntries: stories.slice().sort((a, b) => b.entries - a.entries || b.tiktokEntries - a.tiktokEntries || b.views - a.views).slice(0, 25),
        videos: videoRanking(taps, videos, stories, tiktok, watchRows, playRows).slice(0, 25),
        xEntries: xRows.map(r => ({ day: r.day, channel: r.channel, path: r.path, entries: r.entries, newEntries: r.new_entries || 0 })),
        daily: daily.map(r => ({ day: r.day, views: r.views, entries: r.entries || 0 })),
    };
}

export async function onRequest(context) {
    const { request, env } = context;
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
    if (!env.STATS_KEY) return json({ error: 'STATS_KEY not configured' }, 503);
    if (!timingSafeEqual(request.headers.get('X-Stats-Key') || '', env.STATS_KEY)) return json({ error: 'unauthorized' }, 401);

    const days = windowDays(new URL(request.url).searchParams.get('days'));
    const now = Date.now();
    const since = now - days * DAY_MS;
    try {
        const db = env.USER_DB;
        const results = await db.batch(Object.values(QUERIES).map(sql => db.prepare(sql).bind(since)));
        const videos = env.VIDEOS ? await readIndex(env).catch(() => []) : [];
        const out = shape(days, since, now, results, videos);
        try {
            out.context = shapeContext(await db.batch(Object.values(CONTEXT_QUERIES).map(sql => db.prepare(sql).bind(since))));
        } catch (err) {
            out.context = null;
            out.contextUnavailable = /no such column/i.test(String(err && err.message))
                ? 'migration 0011 not applied (page_views has no ctx/entry_ref): run wrangler d1 migrations apply USER_DB --remote'
                : 'context queries failed';
        }
        return json(out);
    } catch {
        return json({ error: 'stats unavailable' }, 502);
    }
}

function timingSafeEqual(a, b) {
    const bufA = new TextEncoder().encode(a);
    const bufB = new TextEncoder().encode(b);
    const len = Math.max(bufA.length, bufB.length, 1);
    let diff = bufA.length ^ bufB.length;
    for (let i = 0; i < len; i++) diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
    return diff === 0;
}

function json(obj, status = 200) {
    return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
