// Pages Function: /nfl/game/:id — crawlable, prerendered NFL game page.
// Clones the D-050 MLB game-page pattern for NFL, timed ahead of the season
// (D-056 timing note): real SPA shell + per-game <head> (SportsEvent JSON-LD) +
// a crawlable snapshot + window.__SS_ROUTE=nfl-game-{id}, matching the existing
// hash route _loadFromHash already resolves to showNFLGame(id) in nflLiveGame.js.
// Same HTML for humans and bots; any error falls back to the untouched app.

import { shell, rawShell, ogCardUrl, setOgImage } from '../../_shell.js';
import { readSource, TOLERANCE, SHAPES, staleNote, pageCacheControl, gameSnapshot } from '../../_espnSource.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// D-062 fix (found live while verifying D-114): site.api.espn.com is Cloudflare-
// egress-blocked (Akamai 403) -- this file predates that discovery and was never
// updated with the host-swap fix already applied everywhere in functions/api/*.js,
// so every NFL game page silently fell back to the plain shell.
const ESPN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function fmtDate(iso) {
    try {
        return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    } catch (_) { return ''; }
}

export async function onRequest(context) {
    const { request, env, params } = context;
    const id = String(params.id || '').replace(/[^0-9]/g, '');
    try {
        if (!id || !env.ASSETS) return shell(env, request.url);
        const src = await readSource(`summary:nfl:${id}`, `https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`, {
            maxStaleMs: TOLERANCE.game, validate: SHAPES.summary, waitUntil: p => context.waitUntil(p),
            fileSnapshot: gameSnapshot(env, request.url, 'nfl', id),
            init: { headers: { 'User-Agent': ESPN_UA }, cf: { cacheTtl: 120, cacheEverything: true } },
        });
        if (!src.data) return shell(env, request.url);
        const data = src.data;
        const comp = data.header && data.header.competitions && data.header.competitions[0];
        if (!comp) return shell(env, request.url);

        const competitors = comp.competitors || [];
        const away = competitors.find(c => c.homeAway === 'away') || {};
        const home = competitors.find(c => c.homeAway === 'home') || {};
        const aName = (away.team && away.team.displayName) || 'Away';
        const hName = (home.team && home.team.displayName) || 'Home';
        const aScore = away.score, hScore = home.score;
        const venueObj = (data.gameInfo && data.gameInfo.venue) || {};
        const venue = venueObj.fullName || '';
        const addr = venueObj.address || {};
        const dateStr = fmtDate(comp.date);
        const st = (comp.status && comp.status.type) || {};
        const state = st.state || 'pre';

        let statusLabel;
        if (state === 'post') statusLabel = (aScore != null && hScore != null) ? `Final ${aScore}–${hScore}` : 'Final';
        else if (state === 'in') statusLabel = st.shortDetail || 'Live';
        else statusLabel = st.shortDetail || st.detail || 'Scheduled';

        const canonical = `https://sportstrata.cc/nfl/game/${id}`;
        const matchup = `${aName} vs ${hName}`;
        const title = `${aName} @ ${hName} — ${statusLabel}${dateStr ? ` · ${dateStr}` : ''} | SportStrata`;
        const desc = `${matchup}${dateStr ? ` on ${dateStr}` : ''}${venue ? ` at ${venue}` : ''}. ${statusLabel}. Box score, live scoring and matchup analysis on SportStrata — free, no login.`;

        // Same shape as _nlgEventJsonLd in js/nflLiveGame.js, which replaces this
        // block (same element id) once the SPA has rendered the game.
        const team = (c, name) => {
            const abbr = String((c.team && c.team.abbreviation) || '').toUpperCase();
            return { '@type': 'SportsTeam', name, ...(abbr ? { url: `https://sportstrata.cc/nfl/team/${(abbr === 'WAS' ? 'WSH' : abbr).toLowerCase()}` } : {}) };
        };
        const homeTeam = team(home, hName), awayTeam = team(away, aName);
        const jsonld = JSON.stringify({
            '@context': 'https://schema.org', '@type': 'SportsEvent',
            name: `${aName} at ${hName}`, sport: 'American Football', url: canonical,
            ...(comp.date ? { startDate: comp.date } : {}),
            ...(venue ? { location: { '@type': 'Place', name: venue,
                ...(addr.city ? { address: { '@type': 'PostalAddress', addressLocality: addr.city, ...(addr.state ? { addressRegion: addr.state } : {}), ...(addr.country ? { addressCountry: addr.country } : {}) } } : {}) } } : {}),
            homeTeam, awayTeam, competitor: [awayTeam, homeTeam],
            ...(state !== 'post' ? { eventStatus: 'https://schema.org/EventScheduled' } : {})
        });

        const snapshot =
            `<section class="ss-prerender"><h1>${esc(aName)} @ ${esc(hName)}</h1>` +
            `<p>${esc(statusLabel)}${dateStr ? ' · ' + esc(dateStr) : ''}${venue ? ' · ' + esc(venue) : ''}</p>` +
            `<p>Live box score, scoring plays, and matchup analysis for ${esc(aName)} vs ${esc(hName)} on SportStrata — free, no login, no ads.</p>` + staleNote(src, 'Game details') + `</section>`;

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
            .replace('</head>', `<script type="application/ld+json" id="ssEventLd">${jsonld.replace(/</g, "\\u003c")}</script><script>window.__SS_ROUTE=${JSON.stringify('nfl-game-' + id)};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', `<div id="playersGrid" class="players-grid">${snapshot}</div>`);
        html = html.replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');

        html = setOgImage(html, ogCardUrl({ eyebrow: `SportStrata · NFL${dateStr ? ' · ' + dateStr : ''}`, title: `${aName} @ ${hName}`, stat: statusLabel }), `${aName} at ${hName}, ${statusLabel}`);
        return new Response(html, {
            headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': pageCacheControl(src, 120) }
        });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect('https://sportstrata.cc/#nfl-games', 302); }
    }
}
