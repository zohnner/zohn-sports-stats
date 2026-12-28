// Pages Function: /nfl/playoff-path and /nfl/playoff-path/:abbr (D-268).
// Head, headings and links are per team and static; the path itself is worked out
// in the reader's browser. This page prints no record, seed or scenario, so a
// cached copy can never state an old one, and it reads no upstream.
// /nfl/playoff-path?team=kc redirects: canonical URLs drop the query string, so a
// parameter could never be indexed as its own page.

import { shell, rawShell, absolutize, setCanonical, ogCardUrl, setOgImage } from '../../_shell.js';
import { NFL_TEAMS, findNflTeam } from '../../_nflTeams.js';

const SITE = 'https://sportstrata.cc';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pathOf = t => `/nfl/playoff-path/${t.abbr.toLowerCase()}`;

export function pageFor(team) {
    const title = team ? `What Do the ${team.nick} Need to Make the Playoffs? | SportStrata`
        : 'What Does Your Team Need to Make the Playoffs? NFL Playoff Scenarios | SportStrata';
    const desc = team ? `${team.name} playoff scenarios in plain English: what they have to do, the help they need, and who to root for this week. Free, no login.`
        : 'NFL playoff scenarios for all 32 teams in plain English: what your team has to do, the help it needs, and who to root for this week. Free, no login.';
    const h1 = team ? `What do the ${team.nick} need to make the playoffs?` : 'What does your team need to make the playoffs?';
    const divs = [...new Set(NFL_TEAMS.map(t => t.division))];
    const links = divs.map(d => `<h3>${d}</h3><ul>${NFL_TEAMS.filter(t => t.division === d)
        .map(t => `<li><a href="${pathOf(t)}">${esc(t.name)} playoff path</a></li>`).join('')}</ul>`).join('');
    const body = `<section class="ss-prerender"><h1>${esc(h1)}</h1>` +
        `<p>${team ? `The ${esc(team.name)} playoff picture` : 'Every team\'s playoff picture'}: whether they have clinched, control their destiny or need help, a checklist of what still has to happen, and who to root for this week. It is worked out from every game left on the schedule using the NFL's official tiebreakers, and it loads with the latest results.</p>` +
        `<p><a href="/nfl">NFL Home</a> · <a href="/nfl/standings">NFL Standings</a>${team ? ` · <a href="/nfl/team/${team.abbr.toLowerCase()}">${esc(team.name)}</a> · <a href="/nfl/playoff-path">All teams</a>` : ''}</p>` +
        `<h2>NFL playoff scenarios by team</h2>${links}</section>`;
    return { title, desc, h1, body, canonical: SITE + (team ? pathOf(team) : '/nfl/playoff-path'), route: `nfl-playoff-path${team ? `-${team.abbr}` : ''}` };
}

export async function onRequest(context) {
    const { request, env, params } = context;
    const url = new URL(request.url);
    const segs = [].concat(params.abbr || []);
    const asked = segs[0] || url.searchParams.get('team');
    const team = asked ? findNflTeam(asked) : null;
    // One URL per team, and an unknown one goes to the picker instead of a dead end.
    if (asked && (!team || segs.length !== 1 || segs[0] !== team.abbr.toLowerCase())) {
        return Response.redirect(url.origin + (team ? pathOf(team) : '/nfl/playoff-path'), team ? 301 : 302);
    }
    try {
        if (!env.ASSETS) return shell(env, request.url);
        const p = pageFor(team);
        const jsonld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', name: p.h1, description: p.desc, url: p.canonical });
        let html = await (await rawShell(env, request.url)).text();
        html = setCanonical(html, p.canonical)
            .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(p.title)}</title>`)
            .replace(/(<meta name="description" content=")[^"]*(">)/, `$1${esc(p.desc)}$2`)
            .replace(/(<meta id="ogTitle"\s*property="og:title"\s*content=")[^"]*(">)/, `$1${esc(p.title)}$2`)
            .replace(/(<meta id="ogDescription"\s*property="og:description"\s*content=")[^"]*(">)/, `$1${esc(p.desc)}$2`)
            .replace(/(<meta id="twTitle" name="twitter:title" content=")[^"]*(">)/, `$1${esc(p.title)}$2`)
            .replace(/(<meta id="twDescription" name="twitter:description" content=")[^"]*(">)/, `$1${esc(p.desc)}$2`)
            .replace('</head>', `<link rel="preload" href="/content/espn/nfl-playoff-path.json" as="fetch" crossorigin="anonymous"><script type="application/ld+json">${jsonld.replace(/</g, '\\u003c')}</script><script>window.__SS_ROUTE=${JSON.stringify(p.route)};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', `<div id="playersGrid" class="players-grid">${p.body}</div>`);
        html = setOgImage(absolutize(html), ogCardUrl({
            eyebrow: 'SportStrata · NFL Playoff Path', title: p.h1, stat: 'The checklist, the help, and who to root for',
        }), p.h1);
        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect(`https://sportstrata.cc/#${team ? `nfl-playoff-path-${team.abbr}` : 'nfl-playoff-path'}`, 302); }
    }
}
