// Pages Function: /ncaab/standings — crawlable, prerendered NCAA men's college
// basketball conference standings page. Promotes the existing hash-only
// ncaab-standings view (js/ncaab.js's displayNCAABStandings) to a real path
// URL. Clone of functions/ncaaf/standings.js — same recursive collector, same
// upstream shape (data.children = conferences, each with either
// standings.entries directly or children = divisions with entries; D-I
// basketball conferences are mostly flat per /api/ncaabstandings's own
// comment, but the collector handles either shape without special-casing).
// Same HTML for humans and bots; fail-safe. Self-fetches /api/ncaabstandings
// (same-origin) so season-default logic lives in one place, not duplicated here.

import { shell, rawShell } from '../_shell.js';
import { readSource, assetSnapshot, TOLERANCE, SHAPES, staleNote, pageCacheControl } from '../_espnSource.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function collectConfs(node, trail, out) {
    const nm = node.name || node.abbreviation;
    const t2 = nm ? [...trail, nm] : trail;
    const entries = (node.standings && node.standings.entries) || [];
    if (entries.length) {
        const label = t2.join(' — ') || nm || 'Conference';
        const teams = entries.map(e => {
            const t = e.team || {};
            const stat = (names) => (e.stats || []).find(x => names.includes(x.name) || names.includes(x.type)) || null;
            const w = stat(['wins']), l = stat(['losses']);
            const record = (w && l) ? `${w.displayValue}-${l.displayValue}` : '';
            return { name: t.displayName || t.name || t.location || '?', record };
        }).filter(t => t.name && t.name !== '?');
        if (teams.length) out.push({ name: label, teams });
    }
    for (const c of (node.children || [])) collectConfs(c, t2, out);
}

export async function onRequest(context) {
    const { request, env } = context;
    try {
        if (!env.ASSETS) return shell(env, request.url);
        const src = await readSource('standings:ncaab', new URL('/api/ncaabstandings', request.url), {
            maxStaleMs: TOLERANCE.standings, validate: SHAPES.standings, waitUntil: p => context.waitUntil(p),
            fileSnapshot: assetSnapshot(env, request.url, 'standings-ncaab'),
            init: { cf: { cacheTtl: 1800, cacheEverything: true } },
        });
        if (!src.data) return shell(env, request.url);
        const data = src.data;

        const confs = [];
        for (const c of (data.children || [])) collectConfs(c, [], confs);
        const sections = confs.filter(c => c.teams.length).slice(0, 6);
        if (!sections.length) return shell(env, request.url);

        const canonical = 'https://sportstrata.cc/ncaab/standings';
        const title = `College Basketball Standings — Conference Records | SportStrata`;
        const desc  = `NCAA men's college basketball standings by conference — win-loss records for every Division I conference, updated throughout the season. Free, no login, no ads.`;

        const confItems = sections.map(s => `<li>${esc(s.name)}</li>`).join('');
        const jsonld = JSON.stringify({
            '@context': 'https://schema.org', '@type': 'ItemList',
            name: 'College Basketball Conference Standings', url: canonical,
            itemListElement: sections.map((s, i) => ({ '@type': 'ListItem', position: i + 1, name: s.name }))
        });

        const sectionHtml = sections.map(s => {
            const rows = s.teams.slice(0, 8).map(t => `<li>${esc(t.name)}${t.record ? ` (${esc(t.record)})` : ''}</li>`).join('');
            return `<h2>${esc(s.name)}</h2><ol>${rows}</ol>`;
        }).join('');

        const snapshot =
            `<section class="ss-prerender"><h1>College Basketball Standings</h1>` +
            `<p>Conference-by-conference standings with win-loss records, updated throughout the season on SportStrata — free, no login, no ads.</p>` +
            `<p>Conferences: <ul>${confItems}</ul></p>` +
            sectionHtml + staleNote(src, 'Standings') + `</section>`;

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
            .replace('</head>', `<script type="application/ld+json">${jsonld.replace(/</g, "\\u003c")}</script><script>window.__SS_ROUTE=${JSON.stringify('ncaab-standings')};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', `<div id="playersGrid" class="players-grid">${snapshot}</div>`);
        html = html.replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');

        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': pageCacheControl(src, 1800) } });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect('https://sportstrata.cc/#ncaab-standings', 302); }
    }
}
