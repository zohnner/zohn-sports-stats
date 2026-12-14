// ============================================================
// Home score card: lead line, headline and colors (D-253).
// Scores are real games from November and December 2026.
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
// points: null = no scoring record, so only the period scores speak.
const text = (m, o) => G.headline(m, { points: null, ...o })?.text ?? null;
const play = (q, c, a, h) => ({ period: { number: q }, clock: { displayValue: c }, awayScore: a, homeScore: h, scoringPlay: true });
// Bills 40, Packers 37 (2026-12-13), every score.
const BUF_GB = { scoringPlays: [
    play(1, '12:51', 0, 3), play(1, '10:17', 7, 3), play(2, '14:57', 7, 10), play(2, '7:12', 7, 17), 
    play(2, '2:49', 7, 23), play(2, '0:08', 13, 23), play(3, '10:23', 13, 30), play(3, '6:13', 20, 30), 
    play(3, '1:25', 27, 30), play(4, '9:59', 27, 37), play(4, '6:54', 34, 37), play(4, '0:21', 40, 37),
] };
const bufgb = extra => game('nfl', 'BUF', [7, 6, 14, 13], 'GB', [3, 20, 7, 7], extra);

test('points: football reads scoringPlays, basketball its flagged plays', () => {
    const nfl = plain(G.points('nfl', BUF_GB));
    assert.equal(nfl.n, 4);
    assert.deepEqual(nfl.p.at(-1), [3579, 40, 37]);
    const nba = plain(G.points('nba', { plays: [play(1, '11:40', 2, 0), { ...play(1, '11:30', 2, 0), scoringPlay: false }, play(4, '25.4', 2, 3)] }));
    assert.deepEqual(nba.p, [[20, 2, 0], [2855, 2, 3]]);
    assert.equal(G.points('nfl', {}), null);
    assert.equal(G.points('mlb', BUF_GB), null);
});
test('points: college overtime has no clock, so its scores are spread, not stacked', () => {
    // Kansas at Oklahoma State, 2OT: every overtime score is stamped 0:00.
    const p = plain(G.points('ncaaf', { scoringPlays: [play(4, '9:55', 34, 34), play(5, '0:00', 41, 34), play(5, '0:00', 41, 41), play(6, '0:00', 41, 49), play(6, '0:00', 47, 49)] }));
    assert.equal(p.n, 6);
    const t = p.p.map(x => x[0]);
    assert.deepEqual(t, [...new Set(t)].sort((a, b) => a - b));
});
test('elapsed: ESPN status text to game seconds', () => {
    const e = (s, x) => G.elapsed(s, x);
    assert.equal(e('nfl', '4:12 - 3rd'), 1800 + 648);
    assert.equal(e('nfl', 'Halftime'), 1800);
    assert.equal(e('ncaab', 'Halftime'), 1200);
    assert.equal(e('nba', 'End of 3rd'), 2160);
    assert.equal(e('nba', '3:00 - OT'), 2880 + 120);
    assert.equal(e('nba', '25.4 - 4th'), 2880 - 25.4);
    assert.equal(e('ncaaf', '0:00 - OT'), null);
    assert.equal(e('nfl', 'Delayed'), null);
});

