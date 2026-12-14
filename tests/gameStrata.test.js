// ============================================================
// Home score card: core sample, headline and colors (D-251).
// Scores are real games from 2026-12-10 to 2026-12-13.
// Run: node --test tests/gameStrata.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const noop = () => {};
const ctx = { console, Math, JSON, Map, Set, Array, Date, String, Number, Logger: { info: noop, warn: noop, debug: noop, error: noop }, document: { addEventListener: noop } };
ctx.globalThis = ctx; ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['js/config.js', 'js/gameStrata.js', 'js/scorebug.js']) vm.runInContext(read(f), ctx, { filename: f });
const { GameStrata: G, Scorebug: S } = ctx;
const plain = x => JSON.parse(JSON.stringify(x));

const total = a => a.reduce((x, y) => x + y, 0);
let id = 0;
function game(sport, a, al, h, hl, extra = {}) {
    const as = total(al), hs = total(hl);
    const g = {
        id: ++id, isFinal: true, isLive: false, linescores: { away: al, home: hl },
        awayTeam: { abbr: a, name: `${a} Long`, short: a, score: as, winner: as > hs, color: '0085ca', ...extra.away },
        homeTeam: { abbr: h, name: `${h} Long`, short: h, score: hs, winner: hs > as, color: 'fb4f14', ...extra.home },
        ...extra.game,
    };
    return S[{ nfl: 'normalizeNFLGame', nba: 'normalizeNBAGame', ncaab: 'normalizeNCAABGame', ncaaf: 'normalizeNCAAFGame' }[sport]](g);
}
const text = (m, o) => G.headline(m, o)?.text ?? null;

test('layers: winner of each period, ties, and a scoreless quarter', () => {
    const l = plain(G.layers(game('nfl', 'MIN', [0, 0, 7, 3], 'NE', [0, 3, 0, 6])));
    assert.deepEqual(l.map(x => x.side), ['tie', 'home', 'away', 'home']);
    assert.deepEqual(l.map(x => x.total), [0, 3, 7, 9]);
    assert.deepEqual(l.map(x => x.label), ['Q1', 'Q2', 'Q3', 'Q4']);
});
test('layers: halves for NCAAB, overtime labels past regulation', () => {
    assert.deepEqual(plain(G.layers(game('ncaab', 'A', [30, 30, 5, 9], 'B', [30, 30, 5, 2])).map(x => x.label)), ['H1', 'H2', 'OT', 'OT2']);
});
test('layers: a live game keeps its unplayed quarters, an upcoming game has only those', () => {
    const live = game('nfl', 'BUF', [7, 6], 'GB', [3, 20], { game: { isFinal: false, isLive: true } });
    assert.deepEqual(plain(G.layers(live).map(x => x.side)), ['away', 'home', 'todo', 'todo']);
    const up = game('nfl', 'PIT', [], 'JAX', [], { game: { isFinal: false } });
    assert.deepEqual(plain(G.layers(up).map(x => x.side)), ['todo', 'todo', 'todo', 'todo']);
});
test('layers: none when periods do not add up to the final score, or for MLB', () => {
    const bad = game('nfl', 'A', [7, 7, 0, 0], 'B', [0, 0, 0, 3]);
    bad.away.score = 21;
    assert.equal(G.layers(bad).length, 0);
    assert.equal(G.layers({ ...bad, sport: 'mlb' }).length, 0);
});

