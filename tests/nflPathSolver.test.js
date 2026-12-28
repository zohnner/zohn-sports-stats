// NFL Playoff Path solver (js/nflPathSolver.js). The main check plays out random
// finishes of the real 2026 season, drawn games included, with the plain seeding
// code, and fails if any claim the solver made turns out false.
// Run: node --test tests/nflPathSolver.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/nflTiebreakers.js');
const S = require('../js/nflPathSolver.js');
const real = require('./fixtures/nfl-2026-week16.json');

const teams = real.teams.map(([abbr, conf, div]) => ({ abbr, conf, div }));
const espnMark = Object.fromEntries(real.teams.map(t => [t[0], t[4]]));
const parse = rows => rows.map(([id, week, away, home, as, hs]) => ({
    id, week, away, home, awayScore: as, homeScore: hs, res: hs === null ? null : hs > as ? 1 : hs < as ? 0 : 0.5,
}));
const games = parse(real.games);
const mulberry = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

const solved = {};
const solve = abbr => solved[abbr] || (solved[abbr] = S.solve({ teams, games, abbr }));
const lit = l => (l.res ? `${l.game.home}>${l.game.away}` : `${l.game.away}>${l.game.home}`);
const opp = (abbr, g) => (g.home === abbr ? g.away : g.home);

test('every clinched and eliminated mark ESPN shows is proven, and nothing else is claimed', async () => {
    for (const { abbr } of teams) {
        const r = await solve(abbr);
        const mark = espnMark[abbr];
        assert.equal(r.status === 'out', mark === 'e', `${abbr} out`);
        assert.equal(r.status === 'in', /^[xyz*]$/.test(mark || ''), `${abbr} in`);
        if (mark) assert.equal(r.proof, 'search', `${abbr} proven without ESPN's mark`);
        if (mark) assert.equal(r.tiesChecked, true, `${abbr} proof covers drawn games`);
        assert.equal(r.goals.div.state === 'won', mark === 'z' || mark === '*', `${abbr} division`);
    }
});

test('no random finish of the season contradicts a claim', async () => {
    const id = Object.fromEntries(teams.map((t, i) => [t.abbr, i]));
    const base = T.createRecords(teams);
    games.filter(g => g.res !== null).forEach(g => T.addGame(base, id[g.home], id[g.away], g.res));
    const left = games.filter(g => g.res === null);
    const results = {};
    for (const { abbr } of teams) results[abbr] = await solve(abbr);
    const rng = mulberry(20261227);
    const won = (out, abbr, g) => out[g.id] === (g.home === abbr ? 1 : 0);
    let checked = 0;
    for (let n = 0; n < 6000; n++) {
        const draws = n % 3 === 0;
        const out = {};
        left.forEach(g => { const x = rng(); out[g.id] = draws && x < 0.12 ? 0.5 : x < 0.56 ? 1 : 0; });
        left.forEach(g => T.addGame(base, id[g.home], id[g.away], out[g.id]));
        for (const conf of ['AFC', 'NFC']) {
            const order = T.seedConference(base, teams.map((_, i) => i).filter(i => teams[i].conf === conf),
                { choose: c => c[Math.floor(rng() * c.length)] });
            order.forEach((t, k) => {
                const abbr = teams[t].abbr, r = results[abbr], seed = k + 1;
                if (r.status === 'in') assert.ok(seed <= 7, `${abbr} clinched but finished ${seed}`);
                if (r.status === 'out') assert.ok(seed > 7, `${abbr} eliminated but finished ${seed}`);
                if (r.goals.div.state === 'gone') assert.ok(seed > 4, `${abbr} division gone but finished ${seed}`);
                if (r.goals.top.state === 'gone') assert.ok(seed > 1, `${abbr} No. 1 gone`);
                const plans = [[r.path, 7], [r.goals.div.path, 4], [r.goals.top.path, 1]];
                for (const [p, cut] of plans) {
                    if (!p || !p.wins || (draws && !(cut === 7 && r.tiesChecked))) continue;
                    if (!p.wins.some(w => w.every(g => won(out, abbr, g)))) continue;
                    const met = c => c.of.filter(l => out[l.game.id] === l.res).length >= c.need;
                    const helped = !p.help ? !p.onlyTiebreak : p.help.all ? p.help.all.every(met)
                        : p.help.routes.some(x => x.every(l => out[l.game.id] === l.res));
                    if (helped) { checked++; assert.ok(seed <= cut, `${abbr} met its checklist for ${cut} but finished ${seed}`); }
                }
                if (!draws && r.seedRange) assert.ok(seed >= r.seedRange[0] && seed <= r.seedRange[1], `${abbr} seed ${seed} outside ${r.seedRange}`);
            });
        }
        left.forEach(g => T.addGame(base, id[g.home], id[g.away], out[g.id], -1));
    }
    assert.ok(checked > 5000);
});

