// Pages Function: /nfl — clean, crawlable per-sport landing (D-045 P1).
// Clones the proven D-041 edge-render pattern: serve the real SPA shell with a
// per-sport <head> + a crawlable content snapshot + window.__SS_ROUTE hint the
// SPA honors on boot. Same HTML for humans and bots. Fail-safe to the app.
//
// D-114 update: added a real "Stat Leaders" card pointing at /nfl/leaders (no
// real path existed for standings yet, so that card stays hash-only) plus a
// full 32-team directory linking down into /nfl/team/:abbr.

import { shell, rawShell } from '../_shell.js';
import { readSource, TOLERANCE, SHAPES, staleNote } from '../_espnSource.js';
import { readStories, storyListHtml } from '../_storyLinks.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// D-062: site.api.espn.com is Cloudflare-egress-blocked (Akamai 403); every
// functions/api/*.js proxy already swaps to site.web.api.espn.com (byte-identical
// shape). Using the working host + UA from the start here, since teamDirectory()
// is new in this same change.
const ESPN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const TITLE = "NFL Fantasy Tools, Mock Draft, Rankings & Scores | SportStrata";
const DESC  = "Free NFL fantasy tools: live Monte Carlo mock draft, value-based (VORP) rankings, tiers and sleepers, standings and live scores. No login, no ads.";
const H1    = "NFL Stats & Fantasy Tools";
const CANON = 'https://sportstrata.cc/nfl';
const ROUTE = "nfl-home";
const CARDS = [["Stat Leaders", "/nfl/leaders"], ["Playoff Path", "/nfl/playoff-path"], ["Mock Draft", "#nfl-mock"], ["Draft Kit", "#nfl-draftkit"], ["Standings", "#nfl-standings"], ["Scores", "#nfl-games"]];

async function teamDirectory() {
    try {
        const src = await readSource('teams:nfl', 'https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/teams', {
            maxStaleMs: TOLERANCE.team, validate: SHAPES.teams,
            init: { headers: { 'User-Agent': ESPN_UA }, cf: { cacheTtl: 86400, cacheEverything: true } },
        });
        if (!src.data) return '';
        const data = src.data;
        const list = (data.sports && data.sports[0] && data.sports[0].leagues && data.sports[0].leagues[0] && data.sports[0].leagues[0].teams) || [];
        const teams = list.map(w => w.team).filter(t => t && t.abbreviation && t.displayName)
            .slice().sort((a, b) => a.displayName.localeCompare(b.displayName));
        if (!teams.length) return '';
        const items = teams.map(t =>
            `<li><a href="/nfl/team/${esc(t.abbreviation.toLowerCase())}">${esc(t.displayName)}</a></li>`).join('');
        return `<h2>All 32 NFL Teams</h2><ul>${items}</ul>` + staleNote(src, 'Team list');
    } catch (_) { return ''; }
}

export async function onRequest(context) {
    const { request, env } = context;
    try {
        if (!env.ASSETS) return shell(env, request.url);
        const jsonld = JSON.stringify({
            '@context': 'https://schema.org', '@type': 'WebPage',
            name: TITLE, url: CANON, description: DESC,
            isPartOf: { '@type': 'WebSite', name: 'SportStrata', url: 'https://sportstrata.cc' },
            about: { '@type': 'SportsOrganization', name: "National Football League", sport: "American Football" }
        });
        const links = CARDS.map(c => `<li><a href="${esc(c[1])}">${esc(c[0])}</a></li>`).join('');
        const teams = await teamDirectory();
        const stories = storyListHtml((await readStories(env, request.url, 'nfl')).slice(0, 5), 'Latest SportStrata Stories', { sport: 'nfl' });
        const snapshot =
            `<section class="ss-prerender"><h1>${esc(H1)}</h1>` +
            `<p>${esc(DESC)}</p><ul>${links}</ul>${stories}${teams}</section>`;

        let html = await (await rawShell(env, request.url)).text();
        html = html
            .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(TITLE)}</title>`)
            .replace(/(<meta name="description" content=")[^"]*(">)/, `$1${esc(DESC)}$2`)
            .replace(/(<link id="canonicalLink" rel="canonical"\s*href=")[^"]*(">)/, `$1${CANON}$2`)
            .replace(/(<meta id="ogUrl"\s*property="og:url"\s*content=")[^"]*(">)/, `$1${CANON}$2`)
            .replace(/(<meta id="ogTitle"\s*property="og:title"\s*content=")[^"]*(">)/, `$1${esc(TITLE)}$2`)
            .replace(/(<meta id="ogDescription"\s*property="og:description"\s*content=")[^"]*(">)/, `$1${esc(DESC)}$2`)
            .replace(/(<meta id="twTitle" name="twitter:title" content=")[^"]*(">)/, `$1${esc(TITLE)}$2`)
            .replace(/(<meta id="twDescription" name="twitter:description" content=")[^"]*(">)/, `$1${esc(DESC)}$2`)
            .replace('</head>', `<script type="application/ld+json">${jsonld.replace(/</g, "\\u003c")}</script><script>window.__SS_ROUTE=${JSON.stringify(ROUTE)};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', `<div id="playersGrid" class="players-grid">${snapshot}</div>`);
        html = html.replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');
        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect('https://sportstrata.cc/#' + ROUTE, 302); }
    }
}
