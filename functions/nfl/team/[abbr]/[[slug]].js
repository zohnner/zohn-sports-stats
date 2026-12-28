// Pages Function: /nfl/team/:abbr(/:slug) — crawlable, prerendered NFL team page (D-045 P2).
// Clones the D-041 pattern: SPA shell via env.ASSETS + per-team head (SportsTeam JSON-LD)
// + crawlable snapshot + __SS_ROUTE=nfl-team-{ABBR}. Same HTML for humans and bots; fail-safe.
//
// D-114 update: added back-links to /nfl, /nfl/leaders, plus an "Other NFL Teams"
// directory (reusing the `list` already fetched below at zero extra cost) — team
// pages previously had zero outbound links.
// D-114 fix: site.api.espn.com is Cloudflare-egress-blocked (D-062, Akamai 403) --
// this file was never updated with the host-swap fix already applied everywhere
// else in functions/api/*.js, so every NFL team page silently fell back to the
// plain shell. site.web.api.espn.com serves the identical response shape.
import { shell, rawShell, ogCardUrl, setOgImage } from '../../../_shell.js';
import { readSource, TOLERANCE, SHAPES, staleNote, pageCacheControl } from '../../../_espnSource.js';
import { readStories, storiesForTeam, storyListHtml } from '../../../_storyLinks.js';
import { nflverseTeams, NFLVERSE_CREDIT } from '../../../_nflverse.js';

const TEAMS = 'https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/teams';
const ESPN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

export async function onRequest(context) {
    const { request, env, params } = context;
    const abbr = String(params.abbr || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    try {
        if (!abbr || !env.ASSETS) return shell(env, request.url);
        const src = await readSource('teams:nfl', TEAMS, {
            maxStaleMs: TOLERANCE.team, validate: SHAPES.teams, waitUntil: p => context.waitUntil(p),
            init: { headers: { 'User-Agent': ESPN_UA }, cf: { cacheTtl: 86400, cacheEverything: true } },
        });
        const data = src.data;
        const espn = (data && data.sports && data.sports[0] && data.sports[0].leagues && data.sports[0].leagues[0] && data.sports[0].leagues[0].teams) || [];
        const fromNflverse = !espn.length;
        const list = fromNflverse ? await nflverseTeams() : espn.map(w => w.team).filter(Boolean);
        const team = list.find(t => String(t.abbreviation || '').toUpperCase() === abbr);
        if (!team) return shell(env, request.url);

        const A     = team.abbreviation || abbr;
        const name  = team.displayName || A;
        const slug  = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const canonical = `https://sportstrata.cc/nfl/team/${A.toLowerCase()}/${slug}`;
        const route = 'nfl-team-' + A;
        const title = `${name} — Roster, Depth Chart, Schedule & Fantasy | SportStrata`;
        const desc  = `${name} — NFL roster and depth chart, schedule, standings, and top fantasy assets by ADP. Free, no login.`;
        const jsonld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'SportsTeam', name, sport: 'American Football', url: canonical });

        const otherTeams = list
            .filter(t => t && t.abbreviation && t.displayName && String(t.abbreviation).toUpperCase() !== A.toUpperCase())
            .slice().sort((a, b) => a.displayName.localeCompare(b.displayName));
        const teamLinks = otherTeams.map(t =>
            `<li><a href="/nfl/team/${esc(t.abbreviation.toLowerCase())}">${esc(t.displayName)}</a></li>`).join('');

        const stories = storyListHtml(storiesForTeam(await readStories(env, request.url, 'nfl'), abbr).slice(0, 5), `SportStrata Stories featuring the ${name}`, { sport: 'nfl' });
        const snapshot =
            `<section class="ss-prerender"><h1>${esc(name)}</h1>` +
            `<p>${esc(name)} NFL roster, depth chart, schedule, standings and fantasy assets on SportStrata — free, no login, no ads.</p>` +
            `<p><a href="/nfl">NFL Home</a> · <a href="/nfl/leaders">NFL Stat Leaders</a> · <a href="/nfl/playoff-path/${esc(A.toLowerCase())}">What the ${esc(name)} need to make the playoffs</a></p>` +
            stories +
            `<h2>Other NFL Teams</h2><ul>${teamLinks}</ul>` + (fromNflverse ? NFLVERSE_CREDIT : '') + staleNote(src, 'Team details') + `</section>`;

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
            .replace('</head>', `<script type="application/ld+json">${jsonld.replace(/</g, "\\u003c")}</script><script>window.__SS_ROUTE=${JSON.stringify(route)};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', `<div id="playersGrid" class="players-grid">${snapshot}</div>`)
            .replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');
        html = setOgImage(html, ogCardUrl({ eyebrow: 'SportStrata · NFL', title: name, stat: 'Roster, depth chart, schedule and fantasy', accent: team.color }), `${name} on SportStrata`);
        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': pageCacheControl(src, 300) } });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect('https://sportstrata.cc/#nfl-teams', 302); }
    }
}
