// Pages Function: /ncaaf/leaders — crawlable, prerendered college football stat
// leaders (#247). Clone of functions/ncaab/leaders.js. Sources /api/ncaafstats
// (the client's own payload, D-044), with the daily committed snapshot as the
// fallback while ESPN refuses Cloudflare (D-176, D-262).
//
// ESPN's leaders include players outside the FBS; those come with no team
// abbreviation (the proxy maps FBS teams only), so the copy says "college
// football", never "FBS". Names link to the NCAAF player page.

import { shell, rawShell } from '../_shell.js';
import { readSource, assetSnapshot, TOLERANCE, SHAPES, staleNote, pageCacheControl } from '../_espnSource.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}
function slug(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

export async function onRequest(context) {
    const { request, env } = context;
    try {
        if (!env.ASSETS) return shell(env, request.url);
        const src = await readSource('leaders:ncaaf', new URL('/api/ncaafstats', request.url), {
            maxStaleMs: TOLERANCE.leaders, validate: SHAPES.leaders, waitUntil: p => context.waitUntil(p),
            fileSnapshot: assetSnapshot(env, request.url, 'leaders-ncaaf'),
            init: { cf: { cacheTtl: 900, cacheEverything: true } },
        });
        if (!src.data) return shell(env, request.url);
        const categories = src.data.categories || [];
        if (!categories.length) return shell(env, request.url);
        const season = /^\d{4}$/.test(String(src.data.season)) ? String(src.data.season) : '';

        const sections = categories.map(c => {
            const leaders = (c.leaders || []).slice(0, 5);
            if (!leaders.length) return null;
            const items = leaders.map(l => {
                const nameHtml = /^\d+$/.test(String(l.id || '')) ? `<a href="/ncaaf/player/${esc(l.id)}/${esc(slug(l.name))}">${esc(l.name)}</a>` : esc(l.name);
                return `<li>${nameHtml}${l.team ? ` (${esc(l.team)})` : ''} — ${esc(l.value)} ${esc(c.unit)}</li>`;
            }).join('');
            return { c, leaders, html: `<h2>${esc(c.label)} Leaders</h2><ol>${items}</ol>` };
        }).filter(Boolean);
        if (!sections.length) return shell(env, request.url);

        const canonical = 'https://sportstrata.cc/ncaaf/leaders';
        const title = `College Football Stat Leaders ${season} — Passing, Rushing, Receiving & Defense | SportStrata`;
        const desc  = `${season} college football statistical leaders: passing, rushing and receiving yards and touchdowns, receptions, tackles, sacks and interceptions. Free, no login, no ads.`;

        const headline = sections.find(s => s.c.key === 'passingYards') || sections[0];
        const jsonld = JSON.stringify({
            '@context': 'https://schema.org', '@type': 'ItemList',
            name: `College Football ${headline.c.label} Leaders ${season}`, url: canonical,
            itemListElement: headline.leaders.map((l, i) => ({
                '@type': 'ListItem', position: i + 1, name: `${l.name} — ${l.value} ${headline.c.unit}`
            }))
        });

        const snapshot =
            `<section class="ss-prerender"><h1>College Football Stat Leaders — ${esc(season)}</h1>` +
            `<p>${esc(season)} college football season totals: passing, rushing, receiving and defense.</p>` +
            `<p><a href="/ncaaf">College Football Home</a> · <a href="/ncaaf/standings">Standings</a> · <a href="/ncaaf/rankings">Rankings</a></p>` +
            sections.map(s => s.html).join('') + staleNote(src, 'Leaders') + `</section>`;

        let html = await (await rawShell(env, request.url)).text();
        html = html
            .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`)
            .replace(/(<meta name="description" content=")[^"]*(">)/, (_, a, b) => `${a}${esc(desc)}${b}`)
            .replace(/(<link id="canonicalLink" rel="canonical"\s*href=")[^"]*(">)/, (_, a, b) => `${a}${canonical}${b}`)
            .replace(/(<meta id="ogUrl"\s*property="og:url"\s*content=")[^"]*(">)/, (_, a, b) => `${a}${canonical}${b}`)
            .replace(/(<meta id="ogTitle"\s*property="og:title"\s*content=")[^"]*(">)/, (_, a, b) => `${a}${esc(title)}${b}`)
            .replace(/(<meta id="ogDescription"\s*property="og:description"\s*content=")[^"]*(">)/, (_, a, b) => `${a}${esc(desc)}${b}`)
            .replace(/(<meta id="twTitle" name="twitter:title" content=")[^"]*(">)/, (_, a, b) => `${a}${esc(title)}${b}`)
            .replace(/(<meta id="twDescription" name="twitter:description" content=")[^"]*(">)/, (_, a, b) => `${a}${esc(desc)}${b}`)
            .replace('</head>', () => `<script type="application/ld+json">${jsonld.replace(/</g, '\\u003c')}</script><script>window.__SS_ROUTE=${JSON.stringify('ncaaf-leaders')};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', () => `<div id="playersGrid" class="players-grid">${snapshot}</div>`);
        html = html.replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');

        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': pageCacheControl(src, 900) } });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect('https://sportstrata.cc/#ncaaf-leaders', 302); }
    }
}
