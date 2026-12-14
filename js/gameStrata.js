// ============================================================
// GameStrata — the core sample, headline and colors on a home score card (D-251).
// Pure: takes a Scorebug model, returns data. Scorebug.renderScoreCard draws it
// when a caller passes { strata: true }. Tests: tests/gameStrata.test.js
//
// A core sample is one layer per period, first period at the bottom. Thickness
// is the points both teams scored in it; color is the team that won it.
// ============================================================
const GameStrata = (() => {
    const REGULATION = { nfl: 4, ncaaf: 4, nba: 4, wnba: 4, ncaab: 2 };
    // Down this much at a period break, then won. Basketball swings wider.
    const COMEBACK = { nfl: 10, ncaaf: 10, nba: 15, wnba: 15, ncaab: 10 };
    const BIG_PERIOD = 20;
    const SLATE_MIN_FINALS = 8;
    const NEUTRAL = '#8fa3bf';

    const sum = a => a.reduce((x, y) => x + y, 0);
    const num = v => Number(v) || 0;

    function periodLabel(sport, i) {
        const reg = REGULATION[sport];
        if (i < reg) return (reg === 2 ? 'H' : 'Q') + (i + 1);
        return i === reg ? 'OT' : `OT${i - reg + 1}`;
    }

    // Period scores, or null when they can't be trusted to describe the game:
    // a final whose periods don't add up to its score draws no core.
    function periods(m) {
        const p = m && m.periods;
        if (!p || !REGULATION[m.sport]) return null;
        const n = Math.max((p.away || []).length, (p.home || []).length);
        const fill = a => Array.from({ length: n }, (_, i) => num((a || [])[i]));
        const away = fill(p.away), home = fill(p.home);
        if (m.status === 'final' && (n < REGULATION[m.sport]
            || sum(away) !== num(m.away.score) || sum(home) !== num(m.home.score))) return null;
        return { away, home };
    }

    // [{ label, away, home, total, side: 'away'|'home'|'tie'|'todo' }], first period first.
    function layers(m) {
        const reg = REGULATION[m && m.sport];
        if (!reg) return [];
        const p = m.status === 'upcoming' ? { away: [], home: [] } : periods(m);
        if (!p) return [];
        const out = p.away.map((a, i) => ({
            label: periodLabel(m.sport, i), away: a, home: p.home[i], total: a + p.home[i],
            side: a === p.home[i] ? 'tie' : a > p.home[i] ? 'away' : 'home',
        }));
        for (let i = out.length; i < reg; i++) out.push({ label: periodLabel(m.sport, i), away: 0, home: 0, total: 0, side: 'todo' });
        return out;
    }

    // The one thing worth saying about a game, or null. Every line is computed
    // and carries the rule that produced it. First match wins.
    // opts.slateHigh: key of the week's highest-scoring NFL final (slateHigh below).
    function headline(m, opts) {
        if (!m || !REGULATION[m.sport]) return null;
        const { away, home } = m;
        if (m.status === 'upcoming') {
            const games = String(away.record || '').split('-').reduce((n, x) => n + num(x), 0);
            return away.record && away.record === home.record && games >= 4
                ? { text: `Both teams ${away.record}`, rule: 'Same record, four or more games played.' } : null;
        }
        if (m.status !== 'final' || away.winner === home.winner) return null;
        const w = away.winner ? away : home, l = away.winner ? home : away;
        const name = w.short || w.name;
        const margin = num(w.score) - num(l.score);
        if (l.rank && (!w.rank || w.rank > l.rank)) {
            return { text: `${w.rank ? `No. ${w.rank}` : 'Unranked ' + name} beat No. ${l.rank}`, rule: 'The lower-ranked team won.' };
        }
        if (num(l.score) === 0) return { text: 'Shutout', rule: 'The losing team scored 0.' };

        const p = periods(m);
        const reg = REGULATION[m.sport];
        const wp = p && (away.winner ? p.away : p.home), lp = p && (away.winner ? p.home : p.away);
        const down = p ? wp.slice(0, reg - 1).map((_, i) => sum(lp.slice(0, i + 1)) - sum(wp.slice(0, i + 1))) : [];
        const worst = Math.max(0, ...down);
        if (worst >= COMEBACK[m.sport]) {
            const when = reg === 2 ? 'at the half' : ['after one', 'at the half', 'after three'][down.indexOf(worst)];
            return { text: `${name} trailed by ${worst} ${when}`, rule: `The winner was down ${COMEBACK[m.sport]} or more at a period break.` };
        }
        if (margin === 1) return { text: 'Won by 1', rule: 'The final margin was one point.' };
        if (opts && opts.slateHigh && opts.slateHigh === m.key) {
            return { text: `${num(w.score) + num(l.score)} points, most in the NFL this week`, rule: 'Highest combined score of the week\'s finals so far.' };
        }
        if (!p) return null;
        if (p.away.length > reg) return { text: 'Needed overtime', rule: 'Tied at the end of regulation.' };
        const big = reg === 4 ? wp.findIndex((x, i) => x - lp[i] >= BIG_PERIOD) : -1;
        if (big >= 0) return { text: `Won the ${['1st', '2nd', '3rd', '4th'][big]} quarter ${wp[big]}-${lp[big]}`, rule: `Outscored the other team by ${BIG_PERIOD} or more in one quarter.` };
        if (reg === 4 && down[2] === 0) return { text: 'Tied after three', rule: 'Level going into the 4th quarter.' };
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
    // { away: { fill, ink }, home: { fill, ink } }, resolved so the two teams
    // can be told apart and both read against the card.
    function colors(m) {
        const pair = _matchupTeamColors(m.away.colors || null, m.home.colors || null, NEUTRAL);
        const side = c => { const fill = _parseCssColor(c) ? c : NEUTRAL; return { fill, ink: inkOn(fill) }; };
        return { away: side(pair.away), home: side(pair.home) };
    }

    return { layers, headline, slateHigh, colors };
})();
if (typeof window !== 'undefined') window.GameStrata = GameStrata;