test('headlines: one per rule, checked against real finals', () => {
    assert.equal(text(game('ncaab', 'LSU', [34, 42], 'HOU', [35, 28], { away: { rank: 14 }, home: { rank: 1 } })), 'No. 14 beat No. 1');
    assert.equal(text(game('ncaab', 'LSU', [34, 42], 'HOU', [35, 28], { home: { rank: 1 } })), 'Unranked LSU beat No. 1');
    assert.equal(text(game('nfl', 'IND', [3, 14, 7, 3], 'PHI', [0, 0, 0, 0])), 'Shutout');
    assert.equal(text(game('nfl', 'BUF', [7, 6, 14, 13], 'GB', [3, 20, 7, 7])), 'BUF trailed by 10 at the half');
    assert.equal(text(game('nba', 'LAC', [36, 26, 15, 20, 9], 'SA', [15, 29, 26, 27, 14])), 'SA trailed by 21 after one');
    assert.equal(text(game('nfl', 'TB', [0, 14, 7, 12], 'BAL', [9, 7, 0, 16])), 'Won by 1');
    assert.equal(text(game('nfl', 'HOU', [7, 6, 3, 3, 0], 'WSH', [3, 3, 7, 6, 3])), 'Needed overtime');
    assert.equal(text(game('nba', 'BOS', [23, 24, 44, 24], 'BKN', [29, 26, 22, 28])), 'Won the 3rd quarter 44-22');
    assert.equal(text(game('nfl', 'KC', [3, 3, 14, 0], 'CIN', [3, 10, 7, 10])), 'Tied after three');
});
test('headlines: an ordinary game gets none, nor does a live one', () => {
    assert.equal(text(game('ncaab', 'UCLA', [55, 36], 'WASH', [36, 42], { away: { rank: 12 } })), null);
    assert.equal(text(game('nfl', 'BUF', [7, 6], 'GB', [3, 20], { game: { isFinal: false, isLive: true } })), null);
});
test('headlines: two teams with the same record, once four games are played', () => {
    const up = (r1, r2) => text(game('nfl', 'PIT', [], 'JAX', [], { game: { isFinal: false }, away: { record: r1 }, home: { record: r2 } }));
    assert.equal(up('8-4', '8-4'), 'Both teams 8-4');
    assert.equal(up('1-1', '1-1'), null);
    assert.equal(up('8-4', '7-5'), null);
});
test('slateHigh: the one highest NFL final, only once eight are final', () => {
    const high = game('nfl', 'NO', [7, 14, 7, 7], 'CAR', [14, 14, 14, 10]);
    const rest = n => Array.from({ length: n }, () => game('nfl', 'A', [7, 0, 0, 3], 'B', [0, 7, 0, 0]));
    assert.equal(G.slateHigh([high, ...rest(6)]), null);
    assert.equal(G.slateHigh([high, ...rest(7)]), high.key);
    assert.equal(text(high, { slateHigh: high.key }), '87 points, most in the NFL this week');
});

test('colors: similar teams are told apart, and text on a fill clears 4.5:1', () => {
    for (const [a, aa, h, ha] of [['#E31837', '#ffb612', '#FB4F14', '#000000'], ['#0E63D6', '#d50a0a', '#0A5BD6', '#ffffff'], ['#000000', '#ffffff', '#008348', '#ffffff'], ['#c41130', '#c8102e', '#ce1141', '#000000']]) {
        const c = G.colors({ away: { colors: { primary: a, secondary: aa } }, home: { colors: { primary: h, secondary: ha } } });
        assert.ok(ctx._teamColorsDistinct(c.away.fill, c.home.fill), `${a} vs ${h} -> ${c.away.fill} vs ${c.home.fill}`);
        for (const s of [c.away, c.home]) assert.ok(ctx._contrastRatio(s.fill, s.ink) >= 4.5);
    }
    const none = G.colors({ away: { colors: null }, home: { colors: null } });
    assert.match(none.away.fill, /^#/);
});

test('card: strata is opt-in, and fills only the winner of a final', () => {
    const m = game('nfl', 'IND', [3, 14, 7, 3], 'PHI', [0, 0, 0, 0]);
    assert.doesNotMatch(S.renderScoreCard(m), /hgc-core|hgc-row--won|hgc-headline/);
    const html = S.renderScoreCard(m, { strata: true });
    assert.equal(html.match(/hgc-row--won/g).length, 1);
    assert.equal(html.match(/class="hgc-layer/g).length, 4);
    assert.match(html, /hgc-headline[\s\S]*Shutout/);
    assert.match(html, /aria-label="[^"]*Shutout"/);
    const live = S.renderScoreCard(game('nfl', 'BUF', [7, 6], 'GB', [3, 20], { game: { isFinal: false, isLive: true } }), { strata: true });
    assert.doesNotMatch(live, /hgc-row--won/);
});
test('card: API text is escaped in the new markup', () => {
    const html = S.renderScoreCard(game('nfl', 'A', [7, 0, 0, 14], 'B', [0, 14, 0, 0], { away: { short: '<img src=x>', record: '<b>' } }), { strata: true });
    assert.doesNotMatch(html, /<img src=x>|<b>/);
});
