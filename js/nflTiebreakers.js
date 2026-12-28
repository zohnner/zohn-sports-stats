// ============================================================
// NFL tiebreakers and playoff seeding. Pure: no DOM, no fetch.
//
// Source: "NFL Tiebreaking Procedures",
// https://www.nfl.com/standings/tie-breaking-procedures (read 2026-12-27).
//
//   Division tie: 1 head-to-head · 2 division · 3 common games · 4 conference ·
//   5 strength of victory · 6 strength of schedule · 7 points ranking in the
//   conference · 8 points ranking in the league · 9 net points in common games ·
//   10 net points · 11 net touchdowns · 12 coin toss.
//
//   Wild card tie: first keep only each division's highest-ranked club, then
//   1 head-to-head (a sweep, for three or more) · 2 conference · 3 common games,
//   minimum of four · 4 strength of victory · 5 strength of schedule · 6-7 points
//   rankings · 8 net points in conference games · 9 net points · 10 net
//   touchdowns · 11 coin toss.
//
//   "Only one club advances to the playoffs in any tie-breaking step. Remaining
//   tied clubs revert to the first step of the applicable" format. The same
//   restart applies whenever a step drops a club from a three-way tie.
//   "Tie games count as one-half win and one-half loss for both clubs."
//   "To determine home-field priority among division winners, apply Wild Card
//   tiebreakers."
//
// What a result list can't settle (points steps while games are unplayed, net
// touchdowns, the coin) goes to ctx.choose(candidates, step), so a caller that
// must be certain can try every answer.
// ============================================================

