// NFL tiebreaking procedure (js/nflTiebreakers.js): one case per deciding step,
// multi-team restarts, drawn games, and the real 2026 standings.
// Run: node --test tests/nflTiebreakers.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/nflTiebreakers.js');
const real = require('./fixtures/nfl-2026-week16.json');

// A..D share a division; E..H, I..L and M..P are the conference's others;
// Q..X are the other conference.
const TEAMS = [...'ABCDEFGHIJKLMNOPQRSTUVWX'].map((abbr, i) => ({ abbr, conf: i < 16 ? 'AFC' : 'NFC', div: String(Math.floor(i / 4)) }));
const at = a => TEAMS.findIndex(t => t.abbr === a);

// 'A>B' A beat B at home; 'A=B' drew. Optional score: 'A>B 20-10'.
function season(list, { scores = false } = {}) {
    const R = T.createRecords(TEAMS);
    if (scores) R.scores = [];
    list.forEach(s => {
        const [, h, op, a, hs, as] = /^(\w)([>=])(\w)(?: (\d+)-(\d+))?$/.exec(s);
        T.addGame(R, at(h), at(a), op === '>' ? 1 : 0.5);
        if (scores) R.scores.push({ h: at(h), a: at(a), hs: +hs, as: +as });
    });
    return R;
}
function winner(R, clubs, kind) {
    const steps = [];
    const w = T.breakTie(R, [...clubs].map(at), kind, {
        choose: (c, step) => { steps.push(`choose:${step}:${c.map(i => TEAMS[i].abbr).join('')}`); return c[0]; },
        note: (up, down, step) => steps.push(step),
    });
    return [TEAMS[w].abbr, steps];
}
const decides = (name, clubs, kind, games, want, step, opts) => test(name, () => {
    const [w, steps] = winner(season(games, opts), clubs, kind);
    assert.equal(w, want);
    assert.equal(steps[steps.length - 1], step);
});

// ── Two clubs, one division, decided at each step ──
decides('division 1: head-to-head', 'AB', 'div', ['A>B', 'B>C', 'D>A'], 'A', 'h2h');
decides('division 2: division record', 'AB', 'div', ['A>B', 'B>A', 'A>C', 'E>A', 'C>B', 'B>E'], 'A', 'division');
decides('division 3: common games', 'AB', 'div', ['A>B', 'B>A', 'A>Q', 'Q>B', 'R>A', 'B>S'], 'A', 'common');
decides('division 4: conference record', 'AB', 'div', ['A>B', 'B>A', 'A>E', 'Q>A', 'F>B', 'B>R'], 'A', 'conference');
decides('division 5: strength of victory', 'AB', 'div', ['A>B', 'B>A', 'A>E', 'B>F', 'E>Q', 'Q>F'], 'A', 'sov');
decides('division 6: strength of schedule', 'AB', 'div', ['A>B', 'B>A', 'E>A', 'F>B', 'E>Q', 'Q>F'], 'A', 'sos');
decides('division 7: points rankings in the conference', 'AB', 'div', ['A>B 20-10', 'B>A 20-10', 'A>E 30-3', 'B>F 10-9'], 'A', 'ptsConf', { scores: true });

test('division 9: net points in common games, after both points rankings tie', () => {
    // A scores more, B allows less, so the combined rankings are level.
    const [w, steps] = winner(season(['A>B 20-10', 'B>A 20-10', 'A>E 30-20', 'B>E 24-13', 'F>G 1-0'], { scores: true }), 'AB', 'div');
    assert.equal(w, 'B');
    assert.equal(steps.at(-1), 'netCommon');
});

test('points steps are never guessed while games are unplayed', () => {
    const [, steps] = winner(season(['A>B', 'B>A', 'A>E', 'B>F']), 'AB', 'div');
    assert.deepEqual(steps, ['choose:points:AB', 'points']);
});

// ── Wild card ──
decides('wild card 1: head-to-head, only if they met', 'AE', 'wc', ['E>A', 'A>B'], 'E', 'h2h');
decides('wild card 2: conference record comes before common games', 'AE', 'wc', ['A>B', 'Q>A', 'F>E', 'E>R'], 'A', 'conference');
decides('wild card 3: common games with four each', 'AE', 'wc',
    ['A>Q', 'A>R', 'A>S', 'T>A', 'E>Q', 'R>E', 'S>E', 'T>E'], 'A', 'common');
