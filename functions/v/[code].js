// /v/<code>: the short link on a video's end card and caption, and behind the
// /follow cards (D-233). Logs one tap for that video, then forwards to its
// story tagged as a TikTok visit, so /api/stats can rank videos by the people
// they bring to the site.
//
// The tap is logged here, server-side, as a page_views row with view
// "vlink:<code>" (":bio" when it came from /follow). seq stays NULL, so it is
// never counted as a page or an entry; the story page's own beacon records the
// entry. The open /api/track route refuses "vlink:" views, so these rows can
// only come from this route. Bots are forwarded but not counted.
import { core, readIndex } from '../_videos.js';

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|curl|wget|python|headless/i;
const STORY_RE = /^(nfl|ncaaf|nba|ncaab|mlb|wnba)\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)$/;

export function findByCode(videos, code) {
    if (!core.LINK_CODE_RE.test(code)) return null;
    return videos.find(v => v && core.linkCode(v.id) === code && STORY_RE.test(String(v.story || ''))) || null;
}

export function target(video, code, from) {
    const [, sport, slug] = STORY_RE.exec(video.story);
    const medium = from === 'bio' ? 'bio' : 'video';
    return `/${sport}/stories/${slug}?utm_source=tiktok&utm_medium=${medium}&utm_content=${code}`;
}

export const tapView = (code, from) => `vlink:${code}${from === 'bio' ? ':bio' : ''}`;

export async function onRequestGet(context) {
    const { request, env, params } = context;
    const code = String(params.code || '').toLowerCase();
    const url = new URL(request.url);
    const from = url.searchParams.get('from') === 'bio' ? 'bio' : '';
    let video = null;
    try { video = findByCode(await readIndex(env), code); } catch (_) { /* fall through to /videos */ }
    const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
    if (!video) return new Response(null, { status: 302, headers: { ...headers, Location: '/videos' } });

    const ua = request.headers.get('User-Agent') || '';
    if (env.USER_DB && !BOT_RE.test(ua)) {
        const log = env.USER_DB
            .prepare('INSERT INTO page_views (sport, view, created_at) VALUES (?, ?, ?)')
            .bind(video.sport, tapView(code, from), Date.now())
            .run()
            .catch(() => {});
        if (context.waitUntil) context.waitUntil(log); else await log;
    }
    return new Response(null, { status: 302, headers: { ...headers, Location: target(video, code, from) } });
}
