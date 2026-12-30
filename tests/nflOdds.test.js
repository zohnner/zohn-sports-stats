// ============================================================
// NFL playoff odds (js/nflOdds.js): the pure sim core, its tiebreakers,
// and ESPN's clinch letters. Synthetic leagues, seeded RNG.
// Run: node --test tests/nflOdds.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'nflOdds.js'), 'utf8');
function load() {
    const noop = () => {};
    const ctx = { console, Math, JSON, Object, Array, Float64Array, Int32Array, Uint8Array, Date, Promise, setTimeout,
        Logger: { info: noop, warn: noop, debug: noop, error: noop } };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx, { filename: 'nflOdds.js' });
    return vm.runInContext('NflOdds', ctx);
}
const O = load();

// A small league: teams as 'CONF/DIV/ABBR', games as [winner, loser].
function league(spec, games) {
    const teams = spec.map(s => { const [conf, div, abbr] = s.split('/'); return { conf, div, abbr }; });
    const idx = Object.fromEntries(teams.map((t, i) => [t.abbr, i]));
    const R = O.makeRecords(teams);
    games.forEach(([w, l]) => O.addGame(R, idx[w], idx[l], 1));
    const divsOf = (conf) => {
        const by = {};
        teams.forEach((t, i) => { if (t.conf === conf) (by[t.div] || (by[t.div] = [])).push(i); });
        return Object.values(by);
    };
    const abbrs = (seeds) => Array.from(seeds, i => teams[i].abbr);
    return { teams, R, divsOf, abbrs };
}
// Coin flips land on the first club; the cases below only reach one among
// clubs the assertion doesn't depend on.
const coin = () => 0;

test('gameProb: equal teams split, home field tilts it, and it never reaches certainty', () => {
    assert.ok(Math.abs(O.gameProb(0, 0, 0) - 0.5) < 1e-6);
    assert.ok(O.gameProb(0, 0, 2.5) > 0.55 && O.gameProb(0, 0, 2.5) < 0.6);
    assert.ok(Math.abs(O.gameProb(5, 0, 0) + O.gameProb(0, 5, 0) - 1) < 1e-6);
    assert.equal(O.gameProb(60, -60, 0), 0.95);
    assert.equal(O.gameProb(-60, 60, 0), 0.05);
});

test('division tie: head-to-head decides it', () => {
    const L = league(['AFC/X/A', 'AFC/X/B', 'AFC/X/C', 'AFC/Y/D', 'AFC/Y/E', 'AFC/Y/F'], [
        ['A', 'B'], ['A', 'C'], ['F', 'A'],      // A 2-1
        ['B', 'D'], ['B', 'E'],                  // B 2-1, lost to A
    ]);
    assert.deepEqual(L.abbrs(O.seedConference(L.R, L.divsOf('AFC'), 3, coin)), ['F', 'A', 'B']);
});

test('division tie: a head-to-head split goes to division record', () => {
    // A and B both 2-2 and split their two games. A is 2-1 in the division
    // (W B, L B, W C), B is 1-2 (L A, W A, L C). Y: E 1-0 wins it.
    const L = league(['AFC/X/A', 'AFC/X/B', 'AFC/X/C', 'AFC/Y/D', 'AFC/Y/E', 'AFC/Y/F'], [
        ['A', 'B'], ['B', 'A'], ['A', 'C'], ['D', 'A'],
        ['C', 'B'], ['B', 'D'], ['E', 'C'],
    ]);
    assert.deepEqual(L.abbrs(O.seedConference(L.R, L.divsOf('AFC'), 2, coin)), ['E', 'A']);
});

test("wild card: only each division's top remaining club is compared, so a third-place club can't jump its own division", () => {
    // X: A 3-0; B and C 2-1, B beat C so B ranks second. C has the best
    // conference record of the three 2-1 clubs. Y: D 3-1, E 2-1 with an
    // 0-1 conference record. Correct: B vs E, conference record, B.
    // Pooling B, C and E together would hand the spot to C.
    const L = league(['AFC/X/A', 'AFC/X/B', 'AFC/X/C', 'AFC/Y/D', 'AFC/Y/E', 'AFC/Y/F', 'NFC/W/Z'], [
        ['A', 'B'], ['A', 'F'], ['A', 'D'],
        ['B', 'C'], ['B', 'Z'],
        ['C', 'E'], ['C', 'F'],
        ['E', 'Z'], ['E', 'Z'],
        ['D', 'F'], ['D', 'Z'], ['D', 'Z'],
    ]);
    assert.deepEqual(L.abbrs(O.seedConference(L.R, L.divsOf('AFC'), 3, coin)), ['A', 'D', 'B']);
});

test('wild card, three clubs: a club that beat both others advances', () => {
    // Division winners A, C, E are 3-0. B, D and F, one per division, are
    // all 2-2; D beat both B and F, so D takes the one wild card.
    const L = league(['AFC/X/A', 'AFC/X/B', 'AFC/Y/C', 'AFC/Y/D', 'AFC/Z/E', 'AFC/Z/F', 'NFC/W/Q'], [
        ['A', 'Q'], ['A', 'Q'], ['A', 'Q'], ['C', 'Q'], ['C', 'Q'], ['C', 'Q'], ['E', 'Q'], ['E', 'Q'], ['E', 'Q'],
        ['D', 'B'], ['D', 'F'], ['Q', 'D'], ['Q', 'D'],
        ['B', 'F'], ['B', 'Q'], ['Q', 'B'] ,
        ['F', 'Q'], ['F', 'Q'],
    ]);
    const seeds = L.abbrs(O.seedConference(L.R, L.divsOf('AFC'), 4, () => 0));
    assert.equal(seeds[3], 'D');
});

