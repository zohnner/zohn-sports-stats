// Pages Function: /ncaaf/playoff — crawlable College Football Playoff page.
// The format explainer is true all season, so it always renders (the
// functions/nfl/pickem.js pattern). The committee's current top 12 is added
// when ESPN answers; it is labelled as the ranking, not the field, because the
// selection rules (js/cfpBracket.js, run in the browser) can move teams in and
// out. __SS_ROUTE=ncaaf-playoff hydrates the SPA bracket view.

import { shell, rawShell } from '../_shell.js';
import { readSource, TOLERANCE, SHAPES, staleNote, pageCacheControl } from '../_espnSource.js';

function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

const FAQ = [
    ['How many teams make the College Football Playoff?',
        'Twelve. The SEC, Big Ten, Big 12 and ACC champions get automatic bids, as does the highest-ranked team from the American, Conference USA, MAC, Mountain West, Pac-12 and Sun Belt, and Notre Dame if it is ranked in the top 12. The rest are at-large teams taken in committee-ranking order.'],
    ['How are the seeds set?',
        'Straight from the final committee ranking. Seeds 1 to 4 get first-round byes; seeds 5 to 8 host seeds 12 to 9 on campus. There is no reseeding after the first round.'],
    ['Who decides the field?',
        'The CFP selection committee, on Selection Day after the conference championship games. SportStrata projects the field from the committee ranking until then, and shows the official bracket with live scores once it is set.'],
];

async function committeeSection(request) {
    try {
        const src = await readSource('rankings:ncaaf', new URL('/api/ncaaf?path=/rankings', request.url), {
            maxStaleMs: TOLERANCE.rankings, validate: SHAPES.rankings,
            init: { cf: { cacheTtl: 1800, cacheEverything: true } },
        });
        const poll = src.data && (src.data.rankings || []).find(p => /committee/i.test(p.name || p.shortName || ''));
        const ranks = poll ? (poll.ranks || []).slice(0, 12) : [];
        if (!ranks.length) return { html: '', src };
        const week = (poll.occurrence && poll.occurrence.displayValue) || '';
        const items = ranks.map(rk => {
            const t = rk.team || {};
            const name = t.displayName || t.location || t.name || '?';
            return `<li>${rk.current}. ${esc(name)}${rk.recordSummary ? ` (${esc(rk.recordSummary)})` : ''}</li>`;
        }).join('');
        return {
            src,
            html: `<h2>The committee's top 12${week ? ` (${esc(week)})` : ''}</h2>` +
                `<p>This is the ranking, not the field: automatic bids for conference champions can move teams in and out.</p>` +
                `<ol>${items}</ol>` + staleNote(src, 'Committee ranking'),
        };
    } catch (_) {
        return { html: '', src: null };
    }
}

export async function onRequest(context) {
    const { request, env } = context;
    try {
        if (!env.ASSETS) return shell(env, request.url);
        const { html: rankHtml, src } = await committeeSection(request);

        const canonical = 'https://sportstrata.cc/ncaaf/playoff';
        const title = 'College Football Playoff Bracket: Projected Field, Seeds & Live Results | SportStrata';
        const desc = 'The 12-team College Football Playoff: who gets in and why, seeds and byes from the committee ranking, then the official bracket with live scores. Free, no login, no ads.';

        const jsonld = JSON.stringify({
            '@context': 'https://schema.org', '@type': 'FAQPage', url: canonical,
            mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
        });

        const snapshot =
            `<section class="ss-prerender"><h1>College Football Playoff</h1>` +
            `<p>The projected 12-team field from the committee ranking, each team labelled with the rule that puts it in, then the official bracket with live scores through the national championship.</p>` +
            rankHtml +
            FAQ.map(([q, a]) => `<h2>${esc(q)}</h2><p>${esc(a)}</p>`).join('') +
            `<p><a href="/ncaaf/rankings">College football rankings</a> · <a href="/ncaaf/standings">Conference standings</a></p>` +
            `</section>`;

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
            .replace('</head>', `<script type="application/ld+json">${jsonld.replace(/</g, "\\u003c")}</script><script>window.__SS_ROUTE=${JSON.stringify('ncaaf-playoff')};</script></head>`)
            .replace('<div id="playersGrid" class="players-grid"></div>', `<div id="playersGrid" class="players-grid">${snapshot}</div>`);
        html = html.replace(/\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g, '$1="/');

        const cc = src && src.data ? pageCacheControl(src, 1800) : 'public, max-age=300';
        return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cc } });
    } catch (e) {
        try { return await shell(env, request.url); }
        catch (_) { return Response.redirect('https://sportstrata.cc/#ncaaf-playoff', 302); }
    }
}