test('controls its destiny: the Chiefs need one win', async () => {
    const r = await solve('KC');
    assert.equal(r.status, 'controls');
    assert.deepEqual(r.path.wins.map(w => w.map(g => opp('KC', g))), [['LAC'], ['LV']]);
});

test('needs help: the Packers win out and need two Seahawks losses', async () => {
    const r = await solve('GB');
    assert.equal(r.status, 'help');
    assert.deepEqual(r.path.wins[0].map(g => opp('GB', g)), ['HOU', 'DET']);
    assert.deepEqual(r.path.help.all.map(c => c.of.map(lit)).flat().sort(), ['CAR>SEA', 'LAR>SEA']);
    assert.equal(r.goals.div.state, 'gone');
});

test('needs help: two of three Giants losses is one requirement, not three', async () => {
    const r = await solve('WSH');
    assert.equal(r.path.help.all.length, 1);
    assert.equal(r.path.help.all[0].need, 2);
    assert.deepEqual(r.path.help.all[0].of.map(lit).sort(), ['DAL>NYG', 'DET>NYG', 'PHI>NYG']);
});

test('long shot: the Rams need three other results after winning out', async () => {
    assert.equal((await solve('LAR')).status, 'longshot');
});

test('a team that cannot win its division is never offered it', async () => {
    const r = await solve('NE');
    assert.equal(r.goals.div.state, 'gone');
    assert.equal(r.goals.div.path, null);
    assert.ok(r.seedRange[0] >= 5);
});

test('clinched with the seed still open keeps a list of what is left', async () => {
    const r = await solve('BUF');
    assert.equal(r.status, 'in');
    assert.deepEqual(r.seedRange, [1, 2]);
    assert.equal(r.goals.top.state, 'open');
    assert.equal(r.goals.top.path.wins.length, 2);
});

test('eliminated: the week is found, and the week before still had a way in', async () => {
    const r = await S.eliminatedWhen({ teams, games, abbr: 'DAL' });
    assert.deepEqual(r, { week: 15, exact: true });
});

test('looking back: a rival losing helped, a rival winning hurt', async () => {
    const list = await S.lookBack({ teams, games, abbr: 'GB', week: 16 });
    assert.ok(list.length);
    list.forEach(x => { if (x.own) assert.equal(x.helped, (x.game.res === 1) === (x.game.home === 'GB')); });
});

test('a season with every game played has settled verdicts only', async () => {
    const rng = mulberry(7);
    const done = games.map(g => (g.res === null ? { ...g, res: rng() < 0.5 ? 1 : 0, homeScore: 21, awayScore: 20 } : g))
        .map(g => (g.res === 0 && g.homeScore > g.awayScore ? { ...g, homeScore: 20, awayScore: 21 } : g));
    const now = S.standNow(teams, done);
    for (const conf of ['AFC', 'NFC']) for (const [k, abbr] of now[conf].order.entries()) {
        const r = await S.solve({ teams, games: done, abbr });
        assert.equal(r.status, k < 7 ? 'in' : 'out', abbr);
        assert.deepEqual(r.seedRange, [k + 1, k + 1]);
    }
});

test('with too many games left it claims less instead of guessing', async () => {
    const early = games.map(g => (g.week > 13 ? { ...g, res: null } : g));
    const r = await S.solve({ teams, games: early, abbr: 'KC' });
    assert.equal(r.exact, false);
    assert.ok(['open', 'controls'].includes(r.status));
    assert.equal(r.path, null);
    // and the league's own mark is honored
    assert.equal((await S.solve({ teams, games: early, abbr: 'BUF', official: 'div' })).status, 'in');
});

