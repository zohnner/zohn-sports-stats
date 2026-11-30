// ============================================================
// GameKit (D-217) — the parts every sport's game center shares, built once.
// The four viewers (js/liveGame.js, js/nflLiveGame.js, js/ncaafLiveGame.js,
// js/bballLiveGame.js + js/bballGameCenter.js) keep their own data logic and
// call these for the pieces a reader compares across sports: the state pill,
// the linescore, the loading skeleton and the empty state. A cohesion fix
// lands here once instead of four times.
// Loads right after js/detailFrame.js; nothing here names a sport.
// ============================================================
(function (global) {
    'use strict';
    const esc = s => (typeof _escHtml === 'function') ? _escHtml(s == null ? '' : String(s)) : String(s == null ? '' : s);

    // The one state pill (DESIGN.md invariant #1): live pulses in --color-live,
    // final recedes, upcoming is neutral. Same recipe as the score card's.
    function statePill(state, label) {
        const cls = state === 'live' ? 'live' : state === 'final' ? 'final' : 'sched';
        return `<span class="hgc-pill hgc-pill--${cls} gk-pill">${esc(label || (cls === 'live' ? 'Live' : cls === 'final' ? 'Final' : 'Scheduled'))}</span>`;
    }

    // The pill plus the game's own clock or start text beside it. ESPN states
    // ('pre' | 'in' | 'post') map onto the three house states; text that only
    // repeats the pill ("Final") is dropped, "Final/OT" is kept.
    function statusLine(state, text) {
        const st = state === 'in' || state === 'live' ? 'live' : state === 'post' || state === 'final' ? 'final' : 'sched';
        const t = String(text || '').trim();
        const redundant = !t || (st === 'final' && /^final$/i.test(t)) || (st === 'live' && /^(in progress|live)$/i.test(t));
        return `<span class="gk-status">${statePill(st)}${redundant ? '' : `<span class="gk-status-text">${esc(t)}</span>`}</span>`;
    }

    // One linescore for every sport. labels: the period headers; rows: away
    // first, then home ({abbr, cells: [n|null], totals: [n|null]});
    // totalLabels: ['T'] or baseball's ['R','H','E']; active: index of the
    // period in progress. An unplayed period reads an en dash.
    function linescore(o) {
        const labels = o.labels || [];
        const totals = o.totalLabels || ['T'];
        if (!labels.length || !(o.rows || []).length) return '';
        const act = i => (o.active === i ? ' class="gk-ls-active"' : '');
        const v = x => (x == null || x === '' ? '–' : esc(x));
        const head = `<tr><th scope="col"><span class="sr-only">Team</span></th>${labels.map((l, i) => `<th scope="col"${act(i)}>${esc(l)}</th>`).join('')}`
            + totals.map(t => `<th scope="col" class="gk-ls-tot">${esc(t)}</th>`).join('') + '</tr>';
        const body = o.rows.map(r => `<tr><th scope="row" class="gk-ls-team">${esc(r.abbr)}</th>`
            + labels.map((_, i) => `<td${act(i)}>${v((r.cells || [])[i])}</td>`).join('')
            + totals.map((_, i) => `<td class="gk-ls-tot">${v((r.totals || [])[i])}</td>`).join('') + '</tr>').join('');
        const table = `<div class="gk-ls-scroll"><table class="gk-ls"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
        return o.card === false ? table : `<div class="nlg-card gk-ls-card">${table}</div>`;
    }

    // Period labels for the timed sports: four quarters then OT, OT2...;
    // halves when the sport plays two (college basketball).
    function periodLabels(n, perRegulation) {
        const reg = perRegulation || 4;
        const out = [];
        for (let i = 0; i < n; i++) {
            if (i < reg) out.push(reg === 2 ? (i === 0 ? '1H' : '2H') : 'Q' + (i + 1));
            else out.push(i === reg ? 'OT' : 'OT' + (i - reg + 1));
        }
        return out;
    }

    // A probability as a whole percent that never claims certainty (DESIGN.md:
    // an estimate never renders 100%): >99 and <1 at the ends.
    function pct(v) {
        const n = Number(v) * 100;
        if (!Number.isFinite(n)) return '–';
        return n > 99.5 ? '>99' : n < 0.5 ? '<1' : String(Math.round(n));
    }

    // The win-probability card for viewers that have only ESPN's series: the
    // home side's trace above the 50% line in home color, below it in away
    // color, then the leader's current value and where the number comes from.
    // series: home win probabilities 0-1, oldest first. id: unique per page.
    function wpCard(o) {
        const s = (o.series || []).filter(v => Number.isFinite(v));
        if (s.length < 2) return '';
        const w = 220, h = 56, pad = 4, mid = h / 2, n = s.length;
        const pts = s.map((v, i) => `${(pad + i / (n - 1) * (w - pad * 2)).toFixed(1)},${(pad + (1 - v) * (h - pad * 2)).toFixed(1)}`).join(' ');
        const cur = s[n - 1];
        const lead = cur >= 0.5 ? o.homeAbbr : o.awayAbbr;
        const id = esc(o.id || 'gk-wp');
        return `<div class="nlg-side-card gk-wp"><h3 class="nlg-side-title">Win Probability</h3>
            <svg class="nlg-wp-svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${esc(lead)} ${pct(cur >= 0.5 ? cur : 1 - cur)}% to win">
                <defs>
                    <clipPath id="${id}-above"><rect x="0" y="0" width="${w}" height="${mid}"/></clipPath>
                    <clipPath id="${id}-below"><rect x="0" y="${mid}" width="${w}" height="${h - mid}"/></clipPath>
                </defs>
                <line class="spark-mid" x1="${pad}" y1="${mid}" x2="${w - pad}" y2="${mid}"/>
                <polyline points="${pts}" fill="none" stroke="${esc(o.homeColor)}" stroke-width="2" clip-path="url(#${id}-above)"/>
                <polyline points="${pts}" fill="none" stroke="${esc(o.awayColor)}" stroke-width="2" clip-path="url(#${id}-below)"/>
            </svg>
            <div class="nlg-wp-legend gk-wp-legend">
                <span class="gk-wp-now">${esc(lead)} ${pct(cur >= 0.5 ? cur : 1 - cur)}%</span>
                <span class="pct-caption">${esc(o.source || "ESPN's model")}</span>
            </div>
        </div>`;
    }

    // The one standings / teams group heading. ESPN group names arrive as
    // "Eastern Conference — Atlantic Division": the parent becomes the eyebrow
    // and the part that tells groups apart is the title, never truncated.
    // count: an optional team count shown after the title.
    function groupHeading(name, count) {
        const parts = String(name || '').split(' — ').map(x => x.trim()).filter(Boolean);
        const title = parts.length ? parts[parts.length - 1] : '';
        const parent = parts.slice(0, -1).join(' · ');
        return `<h2 class="gk-group-hd">${parent ? `<span class="eyebrow gk-group-parent">${esc(parent)}</span>` : ''}`
            + `<span class="gk-group-title">${esc(title)}${count != null ? `<span class="gk-group-count">${esc(count)}</span>` : ''}</span></h2>`;
    }

    // The one loading layout for a game center: header (two teams and a
    // score), the tab row, then a main column and a sidebar, at the sizes
    // the real page uses, so nothing jumps when data lands.
    function skeleton() {
        const line = (w, h) => `<div class="skeleton-line" style="width:${w};height:${h || 14}px"></div>`;
        const team = `<div class="gk-skel-team"><div class="skeleton-line gk-skel-logo"></div>${line('48px')}${line('64px', 34)}</div>`;
        return `<div class="gk-skel" aria-busy="true" aria-label="Loading game">
            <div class="gk-skel-head">${team}<div class="gk-skel-mid">${line('72px', 18)}${line('96px')}</div>${team}</div>
            <div class="gk-skel-tabs">${[0, 1, 2, 3, 4].map(() => line('72px', 16)).join('')}</div>
            <div class="gk-skel-body">
                <div class="gk-skel-main">${line('100%', 88)}${line('100%', 160)}${line('100%', 120)}</div>
                <div class="gk-skel-side">${line('100%', 120)}${line('100%', 180)}</div>
            </div>
        </div>`;
    }

    // The one empty or error state (DESIGN.md copy voice): what is missing,
    // why or the threshold, and the way out. action: {label, onclick} with
    // onclick a trusted JS string from the caller, never API data; leave it
    // out to wire the button with a listener (.gk-empty-action).
    function empty(o) {
        const a = o.action;
        return `<div class="gk-empty${o.error ? ' gk-empty--error' : ''}" role="${o.error ? 'alert' : 'status'}">`
            + `<p class="gk-empty-title">${esc(o.title)}</p>`
            + (o.detail ? `<p class="gk-empty-detail">${esc(o.detail)}</p>` : '')
            + (a ? `<button type="button" class="gk-empty-action"${a.onclick ? ` onclick="${a.onclick}"` : ''}>${esc(a.label)}</button>` : '')
            + `</div>`;
    }

    global.GameKit = { statePill, statusLine, groupHeading, linescore, pct, wpCard, periodLabels, skeleton, empty };
})(typeof window !== 'undefined' ? window : globalThis);