const NflTiebreakers = (() => {
    const EPS = 1e-9;
    const DIV_SEEDS = 4;
    const pct = (p, g) => (g ? p / g : 0);

    // teams: [{ abbr, conf, div }]. Win = 1 point, tie = 0.5.
    function createRecords(teams) {
        const n = teams.length;
        const ids = {};
        const id = k => (k in ids ? ids[k] : (ids[k] = Object.keys(ids).length));
        return {
            n,
            conf: Int32Array.from(teams, t => id(`c:${t.conf}`)),
            div: Int32Array.from(teams, t => id(`d:${t.conf}|${t.div}`)),
            pts: new Float64Array(n), g: new Float64Array(n),
            divPts: new Float64Array(n), divG: new Float64Array(n),
            confPts: new Float64Array(n), confG: new Float64Array(n),
            h2hPts: new Float64Array(n * n), h2hG: new Float64Array(n * n),
            beat: new Float64Array(n * n),
            free: [],       // unplayed games left open: only strength of victory/schedule may read them
            scores: null,   // [{ h, a, hs, as }] once every counted game has a real score
        };
    }

    // homePts: 1 home win, 0 away win, 0.5 tie. sign -1 takes the game back out.
    function addGame(R, h, a, homePts, sign = 1) {
        const n = R.n, hp = homePts * sign, ap = (1 - homePts) * sign;
        R.pts[h] += hp; R.pts[a] += ap; R.g[h] += sign; R.g[a] += sign;
        R.h2hPts[h * n + a] += hp; R.h2hPts[a * n + h] += ap;
        R.h2hG[h * n + a] += sign; R.h2hG[a * n + h] += sign;
        if (homePts === 1) R.beat[h * n + a] += sign;
        else if (homePts === 0) R.beat[a * n + h] += sign;
        if (R.conf[h] === R.conf[a]) {
            R.confPts[h] += hp; R.confPts[a] += ap; R.confG[h] += sign; R.confG[a] += sign;
            if (R.div[h] === R.div[a]) {
                R.divPts[h] += hp; R.divPts[a] += ap; R.divG[h] += sign; R.divG[a] += sign;
            }
        }
    }

    function best(group, vals, low) {
        let b = low ? Infinity : -Infinity;
        for (const v of vals) if (low ? v < b : v > b) b = v;
        return group.filter((_, k) => Math.abs(vals[k] - b) < EPS);
    }

    function h2hAmong(R, group) {
        return best(group, group.map(i => {
            let p = 0, g = 0;
            for (const j of group) if (j !== i) { p += R.h2hPts[i * R.n + j]; g += R.h2hG[i * R.n + j]; }
            return g ? p / g : 0.5;
        }));
    }

    // Three or more wild card clubs: only a club that beat, or lost to, each of
    // the others is separated.
    function h2hSweep(R, group) {
        const n = R.n;
        const swept = (i, won) => group.every(j => {
            if (j === i) return true;
            const g = R.h2hG[i * n + j];
            return g > 0 && (won ? R.beat[i * n + j] : R.beat[j * n + i]) === g;
        });
        const top = group.find(i => swept(i, true));
        if (top !== undefined) return [top];
        const bottom = group.find(i => swept(i, false));
        return bottom === undefined ? group : group.filter(i => i !== bottom);
    }

    function commonOpponents(R, group) {
        const out = [];
        for (let j = 0; j < R.n; j++) {
            if (!group.includes(j) && group.every(i => R.h2hG[i * R.n + j] > 0)) out.push(j);
        }
        return out;
    }

    function commonGames(R, group, min) {
        const opp = commonOpponents(R, group);
        const rec = group.map(i => opp.reduce((s, j) =>
            [s[0] + R.h2hPts[i * R.n + j], s[1] + R.h2hG[i * R.n + j]], [0, 0]));
        if (rec.some(r => r[1] < min || !r[1])) return group;
        return best(group, rec.map(r => r[0] / r[1]));
    }

    // Combined record of the clubs in `weight` (row i of beat = victory, of h2hG
    // = schedule). R.free games make it a range, so the answer is every club
    // that could come out on top: { leaders, sure }.
    function strength(R, group, weight) {
        const n = R.n;
        const row = group.map(i => {
            let num = 0, den = 0;
            for (let j = 0; j < n; j++) {
                const w = weight[i * n + j];
                if (w) { num += w * R.pts[j]; den += w * R.g[j]; }
            }
            const coef = R.free.map(f => {
                const wh = weight[i * n + f.h], wa = weight[i * n + f.a];
                den += wh + wa; num += wa;
                return wh - wa;
            });
            return { num, den, coef };
        });
        const minGap = (x, y) => {                 // least x can lead y by
            const dx = x.den || 1, dy = y.den || 1;
            let v = x.num / dx - y.num / dy;
            for (let k = 0; k < R.free.length; k++) v += Math.min(0, x.coef[k] / dx - y.coef[k] / dy);
            return v;
        };
        const leaders = group.filter((_, i) => !group.some((__, j) => j !== i && minGap(row[j], row[i]) > EPS));
        const at = leaders.map(t => row[group.indexOf(t)]);
        const sure = leaders.length === 1 || at.every(x => at.every(y => minGap(x, y) > -EPS));
        return { leaders, sure };
    }

    // "If two teams are tied for a position, both teams are awarded the ranking
    // as if they held it solely."
    function pointsRank(R, group, pool) {
        const pf = new Float64Array(R.n), pa = new Float64Array(R.n);
        for (const s of R.scores) { pf[s.h] += s.hs; pa[s.h] += s.as; pf[s.a] += s.as; pa[s.a] += s.hs; }
        const rank = i => 2 + pool.filter(j => pf[j] > pf[i]).length + pool.filter(j => pa[j] < pa[i]).length;
        return best(group, group.map(rank), true);
    }

    function netPoints(R, group, counts) {
        return best(group, group.map(i => R.scores.reduce((sum, s) =>
            s.h === i && counts(i, s.a) ? sum + s.hs - s.as
                : s.a === i && counts(i, s.h) ? sum + s.as - s.hs : sum, 0)));
    }

    const STEPS = {
        div: ['h2h', 'division', 'common', 'conference', 'sov', 'sos', 'ptsConf', 'ptsAll', 'netCommon', 'net', 'netTd'],
        wc: ['h2h', 'conference', 'common', 'sov', 'sos', 'ptsConf', 'ptsAll', 'netConf', 'net', 'netTd'],
    };
    const STEP_LABEL = {
        h2h: 'head-to-head', division: 'division record', common: 'common games', conference: 'conference record',
        sov: 'strength of victory', sos: 'strength of schedule', ptsConf: 'points rankings in the conference',
        ptsAll: 'points rankings in the league', netCommon: 'net points in common games', netConf: 'net points in conference games',
        net: 'net points', netTd: 'net touchdowns or a coin toss', points: 'points tiebreakers',
    };

    function runStep(R, group, kind, step) {
        const league = () => Array.from({ length: R.n }, (_, i) => i);
        switch (step) {
            case 'h2h': return kind === 'wc' && group.length > 2 ? h2hSweep(R, group)
                : kind === 'wc' && !R.h2hG[group[0] * R.n + group[1]] ? group : h2hAmong(R, group);
            case 'division': return best(group, group.map(i => pct(R.divPts[i], R.divG[i])));
            case 'conference': return best(group, group.map(i => pct(R.confPts[i], R.confG[i])));
            case 'common': return commonGames(R, group, kind === 'wc' ? 4 : 1);
            case 'ptsConf': return pointsRank(R, group, league().filter(j => R.conf[j] === R.conf[group[0]]));
            case 'ptsAll': return pointsRank(R, group, league());
            case 'netCommon': { const opp = commonOpponents(R, group); return netPoints(R, group, (_, j) => opp.includes(j)); }
            case 'netConf': return netPoints(R, group, (i, j) => R.conf[i] === R.conf[j]);
            case 'net': return netPoints(R, group, () => true);
            default: return group;
        }
    }

    const PICK_FIRST = { choose: c => c[0] };

    // The one club that wins a tied group. ctx.note(winner, losers, step) hears
    // which step separated them.
    function breakTie(R, group, kind, ctx = PICK_FIRST) {
        if (group.length === 1) return group[0];
        for (const step of STEPS[kind]) {
            let sub;
            if (step === 'sov' || step === 'sos') {
                const s = strength(R, group, step === 'sov' ? R.beat : R.h2hG);
                if (!s.sure) return settle(ctx, s.leaders, group, step);
                sub = s.leaders;
            } else if (step.startsWith('pts') && !R.scores) {
                return settle(ctx, group, group, 'points');
            } else sub = runStep(R, group, kind, step);
            if (sub.length < group.length) {
                if (ctx.note) ctx.note(sub, group.filter(i => !sub.includes(i)), step);
                return breakTie(R, sub, kind, ctx);
            }
        }
        return settle(ctx, group, group, 'netTd');
    }

    function settle(ctx, candidates, group, step) {
        const w = candidates.length === 1 ? candidates[0] : ctx.choose(candidates, step);
        if (ctx.note) ctx.note([w], group.filter(i => i !== w), step);
        return w;
    }

    function drain(R, group, kind, ctx) {
        const rest = group.slice(), out = [];
        while (rest.length) {
            const w = breakTie(R, rest, kind, ctx);
            out.push(w);
            rest.splice(rest.indexOf(w), 1);
        }
        return out;
    }

    function orderByPct(R, members, kind, ctx) {
        const P = i => pct(R.pts[i], R.g[i]);
        const sorted = members.slice().sort((a, b) => P(b) - P(a));
        const out = [];
        for (let i = 0; i < sorted.length;) {
            let j = i + 1;
            while (j < sorted.length && P(sorted[i]) - P(sorted[j]) < EPS) j++;
            out.push(...drain(R, sorted.slice(i, j), kind, ctx));
            i = j;
        }
        return out;
    }

    // Wild card order of clubs level on record, given each division's own order:
    // only a division's highest remaining club is compared at a time.
    function drainWildCards(R, orders, ctx) {
        const q = orders.map(o => o.slice()).filter(o => o.length);
        const out = [];
        while (q.length) {
            const w = breakTie(R, q.map(o => o[0]), 'wc', ctx);
            out.push(w);
            const k = q.findIndex(o => o[0] === w);
            q[k].shift();
            if (!q[k].length) q.splice(k, 1);
        }
        return out;
    }

    // Every club in a conference, best seed first: division winners 1-4, then
    // the wild card order.
    function seedConference(R, members, ctx = PICK_FIRST) {
        const byDiv = {};
        members.forEach(i => { (byDiv[R.div[i]] || (byDiv[R.div[i]] = [])).push(i); });
        const orders = Object.values(byDiv).map(m => orderByPct(R, m, 'div', ctx));
        const seeds = orderByPct(R, orders.map(o => o[0]), 'wc', ctx);
        const rest = orders.map(o => o.slice(1));
        const P = i => pct(R.pts[i], R.g[i]);
        while (rest.some(o => o.length)) {
            const top = Math.max(...rest.filter(o => o.length).map(o => P(o[0])));
            const level = rest.map(o => o.filter(i => top - P(i) < EPS));
            const out = drainWildCards(R, level, ctx);
            seeds.push(...out);
            rest.forEach((o, d) => { rest[d] = o.filter(i => !out.includes(i)); });
        }
        return seeds;
    }

    // One club's seed without ordering the whole conference: only ties at that
    // club's own record can move it, so nothing else is broken.
    function placeOf(R, t, members, ctx = PICK_FIRST) {
        const P = pct(R.pts[t], R.g[t]);
        const above = {}, level = {};
        for (const i of members) {
            const d = R.div[i], v = pct(R.pts[i], R.g[i]) - P;
            if (!(d in above)) { above[d] = 0; level[d] = []; }
            if (v > EPS) above[d]++;
            else if (v > -EPS) level[d].push(i);
        }
        const mine = R.div[t], divs = Object.keys(above);
        const order = {};
        const orderOf = d => order[d] || (order[d] = drain(R, level[d], 'div', ctx));
        if (!above[mine] && orderOf(mine)[0] === t) {
            const ahead = divs.filter(d => above[d]).length;
            const rivals = divs.filter(d => !above[d] && level[d].length).map(d => orderOf(d)[0]);
            return 1 + ahead + (rivals.length > 1 ? drain(R, rivals, 'wc', ctx).indexOf(t) : 0);
        }
        let ahead = 0;
        const orders = divs.map(d => {
            ahead += Math.max(0, above[d] - 1);
            if (!level[d].length) return [];
            return above[d] ? orderOf(d) : orderOf(d).slice(1);
        });
        return DIV_SEEDS + 1 + ahead + drainWildCards(R, orders, ctx).indexOf(t);
    }

    return { createRecords, addGame, breakTie, seedConference, placeOf, STEPS, STEP_LABEL, DIV_SEEDS, EPS };
})();

if (typeof window !== 'undefined') window.NflTiebreakers = NflTiebreakers;
if (typeof module !== 'undefined') module.exports = NflTiebreakers;
