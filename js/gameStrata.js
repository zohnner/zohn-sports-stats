// ============================================================
// GameStrata — the lead line, headline and colors on a home score card (D-253).
// Pure: takes a Scorebug model (and the game's scoring points), returns data.
// Scorebug.cardParts draws it; GameDay fetches the points.
// Tests: tests/gameStrata.test.js
//
// Points are { n, p: [[t, away, home], ...] }: n periods, t seconds of game
// time elapsed when the score became away-home. `coarse` marks points built
// from period scores alone, which can't see a lead change inside a period.
// Baseball counts outs, not seconds, and needs no fetch: one team bats at a
// time, so the inning scores already hold every lead change.
// ============================================================
const GameStrata = (() => {
    const REGULATION = { nfl: 4, ncaaf: 4, nba: 4, wnba: 4, ncaab: 2, mlb: 9 };
    const INNING = 6; // outs
    const MINUTES = { nfl: 15, ncaaf: 15, nba: 12, wnba: 10, ncaab: 20 };
    // College football overtime has no clock: five minutes is only its width.
    const OT_MINUTES = { nfl: 10, ncaaf: 5, nba: 5, wnba: 5, ncaab: 5 };
    // The lead that fills the strip. One scale per sport, so cards compare.
    const FULL = { nfl: 21, ncaaf: 21, nba: 24, wnba: 24, ncaab: 24, mlb: 8 };
    const COMEBACK = { nfl: 10, ncaaf: 10, nba: 15, wnba: 15, ncaab: 10, mlb: 4 };
    const CHANGES = { nfl: 4, ncaaf: 4, nba: 8, wnba: 8, ncaab: 8, mlb: 4 };
    const BIG_LEAD = { nfl: 21, ncaaf: 21, nba: 18, wnba: 18, ncaab: 18, mlb: 8 };
    const PEAK_LABEL = { mlb: 4 };
    const BIG_INNING = 6;
    const BIG_PERIOD = 20;
    const LATE = 120;
    const SLATE_MIN_FINALS = 8;
    const NEUTRAL = '#8fa3bf';

    const sum = a => a.reduce((x, y) => x + y, 0);
    const num = v => Number(v) || 0;
    const has = sport => !!REGULATION[sport];
    const needsPlays = sport => !!MINUTES[sport];
    const ordinal = n => n + (/1\d$/.test(n) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

    // ── Game time ────────────────────────────────────────────
    const len = (sport, q) => sport === 'mlb' ? INNING : (q <= REGULATION[sport] ? MINUTES : OT_MINUTES)[sport] * 60;
    function start(sport, q) {
        if (sport === 'mlb') return (q - 1) * INNING;
        const reg = REGULATION[sport];
        return Math.min(q - 1, reg) * MINUTES[sport] * 60 + Math.max(0, q - 1 - reg) * OT_MINUTES[sport] * 60;
    }
    const total = (sport, n) => start(sport, n + 1);
    function clockSeconds(c) {
        const p = String(c == null ? '' : c).split(':');
        return p.length > 1 ? num(p[0]) * 60 + num(p[1]) : num(p[0]);
    }
    function periodName(sport, q) {
        const reg = REGULATION[sport];
        if (q > reg) return q === reg + 1 ? 'OT' : `${q - reg}OT`;
        return ['1st', '2nd', '3rd', '4th'][q - 1] + (reg === 2 ? ' half' : '');
    }
    // Elapsed seconds from ESPN's status text ("4:12 - 3rd", "Halftime",
    // "End of 1st"), or null when it names no moment.
    function elapsed(sport, text) {
        const s = String(text || ''), reg = REGULATION[sport];
        if (!reg || !needsPlays(sport)) return null;
        if (/^half/i.test(s)) return start(sport, reg / 2 + 1);
        const period = w => {
            const ot = /^(\d*)OT/i.exec(w);
            return ot ? reg + (num(ot[1]) || 1) : num((/^(\d)(st|nd|rd|th)/i.exec(w) || [])[1]);
        };
        const end = /^end of (\w+)/i.exec(s);
        if (end) { const q = period(end[1]); return q ? start(sport, q + 1) : null; }
        const at = /^(\d+:\d+|\d+\.\d)\s*-\s*(\w+)/.exec(s);
        const q = at && period(at[2]);
        if (!q || (sport === 'ncaaf' && q > reg)) return null;
        return start(sport, q) + Math.max(0, len(sport, q) - clockSeconds(at[1]));
    }

    const moment = m => m.sport === 'mlb' ? m.outsGone ?? null : elapsed(m.sport, m.clockText);

    // ── Points ───────────────────────────────────────────────

    // ESPN /summary → points, or null. Football lists scoringPlays; basketball
    // flags them inside plays.
    function points(sport, summary) {
        if (!needsPlays(sport) || !summary) return null;
        const plays = summary.scoringPlays || (summary.plays || []).filter(x => x && x.scoringPlay);
        const reg = REGULATION[sport];
        const rows = plays.map(x => ({ q: num(x.period && x.period.number), c: x.clock && x.clock.displayValue, a: num(x.awayScore), h: num(x.homeScore) })).filter(r => r.q);
        if (!rows.length) return null;
        const p = rows.map((r, i) => {
            let into = Math.max(0, len(sport, r.q) - clockSeconds(r.c));
            if (sport === 'ncaaf' && r.q > reg) {
                const same = rows.filter(x => x.q === r.q);
                into = len(sport, r.q) * (same.indexOf(rows[i]) + 1) / same.length;
            }
            return [Math.round(start(sport, r.q) + into), r.a, r.h];
        }).sort((x, y) => x[0] - y[0] || (x[1] + x[2]) - (y[1] + y[2]));
        return { n: Math.max(reg, ...rows.map(r => r.q)), p };
    }

    // Period scores, or null when they can't be trusted to describe the game:
    // a final whose periods don't add up to its score. Five innings make a game.
    function periods(m) {
        const p = m && m.periods;
        if (!p || !has(m.sport)) return null;
        const n = Math.max((p.away || []).length, (p.home || []).length);
        const fill = a => Array.from({ length: n }, (_, i) => num((a || [])[i]));
        const away = fill(p.away), home = fill(p.home);
        if (m.status === 'final' && (n < (m.sport === 'mlb' ? 5 : REGULATION[m.sport])
            || sum(away) !== num(m.away.score) || sum(home) !== num(m.home.score))) return null;
        return { away, home };
    }
    function coarsePoints(m) {
        const p = periods(m);
        if (!p || !p.away.length) return null;
        let a = 0, h = 0;
        const now = m.status === 'live' ? moment(m) : null;
        return {
            n: Math.max(REGULATION[m.sport], p.away.length), coarse: true,
            p: p.away.map((v, i) => { a += v; h += p.home[i]; return [Math.min(start(m.sport, i + 2), now == null ? Infinity : now), a, h]; }),
        };
    }
    // Baseball: the score after each half inning. `end` stops the line where a
    // shortened game did.
    function innings(m) {
        const s = periods(m);
        if (!s || !s.away.length) return null;
        const played = s.away.length, now = m.status === 'live' ? moment(m) : null, p = [[0, 0, 0]];
        let a = 0, h = 0;
        for (let i = 0; i < played * 2; i++) {
            const from = i * INNING / 2;
            if (now != null && from > now) break;
            if (i % 2) h += s.home[i >> 1]; else a += s.away[i >> 1];
            p.push([Math.min(from + INNING / 2, now == null ? Infinity : now), a, h]);
        }
        return { n: Math.max(REGULATION.mlb, played), p, now: now ?? undefined, end: played * INNING };
    }
    // The points to draw: the real ones when they reach the final score,
    // else the period version, else null. pts undefined = still loading.
    function usable(m, pts) {
        if (!m || !has(m.sport) || m.status === 'upcoming' || pts === undefined) return null;
        if (m.sport === 'mlb') return innings(m);
        const last = pts && pts.p[pts.p.length - 1];
        if (last && (m.status !== 'final' || (last[1] === num(m.away.score) && last[2] === num(m.home.score)))) return pts;
        return coarsePoints(m);
    }
    // A live game's points carried up to the score and clock the scoreboard
    // shows now, so a card doesn't refetch every play. null when the
    // scoreboard names no moment to put a new score at.
    function extend(m, pts) {
        const last = pts.p[pts.p.length - 1] || [0, 0, 0];
        const a = num(m.away.score), h = num(m.home.score);
        if (m.status === 'final') {
            const n = Math.max(pts.n, ((m.periods && m.periods.away) || []).length);
            return last[1] === a && last[2] === h ? { n, p: pts.p } : { n, p: [...pts.p, [total(m.sport, n), a, h]] };
        }
        const now = moment(m);
        const n = Math.max(pts.n, ((m.periods && m.periods.away) || []).length);
        if (last[1] === a && last[2] === h) return { n, p: pts.p, now: now == null ? pts.now : Math.max(now, last[0]) };
        if (now == null || now < last[0] || a < last[1] || h < last[2]) return null;
        return { n, p: [...pts.p, [now, a, h]], now };
    }

    // ── The line ─────────────────────────────────────────────

    // Everything the drawing needs, in percent of the strip. Above 50 is the
    // away team's half (the row above), below it the home team's. Small leads
    // are lifted by a square root so a one-point game still shows.
    function line(m, pts) {
        const use = usable(m, pts);
        if (!use) return null;
        const sport = m.sport, T = total(sport, use.n), r = v => Math.round(v * 100) / 100;
        const X = t => r(Math.min(T, t) / T * 100);
        const Y = d => r(50 - Math.sign(d) * Math.sqrt(Math.min(FULL[sport], Math.abs(d)) / FULL[sport]) * 44);
        const last = use.p[use.p.length - 1];
        const end = m.status === 'final' ? use.end ?? T : Math.max(last[0], use.now || 0);
        const v = [[0, 50]];
        if (use.coarse) {
            use.p.forEach(([t, a, h]) => {
                const [x0, y0] = v[v.length - 1], x = X(t), y = Y(a - h);
                if ((y0 - 50) * (y - 50) < 0) v.push([r(x0 + (x - x0) * (50 - y0) / (y - y0)), 50]);
                v.push([x, y]);
            });
        } else {
            use.p.forEach(([t, a, h]) => { v.push([X(t), v[v.length - 1][1]], [X(t), Y(a - h)]); });
            v.push([X(end), v[v.length - 1][1]]);
        }
        const area = clip => `M0 50${v.map(([x, y]) => `L${x} ${clip(y)}`).join('')}V50Z`;
        const lead = last[1] - last[2];
        const top = use.coarse ? null : use.p.reduce((b, q) => (Math.abs(q[1] - q[2]) > Math.abs(b[1] - b[2]) ? q : b));
        const peak = top ? Math.abs(top[1] - top[2]) : 0;
        return {
            away: area(y => Math.min(50, y)), home: area(y => Math.max(50, y)),
            ticks: Array.from({ length: use.n - 1 }, (_, i) => X(start(sport, i + 2))),
            dot: { x: X(end), y: Y(lead), side: lead > 0 ? 'away' : lead < 0 ? 'home' : 'tie' },
            peak: peak >= (PEAK_LABEL[sport] || 7) ? { x: X(top[0]), lead: peak, side: top[1] > top[2] ? 'away' : 'home' } : null,
            coarse: !!use.coarse,
        };
    }
    // The score at a fraction of the strip: "3rd · BUF 13, GB 23".
    function readAt(m, pts, frac) {
        const use = usable(m, pts);
        if (!use || use.coarse) return '';
        const last = use.p[use.p.length - 1];
        const end = m.status === 'final' ? use.end ?? total(m.sport, use.n) : Math.max(last[0], use.now || 0);
        const t = Math.min(end, Math.max(0, frac) * total(m.sport, use.n));
        let at = [0, 0, 0], q = 1;
        if (m.sport === 'mlb') {
            const half = Math.max(0, Math.ceil(t / (INNING / 2)) - 1);
            at = use.p[Math.min(half + 1, use.p.length - 1)];
            return `${half % 2 ? 'Bottom' : 'Top'} ${ordinal((half >> 1) + 1)} · ${m.away.abbr} ${at[1]}, ${m.home.abbr} ${at[2]}`;
        }
        for (const x of use.p) if (x[0] <= t) at = x;
        while (q < use.n && start(m.sport, q + 1) <= t) q++;
        return `${periodName(m.sport, q)} · ${m.away.abbr} ${at[1]}, ${m.home.abbr} ${at[2]}`;
    }

    // What happened, from the winner's side, read off every score.
    function story(m, pts) {
        const s = m.away.winner ? 1 : -1;
        let side = 0, changes = 0, worst = 0, best = 0, go = null;
        pts.p.forEach(([t, a, h]) => {
            const d = s * (a - h);
            if (d && Math.sign(d) !== side) { if (side) changes++; side = Math.sign(d); }
            if (d <= 0) go = null; else if (go === null) go = t;
            worst = Math.min(worst, d); best = Math.max(best, d);
        });
        return { changes, worst: -worst, best, go, left: total(m.sport, pts.n) - go };
    }

    function mlbHeadline(m, w, l, name, s) {
        if (!s) return num(l.score) === 0 ? SHUTOUT : null;
        const own = periods(m)[m.away.winner ? 'away' : 'home'], played = own.length, full = played >= REGULATION.mlb;
        if (full && l.hits === 0) return { text: 'No-hitter', rule: 'The losing team had no hits in nine or more innings.' };
        const inning = Math.ceil(s.go / INNING), late = inning >= REGULATION.mlb;
        const walkOff = late && m.home.winner && s.left === 0;
        const how = walkOff ? 'walked it off' : `won it in the ${ordinal(inning)}`;
        if (s.worst >= COMEBACK.mlb) return { text: `${name} trailed by ${s.worst}, ${late ? how : 'won anyway'}`, rule: `The winner was down ${COMEBACK.mlb} or more.` };
        if (walkOff) return { text: `${name} ${how}`, rule: 'The home team took the lead in its last at-bat, which ended the game.' };
        if (num(l.score) === 0) return SHUTOUT;
        if (late) return { text: `${name} ${how}`, rule: 'The winner took the lead for good in the ninth inning or later.' };
        if (!full) return { text: `Called after ${played} innings`, rule: 'The game ended before nine innings.' };
        if (s.changes >= CHANGES.mlb) return { text: `${s.changes} lead changes`, rule: `The lead passed from one team to the other ${CHANGES.mlb} or more times.` };
        const big = own.indexOf(Math.max(...own));
        if (own[big] >= BIG_INNING) return { text: `${name} scored ${own[big]} in the ${ordinal(big + 1)}`, rule: `The winner scored ${BIG_INNING} or more in one inning.` };
        if (s.best >= BIG_LEAD.mlb) return { text: `${name} led by ${s.best}`, rule: `The winner led by ${BIG_LEAD.mlb} or more.` };
        return null;
    }
    const SHUTOUT = { text: 'Shutout', rule: 'The losing team scored 0.' };

    // The one thing worth saying about a game, or null. Every line is computed
    // and carries the rule that produced it. First match wins.
    // opts.slateHigh: key of the week's highest-scoring NFL final (slateHigh below).
    // opts.points: undefined while loading, when a final says nothing yet
    // rather than something the full record would replace.
    function headline(m, opts) {
        if (!m || !has(m.sport)) return null;
        const { away, home } = m;
        if (m.status === 'upcoming') {
            const games = String(away.record || '').split('-').reduce((n, x) => n + num(x), 0);
            return away.record && away.record === home.record && games >= 4
                ? { text: `Both teams ${away.record}`, rule: 'Same record, four or more games played.' } : null;
        }
        if (m.status !== 'final' || away.winner === home.winner || !opts || opts.points === undefined) return null;
        const w = away.winner ? away : home, l = away.winner ? home : away;
        const name = w.short || w.name;
        if (m.sport === 'mlb') { const use = usable(m, opts.points); return mlbHeadline(m, w, l, name, use && story(m, use)); }
        if (l.rank && (!w.rank || w.rank > l.rank)) {
            return { text: `${w.rank ? `No. ${w.rank}` : 'Unranked ' + name} beat No. ${l.rank}`, rule: 'The lower-ranked team won.' };
        }
        if (num(l.score) === 0) return SHUTOUT;

        const use = usable(m, opts.points), reg = REGULATION[m.sport];
        const s = use && story(m, use), full = !!use && !use.coarse;
        const ot = !!use && use.n > reg;
        // College overtime has no clock to quote.
        const late = full && s.left <= LATE && !(ot && m.sport === 'ncaaf');
        const when = !late ? '' : s.left < 1 ? 'as time expired' : `with ${Math.floor(s.left / 60)}:${String(s.left % 60).padStart(2, '0')} left`;
        const down = COMEBACK[m.sport];
        if (s && s.worst >= down) {
            return { text: `${name} trailed by ${s.worst}, won ${when || (ot ? 'in overtime' : 'anyway')}`,
                rule: `The winner was down ${down} or more${full ? '' : ' at a period break'}.` };
        }
        if (late) return { text: `${name} won it ${when}`, rule: 'The winner took the lead for good in the last two minutes.' };
        if (num(w.score) - num(l.score) === 1) return { text: 'Won by 1', rule: 'The final margin was one point.' };
        if (opts.slateHigh && opts.slateHigh === m.key) {
            return { text: `${num(w.score) + num(l.score)} points, most in the NFL this week`, rule: 'Highest combined score of the week\'s finals so far.' };
        }
        if (ot) return { text: 'Needed overtime', rule: 'Tied at the end of regulation.' };
        if (full && s.changes >= CHANGES[m.sport]) return { text: `${s.changes} lead changes`, rule: `The lead passed from one team to the other ${CHANGES[m.sport]} or more times.` };
        const p = periods(m);
        if (p && reg === 4) {
            const wp = away.winner ? p.away : p.home, lp = away.winner ? p.home : p.away;
            const big = wp.findIndex((x, i) => x - lp[i] >= BIG_PERIOD);
            if (big >= 0) return { text: `Won the ${['1st', '2nd', '3rd', '4th'][big]} quarter ${wp[big]}-${lp[big]}`, rule: `Outscored the other team by ${BIG_PERIOD} or more in one quarter.` };
        }
        if (full && s.best >= BIG_LEAD[m.sport]) return { text: `${name} led by ${s.best}`, rule: `The winner led by ${BIG_LEAD[m.sport]} or more.` };
        if (full && s.worst === 0) return { text: `${name} never trailed`, rule: 'The other team never had the lead.' };
        return null;
    }

    // ESPN's default NFL board is one week, so its highest-scoring final is the
    // week's. Null for a tie, or before enough games are final to mean anything.
    function slateHigh(models) {
        const finals = (models || []).filter(m => m && m.sport === 'nfl' && m.status === 'final')
            .map(m => ({ key: m.key, total: num(m.away.score) + num(m.home.score) }))
            .sort((a, b) => b.total - a.total);
        return finals.length >= SLATE_MIN_FINALS && finals[0].total > finals[1].total ? finals[0].key : null;
    }

    // Black or white text, whichever reads better on a fill. One of the two
    // always clears 4.5:1.
    function inkOn(hex) {
        return _contrastRatio(hex, '#000000') >= _contrastRatio(hex, '#ffffff') ? '#000000' : '#ffffff';
    }
    // A navy that vanishes into a dark card, lightened until it shows. Still the
    // team's hue, where the alternative is gray.
    function lifted(hex, bg) {
        const c = _parseCssColor(hex);
        if (!c || Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3)) < 40) return null;
        for (let k = 0; k <= 0.6; k += 0.05) {
            const x = '#' + c.slice(0, 3).map(v => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join('');
            if (_contrastRatio(x, bg) >= 2.8) return x;
        }
        return null;
    }
    // { away: { fill, ink }, home: { fill, ink } }, resolved so the two teams can
    // be told apart and both show against bg (default: the theme's card).
    function colors(m, bg) {
        if (!bg) {
            try { bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim(); } catch (_) { /* no DOM */ }
            bg = bg || '#0f182a';
        }
        const shows = c => {
            const ok = [c && c.primary, c && c.secondary, c && c.espn].filter(x => _parseCssColor(x) && _contrastRatio(x, bg) >= 2.4);
            if (ok.length < 2) { const x = lifted(c && c.primary, bg); if (x) ok.push(x); }
            return ok.length ? { primary: ok[0], secondary: ok[1] || null } : null;
        };
        const pair = _matchupTeamColors(shows(m.away.colors), shows(m.home.colors), NEUTRAL);
        const side = c => { const fill = _parseCssColor(c) ? c : NEUTRAL; return { fill, ink: inkOn(fill) }; };
        return { away: side(pair.away), home: side(pair.home) };
    }

    return { has, needsPlays, points, usable, extend, elapsed, line, readAt, headline, slateHigh, colors };
})();
if (typeof window !== 'undefined') window.GameStrata = GameStrata;