test('conditions: exact on every input, for a mix of AND, OR and thresholds', () => {
    const G = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }));
    const f = x => { const [a, b, c, d, e] = [0, 1, 2, 3, 4].map(i => x >> i & 1); return +(a + b + c >= 2 && (d || !e)); };
    const c = S.conditions(f, G);
    const met = (x, l) => (x >> G.indexOf(l.game) & 1) === l.res;
    for (let x = 0; x < 32; x++) {
        assert.equal(+c.all.every(k => k.of.filter(l => met(x, l)).length >= k.need), f(x));
        assert.equal(+c.routes.some(r => r.every(l => met(x, l))), f(x));
    }
    assert.ok(c.all.some(k => k.need === 2 && k.of.length === 3));
});

// The league's clinching scenarios as published for Weeks 16 and 17 of 2026
// (ABC7 2026-12-24, USA Today via Yahoo Sports 2026-12-27), each applied as
// results and put to the prover. false rows drop part of a published scenario.
test('published clinching scenarios clinch, and part of one does not', async () => {
    const before16 = games.map(g => (g.week >= 16 ? { ...g, res: null } : g));
    const rows = [
        [16, 'BUF', 1, 'BUF>DEN DAL>JAX', true], [16, 'BUF', 1, 'BUF>DEN', false],
        [16, 'DEN', 4, 'DEN>BUF SF>KC', true], [16, 'DEN', 4, 'DEN>BUF', false],
        [16, 'DEN', 7, 'DEN>BUF', true], [16, 'DEN', 7, 'NYJ>NE', true], [16, 'DEN', 7, 'BAL>CLE', true], [16, 'DEN', 7, 'CAR>PIT', true],
        [16, 'CHI', 7, 'CHI>GB', true], [16, 'DET', 7, 'DET>NYG', true], [16, 'DET', 7, 'CHI>GB', true], [16, 'MIN', 7, 'MIN>WSH', true],
        [16, 'NYG', 4, 'NYG>DET MIN>WSH', true], [16, 'NYG', 4, 'NYG>DET', false],
        [16, 'SF', 1, 'SF>KC GB>CHI NYG>DET', true], [16, 'SF', 1, 'SF>KC GB>CHI', false],
        [17, 'BUF', 1, 'DAL>JAX', true], [17, 'BUF', 1, 'DAL=JAX', true],
        [17, 'KC', 7, 'KC>LAC', true], [17, 'KC', 7, 'DEN>NE', true], [17, 'KC', 7, 'TEN>PIT', true], [17, 'KC', 7, 'IND>CLE', true],
        [17, 'PIT', 7, 'PIT>TEN IND>CLE', true], [17, 'PIT', 7, 'PIT>TEN DEN>NE', true], [17, 'PIT', 7, 'PIT>TEN', false],
        [17, 'MIN', 7, 'MIN>NYJ', true], [17, 'MIN', 7, 'TB>LAR', true],
        [17, 'SEA', 7, 'SEA>CAR', true], [17, 'SEA', 7, 'HOU>GB', true],
        [17, 'CHI', 4, 'CHI>DET', true],
    ];
    for (const [week, abbr, cut, results, want] of rows) {
        const set = results.split(' ').map(r => /^(\w+)([>=])(\w+)$/.exec(r));
        let hit = 0;
        const then = (week === 16 ? before16 : games).map(g => {
            const m = g.res === null && g.week <= 17 && set.find(([, a, , b]) => (g.home === a && g.away === b) || (g.home === b && g.away === a));
            if (!m) return g;
            hit++;
            return { ...g, res: m[2] === '=' ? 0.5 : +(g.home === m[1]) };
        });
        assert.equal(hit, set.length, results);
        // Room to finish: MIN>WSH in Week 16 leaves 18 games and runs past the
        // page's budget, where the page would say less (null), never the opposite.
        const ample = { nodes: 2e7, leaves: 4e6 };
        assert.equal((await S.prove(S.setup(teams, then, abbr), cut, 'always', ample)).ok, want, `${abbr} No. ${cut} or better: ${results}`);
    }
});