const ys = d => [...d.matchAll(/L[\d.]+ ([\d.]+)/g)].map(m => +m[1]);
test('line: the away team leads above the middle, the home team below it', () => {
    const l = plain(G.line(bufgb(), G.points('nfl', BUF_GB)));
    assert.ok(Math.min(...ys(l.away)) < 50 && Math.max(...ys(l.away)) === 50);
    assert.ok(Math.max(...ys(l.home)) > 50 && Math.min(...ys(l.home)) === 50);
    assert.deepEqual([l.dot.side, l.dot.x, l.peak.lead, l.peak.side], ['away', 100, 17, 'home']);
    assert.deepEqual(l.ticks, [25, 50, 75]);
});
test('line: a one-point lead is visible, and a rout stays inside the strip', () => {
    const y = d => G.line({ sport: 'nfl', status: 'live', away: { score: d }, home: { score: 0 } }, { n: 4, p: [[60, d, 0]] }).dot.y;
    assert.ok(50 - y(1) >= 8 && y(45) >= 5 && y(21) < y(7));
});
test('line: a record that misses the final score falls back to period scores', () => {
    // New Orleans at Sacramento: the feed stopped at 120 of 122.
    const m = game('nba', 'NO', [27, 41, 24, 30], 'SAC', [27, 27, 24, 32]);
    const l = plain(G.line(m, { n: 4, p: [[2869, 120, 110]] }));
    assert.equal(l.coarse, true);
    assert.equal(l.peak, null, 'a period break cannot know the biggest lead');
    const bad = game('nfl', 'A', [7, 7, 0, 0], 'B', [0, 0, 0, 3]);
    bad.away.score = 21;
    assert.equal(G.line(bad, null), null, 'nothing trustworthy, nothing drawn');
});
test('line: nothing while loading, before kickoff, or for baseball', () => {
    const m = bufgb();
    assert.equal(G.line(m, undefined), null);
    assert.equal(G.line({ ...m, status: 'upcoming' }, null), null);
    assert.equal(G.line({ ...m, sport: 'mlb' }, null), null);
});
test('extend: a live line follows the scoreboard without another request', () => {
    const live = (a, h, text) => ({ sport: 'nfl', status: 'live', clockText: text, away: { score: a }, home: { score: h } });
    const pts = { n: 4, p: [[300, 0, 3]] };
    assert.deepEqual(plain(G.extend(live(7, 3, '2:00 - 1st'), pts).p), [[300, 0, 3], [780, 7, 3]]);
    assert.equal(G.extend(live(0, 3, 'Halftime'), pts).now, 1800);
    assert.equal(G.extend(live(7, 3, 'Delayed'), pts), null, 'a score with no moment needs a refetch');
    assert.equal(G.extend(live(0, 0, '2:00 - 1st'), pts), null, 'so does a score taken off the board');
    const l = G.line(live(0, 3, 'Halftime'), G.extend(live(0, 3, 'Halftime'), pts));
    assert.equal(l.dot.x, 50, 'the line stops at now');
});
test('readAt: the score at a moment', () => {
    const m = bufgb(), pts = G.points('nfl', BUF_GB);
    assert.equal(G.readAt(m, pts, 0.001), '1st · BUF 0, GB 0');
    assert.equal(G.readAt(m, pts, 1), '4th · BUF 40, GB 37');
});

test('headlines from every score', () => {
    const full = G.points('nfl', BUF_GB);
    assert.equal(text(bufgb(), { points: full }), 'BUF trailed by 17, won with 0:21 left');
    assert.equal(text(bufgb(), { points: undefined }), null, 'nothing is said until the record is in');
    const sea = game('nfl', 'NYG', [7, 3, 0, 0], 'SEA', [7, 10, 14, 7]);
    assert.equal(text(sea, { points: { n: 4, p: [[500, 0, 7], [890, 7, 7], [1500, 7, 14], [1700, 10, 17], [2000, 10, 31], [2835, 10, 38]] } }), 'SEA led by 28');
    const cin = game('nfl', 'KC', [3, 3, 14, 0], 'CIN', [3, 10, 7, 10]);
    assert.equal(text(cin, { points: { n: 4, p: [[200, 0, 3], [700, 3, 3], [1500, 3, 13], [1790, 6, 13], [2100, 13, 20], [2600, 20, 20], [2900, 20, 27], [3598, 20, 30]] } }), 'CIN never trailed');
    const osu = game('ncaaf', 'KU', [10, 14, 7, 3, 7, 6], 'OKST', [7, 14, 13, 0, 7, 8]);
    assert.equal(text(osu, { points: { n: 6, p: [[3305, 34, 34], [3900, 41, 41], [4200, 47, 49]] } }), 'Needed overtime', 'college overtime has no clock to quote');
});