test('wild card 3 is skipped below four common games', () => {
    const [w, steps] = winner(season(['A>Q', 'A>R', 'S>A', 'E>Q', 'R>E', 'S>E', 'E>U', 'U>V', 'U>W', 'V>Q', 'V>R']), 'AE', 'wc');
    assert.equal(w, 'E');
    assert.equal(steps.at(-1), 'sov');
});

test('three-club wild card tie: a sweep decides, a partial one does not', () => {
    assert.deepEqual(winner(season(['A>E', 'A>I', 'E>I']), 'AEI', 'wc'), ['A', ['h2h']]);
    // A beat E but never met I: no sweep, so conference record decides.
    const [w, steps] = winner(season(['A>E', 'B>A', 'C>A', 'E>F', 'I>J']), 'AEI', 'wc');
    assert.equal(w, 'I');
    assert.equal(steps[0], 'conference');
});

test('three-club wild card tie restarts at head-to-head once a club drops out', () => {
    // Conference record: A 2-1, E 2-1, I 1-2. I drops, and E's win over A then decides.
    // Without the restart the next step would be common games.
    const R = season(['E>A', 'A>B', 'A>C', 'F>E', 'E>G', 'I>J', 'K>I', 'L>I']);
    const [w, steps] = winner(R, 'AEI', 'wc');
    assert.equal(w, 'E');
    assert.deepEqual(steps, ['conference', 'h2h']);
});

test('three-club division tie restarts as a two-club tie', () => {
    // Among the three: A 2-1, B 2-1, C 1-3 -> A and B restart; A won their game.
    const [w, steps] = winner(season(['A>B', 'B>C', 'B>C', 'A>C', 'C>A']), 'ABC', 'div');
    assert.equal(w, 'A');
    assert.deepEqual(steps, ['h2h', 'h2h']);
});

test('a drawn game counts half a win and half a loss', () => {
    const R = season(['A=B', 'A>C', 'B=D', 'B>Q']);
    assert.equal(R.pts[at('A')], 1.5);
    assert.equal(R.divPts[at('B')], 1);
    // The draw leaves head-to-head level; A is 1-0-1 in the division, B 0-0-2.
    assert.deepEqual(winner(R, 'AB', 'div'), ['A', ['division']]);
});

test('taking a game back out restores the records exactly', () => {
    const R = season(['A>B', 'C=A']);
    const before = JSON.stringify(R);
    for (const r of [0, 0.5, 1]) { T.addGame(R, at('A'), at('E'), r); T.addGame(R, at('A'), at('E'), r, -1); }
    assert.equal(JSON.stringify(R), before.replace(/-0/g, '0'));
});

// ── Seeding ──
test('division winners take seeds 1-4 even with a worse record than a wild card', () => {
    const R = season(['A>Q', 'A>R', 'A>S', 'B>Q', 'B>R', 'S>B', 'E>Q', 'R>E', 'S>E', 'I>Q', 'I>R', 'I>S', 'M>Q', 'M>R', 'M>S']);
    const order = T.seedConference(R, TEAMS.map((_, i) => i).slice(0, 16)).map(i => TEAMS[i].abbr);
    assert.equal(order.indexOf('E') < 4, true);
    assert.equal(order[4], 'B');
    assert.equal(T.placeOf(R, at('B'), TEAMS.map((_, i) => i).slice(0, 16)), 5);
});

test('2026 after 14 Week 16 games: all 32 seeds match ESPN', () => {
    const teams = real.teams.map(([abbr, conf, div]) => ({ abbr, conf, div }));
    const id = Object.fromEntries(teams.map((t, i) => [t.abbr, i]));
    const R = T.createRecords(teams);
    R.scores = [];
    real.games.filter(g => g[5] !== null).forEach(([, , a, h, as, hs]) => {
        T.addGame(R, id[h], id[a], hs > as ? 1 : hs < as ? 0 : 0.5);
        R.scores.push({ h: id[h], a: id[a], hs, as });
    });
    for (const conf of ['AFC', 'NFC']) {
        const members = teams.map((_, i) => i).filter(i => teams[i].conf === conf);
        const espn = real.teams.filter(t => t[1] === conf).sort((x, y) => x[3] - y[3]).map(t => t[0]);
        assert.deepEqual(T.seedConference(R, members).map(i => teams[i].abbr), espn);
        members.forEach(i => assert.equal(T.placeOf(R, i, members), espn.indexOf(teams[i].abbr) + 1));
    }
});
