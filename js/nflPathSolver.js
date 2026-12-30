// ============================================================
// NFL Playoff Path solver. Pure: no DOM, no fetch. Loads after nflTiebreakers.js.
//
// How a team's path is found:
//  1. Contenders = conference teams whose range of possible final records
//     overlaps this team's. Everyone else is certain to finish ahead or behind.
//  2. Every win/loss combination of the games involving this team or a
//     contender is played out, and the team's seed worked out in each one.
//  3. The other unplayed games can matter only through strength of victory or
//     schedule. Those stay open: a tie they could swing counts as "could go
//     either way", never as a yes. Points tiebreakers are treated the same.
//  4. "Clinched" and "eliminated" are then checked again by a search that also
//     allows drawn games. If that search runs out of budget the claim is not made.
// ============================================================

const NflPathSolver = (() => {
    const TB = (typeof NflTiebreakers !== 'undefined') ? NflTiebreakers : require('./nflTiebreakers.js');
    const EPS = TB.EPS;
    const MAX_VARS = 17;          // 131,072 combinations
    const PROOF_NODES = 400000;
    const PROOF_LEAVES = 40000;
    const LONG_SHOT = 3;          // other teams' results needed on top of winning out

    const isFinal = g => g.res !== null && g.res !== undefined;

    // A breather for the page: await between slices of work.
    function makePacer(pause) {
        if (!pause) return null;
        let t = Date.now();
        return async () => { if (Date.now() - t > 12) { await pause(); t = Date.now(); } };
    }

    // Every seed the unsettled tiebreakers could give team t: [best, worst].
    function placeRange(R, t, members) {
        const script = [];
        let pos = 0, lo = 99, hi = 0, why = null;
        const ctx = {
            choose(c, step) {
                if (pos === script.length) script.push({ i: 0, n: c.length });
                why = step;
                return c[script[pos++].i];
            },
        };
        for (let runs = 0; ; runs++) {
            if (runs === 200) return { lo: 1, hi: members.length, why };
            pos = 0;
            const p = TB.placeOf(R, t, members, ctx);
            if (p < lo) lo = p;
            if (p > hi) hi = p;
            script.length = pos;
            while (script.length && ++script[script.length - 1].i === script[script.length - 1].n) script.pop();
            if (!script.length) return { lo, hi, why };
        }
    }

    // teams: [{ abbr, conf, div }]; games: [{ id, home, away, week, res, homeScore,
    // awayScore }] with res 1 home win, 0 away win, 0.5 tie, null not final.
    function setup(teams, games, abbr) {
        const idx = {};
        teams.forEach((t, i) => { idx[t.abbr] = i; });
        const t = idx[abbr];
        const all = games.map(g => ({ ...g, h: idx[g.home], a: idx[g.away] })).filter(g => g.h !== undefined && g.a !== undefined);
        const R = TB.createRecords(teams);
        const total = new Float64Array(teams.length);
        all.forEach(g => {
            total[g.h]++; total[g.a]++;
            if (isFinal(g)) TB.addGame(R, g.h, g.a, g.res);
        });
        const open = all.filter(g => !isFinal(g));
        const members = teams.map((_, i) => i).filter(i => teams[i].conf === teams[t].conf);
        const lo = i => R.pts[i] / (total[i] || 1), hi = i => (R.pts[i] + total[i] - R.g[i]) / (total[i] || 1);
        // A team that can't win its own division is in the wild card pool, where a
        // club certain to win a division never competes with it.
        const mates = i => members.filter(j => j !== i && R.div[j] === R.div[i]);
        const wcOnly = mates(t).some(j => lo(j) > hi(t) + EPS);
        const contenders = new Set(members.filter(i => i !== t && lo(i) <= hi(t) + EPS && hi(i) >= lo(t) - EPS
            && !(wcOnly && R.div[i] !== R.div[t] && mates(i).every(j => lo(i) > hi(j) + EPS))));
        const touches = g => g.h === t || g.a === t;
        const vars = open.filter(g => touches(g) || contenders.has(g.h) || contenders.has(g.a))
            .sort((x, y) => touches(y) - touches(x) || x.week - y.week);
        R.free = open.filter(g => !vars.includes(g)).map(g => ({ h: g.h, a: g.a }));
        if (!open.length) R.scores = all.map(g => ({ h: g.h, a: g.a, hs: g.homeScore, as: g.awayScore }));
        return { teams, idx, t, R, total, members, contenders, vars, own: vars.filter(touches).length };
    }

    // Range of seeds from records alone, before any tiebreaker.
    function bounds(s, lo, hi) {
        const { R, t, members } = s;
        const sure = {}, maybe = {};
        for (const i of members) {
            const d = R.div[i];
            if (!(d in sure)) { sure[d] = 0; maybe[d] = 0; }
            if (i === t) continue;
            if (hi[i] >= lo[t] - EPS) maybe[d]++;
            if (lo[i] > hi[t] + EPS) sure[d]++;
        }
        const mine = R.div[t];
        let bestDiv = 1, worstDiv = 1, bestWc = TB.DIV_SEEDS + 1, worstWc = TB.DIV_SEEDS + 1;
        for (const d in sure) {
            if (+d !== mine) { bestDiv += sure[d] ? 1 : 0; worstDiv += maybe[d] ? 1 : 0; }
            bestWc += Math.max(0, sure[d] - 1); worstWc += Math.max(0, maybe[d] - 1);
        }
        return [sure[mine] ? bestWc : bestDiv, maybe[mine] ? worstWc : worstDiv];
    }

    // Is the team's seed `mode` ('always' | 'never') at or better than `cut`, over
    // every win, loss and tie left? { ok: true|false, witness } or { ok: null }
    // when the budget runs out. ownWins fixes this team's own games as wins.
    async function prove(s, cut, mode, { ownWins = false, tick = null, nodes = PROOF_NODES, leaves = PROOF_LEAVES } = {}) {
        const { R, t, vars, total } = s;
        const n = R.n;
        const lo = new Float64Array(n), hi = new Float64Array(n);
        for (let i = 0; i < n; i++) {
            lo[i] = R.pts[i] / (total[i] || 1);
            hi[i] = (R.pts[i] + total[i] - R.g[i]) / (total[i] || 1);
        }
        const always = mode === 'always';
        const path = [];
        let witness = null;
        const verdict = (a, b) => (always ? (b <= cut ? 1 : a > cut ? 0 : -1) : (a > cut ? 1 : b <= cut ? 0 : -1));
        async function rec(k) {
            if (--nodes < 0) return null;
            if (tick && (nodes & 511) === 0) await tick();
            let v = verdict(...bounds(s, lo, hi));
            if (v < 0 && k === vars.length) {
                if (--leaves < 0) return null;
                const p = placeRange(R, t, s.members);
                v = always ? +(p.hi <= cut) : +(p.lo > cut);
            }
            if (v >= 0) { if (!v) witness = path.slice(0, k); return !!v; }
            const g = vars[k];
            const mine = g.h === t ? 1 : g.a === t ? 0 : null;
            const tries = mine === null ? (s.contenders.has(g.h) === always ? [1, 0, 0.5] : [0, 1, 0.5])
                : ownWins ? [mine] : always ? [1 - mine, 0.5, mine] : [mine, 0.5, 1 - mine];
            for (const r of tries) {
                const keep = [lo[g.h], hi[g.h], lo[g.a], hi[g.a]];
                TB.addGame(R, g.h, g.a, r);
                lo[g.h] += r / total[g.h]; hi[g.h] -= (1 - r) / total[g.h];
                lo[g.a] += (1 - r) / total[g.a]; hi[g.a] -= r / total[g.a];
                path[k] = r;
                const ok = await rec(k + 1);
                TB.addGame(R, g.h, g.a, r, -1);
                [lo[g.h], hi[g.h], lo[g.a], hi[g.a]] = keep;
                if (ok !== true) return ok;
            }
            return true;
        }
        const ok = await rec(0);
        return { ok, witness: ok === false ? witness : null };
    }

    // Seed range for every win/loss combination. Bit k of the mask set = home
    // team wins vars[k]. Gray code, so each step changes one game.
    async function enumerate(s, tick) {
        const { R, t, vars, members } = s;
        const size = 1 << vars.length;
        const lo = new Uint8Array(size), hi = new Uint8Array(size);
        const why = {};
        vars.forEach(g => TB.addGame(R, g.h, g.a, 0));
        for (let i = 0, mask = 0; ; i++) {
            const p = placeRange(R, t, members);
            lo[mask] = p.lo; hi[mask] = p.hi;
            if (p.lo !== p.hi) why[p.why] = true;
            if (i + 1 === size) break;
            const bit = 31 - Math.clz32((i + 1) & -(i + 1));
            const g = vars[bit], was = (mask >> bit) & 1;
            TB.addGame(R, g.h, g.a, was, -1);
            TB.addGame(R, g.h, g.a, 1 - was);
            mask ^= 1 << bit;
            if (tick && (i & 255) === 0) await tick();
        }
        vars.forEach((g, k) => TB.addGame(R, g.h, g.a, ((size >> 1) >> k) & 1, -1));
        return { lo, hi, why: Object.keys(why) };
    }

    const popcount = x => { let c = 0; for (; x; x &= x - 1) c++; return c; };

    // Minimal conditions over m yes/no games. truth[mask] = 1 when the goal is
    // met. Returns every prime cube of the function as { care, val } bitmasks.
    function primes(truth, m) {
        const p3 = [1];
        for (let i = 0; i < m; i++) p3.push(p3[i] * 3);
        const cube = new Uint8Array(p3[m]);
        const digits = new Uint8Array(m);
        const out = [];
        const decode = c => { let care = 0, val = 0; for (let i = 0; i < m; i++) { const d = digits[i]; if (d < 2) { care |= 1 << i; val |= d << i; } } return { care, val, c }; };
        const step = () => { for (let i = 0; i < m; i++) { if (digits[i] < 2) { digits[i]++; return; } digits[i] = 0; } };
        for (let c = 0; c < p3[m]; c++) {
            let free = -1, mask = 0;
            for (let i = 0; i < m; i++) { if (digits[i] === 2) { free = i; break; } mask |= digits[i] << i; }
            cube[c] = free < 0 ? truth[mask] : cube[c - p3[free]] & cube[c - 2 * p3[free]];
            step();
        }
        digits.fill(0);
        for (let c = 0; c < p3[m]; c++) {
            if (cube[c]) {
                let prime = true;
                for (let i = 0; i < m && prime; i++) if (digits[i] < 2 && cube[c + (2 - digits[i]) * p3[i]]) prime = false;
                if (prime) { const d = decode(c); out.push({ care: d.care, val: d.val }); }
            }
            step();
        }
        return out;
    }

    // What a goal needs from other teams' games, given f(helpMask) -> 0|1.
    //   all:    clauses that must every one be met; { need, of: [literal] }
    //           ("need `need` of these results")
    //   routes: ways in, smallest first, each a list of results enough by itself
    // A literal is { game, res }.
    function conditions(f, games) {
        const m0 = games.length;
        const size0 = 1 << m0;
        const used = [];
        for (let i = 0; i < m0; i++) {
            for (let x = 0; x < size0; x++) if (!(x >> i & 1) && f(x) !== f(x | 1 << i)) { used.push(i); break; }
        }
        const m = used.length, size = 1 << m;
        const truth = new Uint8Array(size), not = new Uint8Array(size);
        for (let x = 0; x < size; x++) {
            let full = 0;
            for (let i = 0; i < m; i++) if (x >> i & 1) full |= 1 << used[i];
            truth[x] = f(full); not[x] = 1 - truth[x];
        }
        const lits = (c, flip) => used.map((u, i) => (c.care >> i & 1 ? { game: games[u], res: (c.val >> i & 1) ^ flip } : null)).filter(Boolean);
        const bySize = (a, b) => popcount(a.care) - popcount(b.care);
        const routes = primes(truth, m).sort(bySize);
        // f fails exactly when one of these cubes holds, so each one, flipped, is a requirement.
        let must = primes(not, m).sort(bySize);
        const fails = (set, x) => set.some(c => (x & c.care) === c.val);
        if (must.length > 60) must = null;
        else {
            for (let k = must.length - 1; k >= 0; k--) {
                const rest = must.filter((_, j) => j !== k);
                let same = true;
                for (let x = 0; x < size && same; x++) if (not[x] && !fails(rest, x)) same = false;
                if (same) must = rest;
            }
        }
        return {
            routes: routes.map(c => lits(c, 0)),
            all: must && thresholds(must.map(c => ({ need: 1, of: lits(c, 1) }))),
        };
    }

    const litKey = l => `${l.game.id}:${l.res}`;

    // "A or B", "A or C" and "B or C" together mean two of the three.
    function thresholds(clauses) {
        const groups = [];
        clauses.forEach(c => {
            const keys = new Set(c.of.map(litKey));
            const hit = groups.filter(g => [...keys].some(k => g.keys.has(k)));
            const merged = { keys, list: [c] };
            hit.forEach(g => { g.keys.forEach(k => merged.keys.add(k)); merged.list.push(...g.list); groups.splice(groups.indexOf(g), 1); });
            groups.push(merged);
        });
        const choose = (n, k) => { let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return Math.round(r); };
        return groups.flatMap(({ keys, list }) => {
            const size = list[0].of.length, n = keys.size;
            if (list.length > 1 && list.every(c => c.of.length === size) && list.length === choose(n, size)) {
                const seen = {};
                list.forEach(c => c.of.forEach(l => { seen[litKey(l)] = l; }));
                return [{ need: n - size + 1, of: Object.values(seen) }];
            }
            return list;
        }).sort((a, b) => a.of.length - b.of.length || a.need - b.need);
    }

    // Smallest sets of the team's own wins that guarantee the goal whatever
    // everyone else does. [] = nothing does; [[]] = already guaranteed.
    function ownSets(ownCount, guaranteed) {
        const good = [];
        for (let w = 0; w < 1 << ownCount; w++) {
            let ok = true;
            for (let x = 0; x < 1 << ownCount && ok; x++) if ((x & w) === w && !guaranteed(x)) ok = false;
            if (ok) good.push(w);
        }
        return good.filter(w => !good.some(v => v !== w && (v & w) === v));
    }

    // One goal ("finish at `cut` or better") read off the enumerated seeds.
    function readGoal(s, table, cut) {
        const { vars, own, t } = s;
        const O = 1 << own, H = 1 << (vars.length - own);
        const homeWins = vars.slice(0, own).reduce((m, g, k) => m | (g.h === t ? 1 << k : 0), 0);
        const at = (wins, help) => ((~(wins ^ homeWins)) & (O - 1)) | (help << own);
        const inAt = (w, x) => table.hi[at(w, x)] <= cut, maybeAt = (w, x) => table.lo[at(w, x)] <= cut;
        const count = fn => { let c = 0; for (let x = 0; x < H; x++) if (fn(x)) c++; return c; };
        const rows = Array.from({ length: O }, (_, w) => ({ wins: w, sure: count(x => inAt(w, x)), possible: count(x => maybeAt(w, x)) }));
        const all = rows.every(r => r.sure === H), none = rows.every(r => !r.possible);
        return { cut, all, none, rows, H, sets: ownSets(own, w => rows[w].sure === H), inAt, helpGames: vars.slice(own) };
    }

    // The checklist for a goal. `wins` is a bitmask over the team's own games.
    function checklist(goal, ownGames, league) {
        const full = (1 << ownGames.length) - 1;
        const ids = w => ownGames.filter((_, k) => w >> k & 1);
        const help = w => (goal.rows[w].sure && goal.rows[w].sure < goal.H
            ? conditions(x => +goal.inAt(w, x), goal.helpGames) : null);
        const out = { cut: goal.cut, league, wins: null, help: null, fallback: null, onlyTiebreak: false };
        if (goal.all || goal.none) return out;
        if (goal.sets.length) {
            out.wins = goal.sets.map(ids);
        } else {
            // Not in their own hands. Use the fewest wins that do as well as winning out.
            out.onlyTiebreak = !goal.rows[full].sure;
            let w = full;
            for (let k = 0; k < ownGames.length; k++) {
                const less = w & ~(1 << k);
                if (goal.rows[less].sure === goal.rows[full].sure && goal.rows[less].possible === goal.rows[full].possible) w = less;
            }
            out.wins = [ids(w)];
            out.help = help(w);
        }
        // The best way in when the plan above isn't met: as many wins as possible, then as much help.
        const plans = out.wins.map(x => ownGames.reduce((m, g, k) => (x.includes(g) ? m | 1 << k : m), 0));
        const spare = goal.rows.filter(r => r.possible && !plans.some(w => (r.wins & w) === w));
        if (spare.length) {
            const r = spare.sort((a, b) => popcount(b.wins) - popcount(a.wins) || b.sure - a.sure)[0];
            const c = help(r.wins);
            out.fallback = { wins: ids(r.wins), routes: c ? c.routes : [] };
        }
        return out;
    }

    // How each of other teams' games moves the goal: score > 0 means a home win
    // helps. relevant = flipping it changes this team's result somewhere.
    function gameImpacts(s, table, cut, bySeed) {
        const val = m => (bySeed ? -(table.lo[m] + table.hi[m]) : (table.lo[m] <= cut) + (table.hi[m] <= cut));
        return s.vars.map((g, k) => {
            let sum = 0, moved = 0;
            for (let m = 0; m < table.lo.length; m++) {
                if (m >> k & 1) continue;
                const d = val(m | 1 << k) - val(m);
                if (d) { sum += d; moved++; }
            }
            return { game: g, own: k < s.own, score: sum / (table.lo.length / 2), moved };
        }).filter(x => x.moved);
    }

    // The whole answer for one team.
    // opts.official: 'in' | 'div' | 'top' | 'out' | null, the league's own mark.
    async function solve({ teams, games, abbr, cut = 7, official = null, pause = null }) {
        const tick = makePacer(pause);
        const s = setup(teams, games, abbr);
        const over = !games.some(g => !isFinal(g));
        const ownGames = s.vars.slice(0, s.own);
        const out = {
            abbr, cut, over, official, ownGames, contenders: [...s.contenders].map(i => teams[i].abbr), exact: s.vars.length <= MAX_VARS,
            combos: 2 ** s.vars.length, status: 'open', proof: null, tiesChecked: false,
            seedRange: null, path: null, goals: {}, impacts: [], swing: [], decidedBy: [],
        };
        const markIn = official && official !== 'out';

        if (!out.exact) {
            const never = markIn ? { ok: false } : await prove(s, cut, 'never', { tick });
            const always = official === 'out' || never.ok ? { ok: false } : await prove(s, cut, 'always', { tick });
            const control = always.ok ? { ok: true } : await prove(s, cut, 'always', { ownWins: true, tick });
            out.status = official === 'out' || never.ok ? 'out' : markIn || always.ok ? 'in' : control.ok ? 'controls' : 'open';
            out.proof = official === 'out' || markIn ? 'official' : 'search';
            return out;
        }

        const table = await enumerate(s, tick);
        out.decidedBy = table.why;
        out.seedRange = [Math.min(...bytes(table.lo)), Math.max(...bytes(table.hi))];
        const goal = readGoal(s, table, cut);
        const div = readGoal(s, table, TB.DIV_SEEDS), top = readGoal(s, table, 1);

        if (goal.all || markIn) {
            const p = goal.all && !over ? await prove(s, cut, 'always', { tick }) : { ok: goal.all };
            out.tiesChecked = p.ok === true;
            out.status = markIn || p.ok ? 'in' : 'controls';
            out.proof = p.ok ? 'search' : markIn ? 'official' : null;
            out.conflict = markIn && !goal.all;
        } else if (goal.none || official === 'out') {
            const p = goal.none && !over ? await prove(s, cut, 'never', { tick }) : { ok: goal.none };
            out.tiesChecked = p.ok === true;
            out.status = official === 'out' || p.ok ? 'out' : 'longshot';
            out.proof = p.ok ? 'search' : official === 'out' ? 'official' : null;
            out.conflict = official === 'out' && !goal.none;
        } else {
            out.path = checklist(goal, ownGames, cut);
            if (goal.sets.length) {
                out.status = 'controls';
                const p = await prove(s, cut, 'always', { ownWins: true, tick });
                out.tiesChecked = p.ok === true;
            } else {
                const least = out.path.help && out.path.help.routes[0] ? out.path.help.routes[0].length : 99;
                out.status = out.path.wins[0].length === ownGames.length && least >= LONG_SHOT ? 'longshot' : 'help';
            }
        }

        // Division and No. 1 seed: settled either way only with the tie search behind it.
        for (const [key, g, mark] of [['div', div, official === 'div' || official === 'top'], ['top', top, official === 'top']]) {
            let state = 'open';
            if (mark) state = 'won';
            else if (g.all) state = over || (await prove(s, g.cut, 'always', { tick })).ok ? 'won' : 'open';
            else if (g.none) state = over || (await prove(s, g.cut, 'never', { tick })).ok ? 'gone' : 'open';
            out.goals[key] = { state, path: state === 'open' && out.status !== 'out' ? checklist(g, ownGames, g.cut) : null };
        }
        if (out.status !== 'out') out.impacts = gameImpacts(s, table, cut, out.status === 'in');
        return out;
    }

    function* bytes(a) { const seen = new Uint8Array(256); for (const v of a) if (!seen[v]) { seen[v] = 1; yield v; } }

    // Finished games of `week`: did each one help? Replays the season with that
    // one result reversed and compares the team's chances over the same games.
    async function lookBack({ teams, games, abbr, cut = 7, week, pause = null, bySeed = false }) {
        const tick = makePacer(pause);
        const measure = async list => {
            const s = setup(teams, list, abbr);
            if (s.vars.length > MAX_VARS) return null;
            const T = await enumerate(s, tick);
            let sum = 0;
            for (let m = 0; m < T.lo.length; m++) sum += bySeed ? -(T.lo[m] + T.hi[m]) : (T.lo[m] <= cut) + (T.hi[m] <= cut);
            return sum / T.lo.length;
        };
        const now = await measure(games);
        if (now === null) return [];
        const conf = {};
        teams.forEach(t => { conf[t.abbr] = t.conf; });
        const out = [];
        for (const g of games) {
            if (g.week !== week || !isFinal(g) || g.res === 0.5) continue;
            if (conf[g.home] !== conf[abbr] && conf[g.away] !== conf[abbr]) continue;
            const flip = games.map(x => (x === g ? { ...x, res: 1 - x.res } : x));
            const v = await measure(flip);
            if (v !== null && Math.abs(v - now) > EPS) out.push({ game: g, own: g.home === abbr || g.away === abbr, helped: now > v, size: Math.abs(now - v) });
        }
        return out.sort((a, b) => b.own - a.own || b.size - a.size);
    }

    // First week after which the team was certainly out. exact = the week before
    // is shown to have had a way in; otherwise "by this week at the latest".
    async function eliminatedWhen({ teams, games, abbr, cut = 7, pause = null }) {
        const tick = makePacer(pause);
        const weeks = [...new Set(games.filter(isFinal).map(g => g.week))].sort((a, b) => b - a);
        let out = null;
        for (const w of weeks) {
            const then = games.map(g => (g.week > w ? { ...g, res: null } : g));
            const p = await prove(setup(teams, then, abbr), cut, 'never', { tick, nodes: 60000, leaves: 6000 });
            if (p.ok === true) out = { week: w, exact: false };
            else { if (out && p.ok === false) out.exact = true; break; }
        }
        return out;
    }

    // Both conferences as they stand, with the step that settled each tie.
    function standNow(teams, games) {
        const R = TB.createRecords(teams);
        const idx = {};
        teams.forEach((t, i) => { idx[t.abbr] = i; });
        R.scores = [];
        games.filter(isFinal).forEach(g => {
            const h = idx[g.home], a = idx[g.away];
            TB.addGame(R, h, a, g.res);
            R.scores.push({ h, a, hs: g.homeScore, as: g.awayScore });
        });
        const out = {};
        [...new Set(teams.map(t => t.conf))].forEach(c => {
            const notes = [];
            const order = TB.seedConference(R, teams.map((_, i) => i).filter(i => teams[i].conf === c), {
                choose: x => x[0],
                note: (up, down, step) => notes.push({ up: up.map(i => teams[i].abbr), down: down.map(i => teams[i].abbr), step }),
            });
            out[c] = { order: order.map(i => teams[i].abbr), notes };
        });
        return out;
    }

    // Won-lost-tied for every team, from the same results the solver uses.
    function records(teams, games) {
        const out = {};
        teams.forEach(t => { out[t.abbr] = { w: 0, l: 0, t: 0, left: 0 }; });
        games.forEach(g => {
            const h = out[g.home], a = out[g.away];
            if (!h || !a) return;
            if (!isFinal(g)) { h.left++; a.left++; }
            else if (g.res === 0.5) { h.t++; a.t++; }
            else { (g.res ? h : a).w++; (g.res ? a : h).l++; }
        });
        return out;
    }

    return { solve, lookBack, eliminatedWhen, standNow, records, conditions, thresholds, prove, setup, enumerate, placeRange, MAX_VARS, LONG_SHOT };
})();

if (typeof window !== 'undefined') window.NflPathSolver = NflPathSolver;
if (typeof module !== 'undefined') module.exports = NflPathSolver;
