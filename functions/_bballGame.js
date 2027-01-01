// Crawlable basketball game pages: /nba/game/:id, /ncaab/game/:id, /wnba/game/:id.
// One template for the three leagues the shared viewer (js/bballLiveGame.js,
// _BLG_SPORTS) already draws, on the NFL/NCAAF pattern (functions/nfl/game/[id].js):
// the real SPA shell with a per-game <head>, SportsEvent JSON-LD, a crawlable
// snapshot and window.__SS_ROUTE = {sport}-game-{id}. Any failure, including
// ESPN refusing Cloudflare (D-176), serves the fail-safe shell, which still
// opens the viewer: the reader's browser then fetches ESPN itself.

import { shell, rawShell, ogCardUrl, setOgImage } from './_shell.js';
import { readSource, TOLERANCE, SHAPES, staleNote, pageCacheControl, gameSnapshot } from './_espnSource.js';

export const BBALL_GAME = {
    nba:   { path: 'basketball/nba',                    label: 'NBA' },
    ncaab: { path: 'basketball/mens-college-basketball', label: 'College Basketball' },
    wnba:  { path: 'basketball/wnba',                   label: 'WNBA' },
};

const ESPN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function fmtDate(iso) {
    try {
        return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
    } catch (_) { return ''; }
}

// Pure: an ESPN /summary body -> the page's head text and snapshot, or null
// when the body names no game.
export function bballGameHead(sport, id, data) {
    const cfg = BBALL_GAME[sport];
    const comp = cfg && data && data.header && data.header.competitions && data.header.competitions[0];
    if (!comp) return null;
    const competitors = comp.competitors || [];
    const away = competitors.find(c => c.homeAway === 'away') || {};
    const home = competitors.find(c => c.homeAway === 'home') || {};
    const aName = (away.team && away.team.displayName) || 'Away';
    const hName = (home.team && home.team.displayName) || 'Home';
    const venue = (data.gameInfo && data.gameInfo.venue && data.gameInfo.venue.fullName) || '';
    const dateStr = fmtDate(comp.date);
    const st = (comp.status && comp.status.type) || {};
    const state = st.state || 'pre';
    const scored = away.score != null && away.score !== '' && home.score != null && home.score !== '';

    const statusLabel = state === 'post' ? (scored ? `Final ${away.score}–${home.score}` : 'Final')
        : state === 'in' ? (scored ? `${away.score}–${home.score}, ${st.shortDetail || 'Live'}` : (st.shortDetail || 'Live'))
        : (st.shortDetail || st.detail || 'Scheduled');

    const canonical = `https://sportstrata.cc/${sport}/game/${id}`;
    const title = `${aName} @ ${hName} — ${statusLabel}${dateStr ? ` · ${dateStr}` : ''} | SportStrata`;
    const desc = `${cfg.label}: ${aName} at ${hName}${dateStr ? ` on ${dateStr}` : ''}${venue ? ` at ${venue}` : ''}. ${statusLabel}. Box score, play-by-play and win probability on SportStrata. Free, no login.`;
    const jsonld = {
        '@context': 'https://schema.org', '@type': 'SportsEvent',
        name: `${aName} at ${hName}`, sport: 'Basketball', url: canonical,
        ...(comp.date ? { startDate: comp.date } : {}),
        ...(venue ? { location: { '@type': 'Place', name: venue } } : {}),
        homeTeam: { '@type': 'SportsTeam', name: hName },
        awayTeam: { '@type': 'SportsTeam', name: aName },
        ...(state !== 'post' ? { eventStatus: 'https://schema.org/EventScheduled' } : {}),
    };
    const snapshot =
        `<h1>${esc(aName)} @ ${esc(hName)}</h1>` +
        `<p>${esc(statusLabel)}${dateStr ? ' · ' + esc(dateStr) : ''}${venue ? ' · ' + esc(venue) : ''}</p>` +
        `<p>Box score, play-by-play and win probability for ${esc(aName)} at ${esc(hName)} on SportStrata. Free, no login, no ads.</p>`;
    return { canonical, title, desc, jsonld, snapshot, aName, hName, statusLabel, dateStr };
}

export async function bballGamePage(context, sport) {
    const { request, env, params } = context;
    const id = String(params.id || '').replace(/[^0-9]/g, '');
    try {
        if (!id || !env.ASSETS || !BBALL_GAME[sport]) return shell(env, request.url);
        const src = await readSource(`summary:${sport}:${id}`, `https://site.web.api.espn.com/apis/site/v2/sports/${BBALL_GAME[sport].path}/summary?event=${id}`, {
            maxStaleMs: TOLERANCE.game, validate: SHAPES.summary, waitUntil: p => context.waitUntil(p),
            fileSnapshot: gameSnapshot(env, request.url, sport, id),
            init: { headers: { 'User-Agent': ESPN_UA }, cf: { cacheTtl: 120, cacheEverything: true } },
        });
        const head = src.data && bballGameHead(sport, id, src.data);
        if (!head) return shell(env, request.url);

        const { canonical, title, desc } = head;
        let html = await (await rawShell(env, request.url)).text();
        html = html
            .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
            .replace(/(<meta name="description" content=")[^"]*(">)/, `$1${esc(desc)}$2`)
            .replace(/(<link id="canonicalLink" rel="canonical"\s*href=")[^"]*(">)/, `$1${canonical}$2`)
            .replace(/(<meta id="ogUrl"\s*property="og:url"\s*content=")[^"]*(">)/, `$1${canonical}$2`)
            .replace(/(<meta id="ogTitle"\s*property="og:title"\s*content=")[^"]*(">)/, `$1${esc(title)}$2`)
            .replace(/(<meta id="ogDescription"\s*property="og:description"\s*content=")[^"]*(">)/, `$1${esc(desc)}$2`)
            .replace(/(<meta id="twTitle" name="twitter:title" content=")[^"]*(">)/, `$1${esc(title)}$2`)
            .replace(/(<meta id="twDescription" name="twitter:description" content=")[^"]*(">)/, `$1${esc(desc)}$2`)
            .replace('</head>', `<script type="application/ld+json">${JSON.stringify(head.jsonld).replace(/</g, '\\u003c')}</script><script>window.__SS_ROUTE=${JSON.stringify(`${sport}-game-${id}`)};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>',
                `<div id="playersGrid" class="players-grid"><section class="ss-prerender">${head.snapshot}${staleNote(src, 'Game details')}</section></div>`);
        html = html.replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');

        html = setOgImage(html, ogCardUrl({ eyebrow: `SportStrata · ${BBALL_GAME[sport].label}${head.dateStr ? ' · ' + head.dateStr : ''}`, title: `${head.aName} @ ${head.hName}`, stat: head.statusLabel }), `${head.aName} at ${head.hName}, ${head.statusLabel}`);
        return new Response(html, {
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': pageCacheControl(src, 120) }
        });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect(`https://sportstrata.cc/#${sport}-scores`, 302); }
    }
}