test('headlines: one per rule, checked against real finals', () => {
    assert.equal(text(game('ncaab', 'LSU', [34, 42], 'HOU', [35, 28], { away: { rank: 14 }, home: { rank: 1 } })), 'No. 14 beat No. 1');
    assert.equal(text(game('ncaab', 'LSU', [34, 42], 'HOU', [35, 28], { home: { rank: 1 } })), 'Unranked LSU beat No. 1');
    assert.equal(text(game('nfl', 'IND', [3, 14, 7, 3], 'PHI', [0, 0, 0, 0])), 'Shutout');
    assert.equal(text(game('nfl', 'BUF', [7, 6, 14, 13], 'GB', [3, 20, 7, 7])), 'BUF trailed by 10, won anyway');
    assert.equal(text(game('nba', 'LAC', [36, 26, 15, 20, 9], 'SA', [15, 29, 26, 27, 14])), 'SA trailed by 21, won in overtime');
    assert.equal(text(game('nfl', 'TB', [0, 14, 7, 12], 'BAL', [9, 7, 0, 16])), 'Won by 1');
    assert.equal(text(game('nfl', 'HOU', [7, 6, 3, 3, 0], 'WSH', [3, 3, 7, 6, 3])), 'Needed overtime');
    assert.equal(text(game('nba', 'BOS', [23, 24, 44, 24], 'BKN', [29, 26, 22, 28])), 'Won the 3rd quarter 44-22');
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
    const gb = { primary: '#FFB612', secondary: '#ffb612', espn: '#204e32' }, buf = { primary: '#0E63D6', secondary: '#d50a0a' };
    assert.equal(G.colors({ away: { colors: buf }, home: { colors: gb } }, '#ffffff').home.fill, '#204e32', 'gold is too pale on white');
    assert.equal(G.colors({ away: { colors: buf }, home: { colors: gb } }, '#0f182a').home.fill, '#FFB612');
    const none = G.colors({ away: { colors: null }, home: { colors: null } });
    assert.match(none.away.fill, /^#/);
});

test('card: the lead line is opt-in, and sits between the two teams', () => {
    const m = bufgb();
    assert.doesNotMatch(S.renderScoreCard(m), /hgc-flow|hgc-head/);
    const html = S.renderScoreCard(m, { strata: true, pointsOf: () => G.points('nfl', BUF_GB) });
    assert.ok(html.indexOf('hgc-row') < html.indexOf('hgc-flow') && html.indexOf('hgc-flow') < html.lastIndexOf('"hgc-row'));
    assert.match(html, /aria-label="[^"]*BUF trailed by 17, won with 0:21 left"/);
    const waiting = S.renderScoreCard(m, { strata: true, pointsOf: () => undefined });
    assert.match(waiting, /hgc-flow-mid/);
    assert.match(waiting, /<div class="hgc-head"><\/div>/, 'the headline keeps its place while loading');
    assert.doesNotMatch(waiting, /hgc-dot|hgc-headline/);
    const up = S.renderScoreCard(game('nfl', 'PIT', [], 'JAX', [], { game: { isFinal: false } }), { strata: true });
    assert.doesNotMatch(up, /hgc-flow/);
});
test('card: API text is escaped in the new markup', () => {
    const html = S.renderScoreCard(game('nfl', 'A', [7, 0, 0, 14], 'B', [0, 14, 0, 0], { away: { short: '<img src=x>', record: '<b>' } }), { strata: true });
    assert.doesNotMatch(html, /<img src=x>|<b>/);
});
test('score card: extra rows sit between headline and status, team names link when asked', () => {
    const html = S.renderScoreCard(bufgb(), { strata: true, pointsOf: () => G.points('nfl', BUF_GB), extra: '<p>rows</p>', teamGo: s => 'nfl-team-' + s.abbr });
    assert.match(html, /hgc-head[\s\S]*hgc-extra"><p>rows<\/p>[\s\S]*hgc-card-footer/);
    assert.match(html, /<a class="hgc-name" href="#nfl-team-GB"/);
    assert.doesNotMatch(S.renderScoreCard(bufgb(), { strata: true }), /hgc-extra|<a /);
});

// ── Baseball (D-256) ──
const mlb = (a, h, o = {}) => {
    const at = (arr, i) => (arr[i] == null ? {} : { runs: arr[i] });
    const side = (ab, arr, hits) => ({ team: { id: 1, abbreviation: ab, name: ab + ' Long', teamName: ab + 's' }, score: total(arr.map(Number)), leagueRecord: { wins: 80, losses: 70 }, hits });
    return S.normalizeMLBGame({
        gamePk: ++id, gameType: 'R', gameDate: '2026-09-19T23:00:00Z', status: { abstractGameState: 'Final', detailedState: 'Final' },
        teams: { away: side('BOS', a), home: side('TB', h) },
        linescore: { innings: a.map((_, i) => ({ num: i + 1, away: at(a, i), home: at(h, i) })), teams: { away: { hits: o.ah ?? 8 }, home: { hits: o.hh ?? 8 } }, ...o.ls },
        ...o.game,
    });
};
const Z = [0, 0, 0, 0, 0, 0, 0, 0];
test('mlb headlines', () => {
    const say = (a, h, o) => text(mlb(a, h, o));
    assert.equal(say([0, 0, 1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 0, 1]), 'TBs walked it off');
    assert.equal(say([4, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 0, 4]), 'TBs trailed by 4, walked it off');
    assert.equal(say([0, 0, 0, 0, 0, 2, 3, 0, 0], [4, 0, 0, 0, 0, 0, 0, 0, 0]), 'BOSs trailed by 4, won anyway');
    assert.equal(say([...Z, 0, 0, 2], [...Z, 0, 0, 1]), 'BOSs won it in the 11th');
    assert.equal(say([...Z, 0], [1, 0, 0, 0, 0, 0, 0, 0, null], { ah: 0 }), 'No-hitter');
    assert.equal(say([...Z, 0], [1, 0, 0, 0, 0, 0, 0, 0, null]), 'Shutout');
    assert.equal(say([1, 0, 0, 0, 0, 0], [0, 0, 2, 0, 0, null]), 'Called after 6 innings');
    assert.equal(say([1, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 7, 0, 0, 0, 0, 0, null]), 'TBs scored 7 in the 3rd');
    assert.equal(say([1, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 2, 0, 0, 0, 0, 0, null]), null, 'an ordinary game says nothing');
});
test('mlb line: no fetch, half-inning steps, a short game stops early', () => {
    assert.equal(G.needsPlays('mlb'), false);
    const m = mlb([0, 0, 1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 5, 0, 0, 0, 0, null]);
    const l = G.line(m, null);
    assert.equal(l.ticks.length, 8);
    assert.deepEqual([l.dot.x, l.dot.side, l.peak.side, l.peak.lead], [100, 'home', 'home', 4]);
    assert.equal(G.readAt(m, null, 0.24), 'Top 3rd · BOS 1, TB 0');
    assert.equal(G.line(mlb([1, 0, 0, 0, 0, 0], [0, 0, 2, 0, 0, null]), null).dot.x, 66.67);
    assert.equal(G.line(mlb([...Z, 0, 1], [...Z, 0, 0]), null).ticks.length, 9);
});
test('mlb live: the line ends at the current out', () => {
    const live = { status: { abstractGameState: 'Live', detailedState: 'In Progress' } };
    const m = mlb([0, 2, 0], [0, 0, 1], { game: live, ls: { currentInning: 3, inningState: 'Bottom', outs: 1 } });
    assert.equal(m.outsGone, 16);
    assert.equal(G.line(m, null).dot.x, 29.63);
    assert.equal(mlb([0], [null], { game: live, ls: { currentInning: 1, inningState: 'Middle', outs: 3 } }).outsGone, 3);
    assert.equal(text(m), null);
});
test('colors: a navy that vanishes on a dark card is lightened, not grayed', () => {
    const m = mlb([...Z, 1], [...Z, 0]);
    m.away.colors = { primary: '#0E3386' }; m.home.colors = { primary: '#C6011F' };
    const c = G.colors(m, '#0f182a').away.fill;
    assert.notEqual(c, '#8fa3bf');
    const [r, , b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
    assert.ok(b > r, 'still blue');
});