// 2 conferences × 4 divisions × 4 teams, each division a double round robin.
function fullLeague() {
    const teams = [];
    ['AFC', 'NFC'].forEach(conf => ['E', 'N', 'S', 'W'].forEach(div => {
        for (let k = 0; k < 4; k++) teams.push({ conf, div, abbr: `${conf[0]}${div}${k}` });
    }));
    const remaining = [];
    for (let d = 0; d < 8; d++) {
        const m = teams.slice(d * 4, d * 4 + 4).map(t => t.abbr);
        let week = 1;
        for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
            remaining.push({ home: m[i], away: m[j], week: week });
            remaining.push({ home: m[j], away: m[i], week: week + 6 });
            week++;
        }
    }
    return { teams, remaining };
}

test('simulate: every conference fills exactly seven spots, four division titles and one No. 1 seed', () => {
    const { teams, remaining } = fullLeague();
    const res = O.simulate({ teams, remaining, sims: 2000, rng: O.mulberry32(7) });
    for (const c of ['A', 'N']) {
        const own = teams.filter(t => t.abbr[0] === c).map(t => res.byTeam[t.abbr]);
        const sum = (k) => own.reduce((s, o) => s + o[k], 0);
        assert.ok(Math.abs(sum('playoff') - 700) < 1e-6);
        assert.ok(Math.abs(sum('div') - 400) < 1e-6);
        assert.ok(Math.abs(sum('top') - 100) < 1e-6);
    }
});

test('simulate: the same seed gives the same answer, and a stronger team gets better odds', () => {
    const { teams, remaining } = fullLeague();
    const ratings = { AE0: 10, AE3: -10 };
    const a = O.simulate({ teams, remaining, ratings, sims: 1500, rng: O.mulberry32(3) });
    const b = O.simulate({ teams, remaining, ratings, sims: 1500, rng: O.mulberry32(3) });
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
    assert.ok(a.byTeam.AE0.div > 60);
    assert.ok(a.byTeam.AE3.div < 10);
});

test('simulate: with nothing left to play, odds are settled', () => {
    const { teams, remaining } = fullLeague();
    const finals = remaining.map(g => {
        // lower index in its division always wins
        const hi = Number(g.home.slice(-1)) < Number(g.away.slice(-1));
        return { home: g.home, away: g.away, homeScore: hi ? 20 : 10, awayScore: hi ? 10 : 20 };
    });
    const res = O.simulate({ teams, finals, remaining: [], sims: 50, rng: O.mulberry32(1) });
    assert.equal(res.byTeam.AE0.div, 100);
    assert.equal(res.byTeam.AE3.playoff, 0);
});

test('createSim: run in chunks matches one straight run', () => {
    const { teams, remaining } = fullLeague();
    const one = O.simulate({ teams, remaining, sims: 1000, rng: O.mulberry32(11) });
    const sim = O.createSim({ teams, remaining, rng: O.mulberry32(11) });
    for (let k = 0; k < 4; k++) sim.run(250);
    assert.equal(sim.played, 1000);
    assert.deepEqual(JSON.parse(JSON.stringify(sim.result())), JSON.parse(JSON.stringify(one)));
});

test("stakes: the week's games, biggest swing first, each with its home and away outcomes", () => {
    const { teams, remaining } = fullLeague();
    const res = O.simulate({ teams, remaining, sims: 2000, rng: O.mulberry32(5), stakesWeek: 1 });
    assert.equal(res.stakes.length, remaining.filter(g => g.week === 1).length);
    for (let i = 1; i < res.stakes.length; i++) assert.ok(res.stakes[i - 1].leverage >= res.stakes[i].leverage);
    const g = res.stakes[0];
    const home = g.swings.find(w => w.abbr === g.home);
    assert.ok(home && home.ifHome > home.ifAway, 'the home team does better when it wins');
});

test('gamesLeft: open until all 32 teams have played the full schedule', () => {
    const rows = (gp) => Array.from({ length: 32 }, (_, i) => ({ wins: i < 2 ? gp - 1 : 17, losses: 1, ties: 0 }));
    assert.equal(O.gamesLeft(rows(16), 2026), true, 'Week 18 still to play (January)');
    assert.equal(O.gamesLeft(rows(17), 2026), false, 'every team at 17 games');
    assert.equal(O.gamesLeft(rows(16), 2020), false, '16-game seasons before 2021');
    assert.equal(O.gamesLeft(rows(16).slice(1), 2026), false, 'partial standings: no odds');
    assert.equal(O.gamesLeft(null, 2026), false);
});

test("clinchState reads ESPN's letters", () => {
    assert.equal(O.clinchState(''), null);
    assert.deepEqual(JSON.parse(JSON.stringify(O.clinchState('e'))), { playoff: 'out' });
    assert.deepEqual(JSON.parse(JSON.stringify(O.clinchState('z'))), { playoff: 'in', div: 'in' });
    assert.deepEqual(JSON.parse(JSON.stringify(O.clinchState('*'))), { playoff: 'in', div: 'in', top: 'in' });
    assert.deepEqual(JSON.parse(JSON.stringify(O.clinchState('x'))), { playoff: 'in' });
});
