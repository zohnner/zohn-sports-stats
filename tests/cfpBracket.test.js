// College Football Playoff rules + bracket placement (js/cfpBracket.js).
// Fixtures are trimmed real ESPN payloads: the 2026 Week 14 committee
// ranking, the 2026 conference title games, the real 2025 CFP games and the
// 2026 games ESPN posted before selection (teams TBD).
// Run: node --test tests/cfpBracket.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'cfpBracket.js'), 'utf8');
const fx = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));

function load() {
    const ctx = { console, JSON, Array, Object, String, Number, Math, Set, Map, RegExp, Date };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx, { filename: 'cfpBracket.js' });
    return vm.runInContext('CFP', ctx);
}

const C = load();
const F26 = C.FORMATS[2026];
const ranking26 = () => C.parseRanking(fx('cfp-rankings-2026-w14.json'));
const titles26 = () => C.champions(C.parseGames(fx('cfp-titlegames-2026.json')), F26);
const eq = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b);
const abbrs = (list) => list.map(e => e.team ? e.team.abbr : null);

test('parseRanking reads the committee poll with conference ids', () => {
    const r = ranking26();
    assert.equal(r.week, 'Week 14');
    assert.equal(r.teams.length, 25);
    const t = r.teams[0];
    assert.equal(t.rank, 1);
    assert.equal(t.id, '61');
    assert.equal(t.abbr, 'UGA');
    assert.equal(t.name, 'Georgia');
    assert.equal(t.confId, '8');
    assert.equal(t.conf, 'SEC');
    assert.equal(t.record, '11-1');
    assert.equal(t.bye, false);
    assert.equal(r.teams[3].confId, '18');
});

test('parseRanking returns null when there is no committee poll', () => {
    assert.equal(C.parseRanking({ rankings: [{ name: 'AP Top 25', ranks: [] }] }), null);
    assert.equal(C.parseRanking({}), null);
});

test('champions: all four power champions and six G6 champions from title games', () => {
    const ch = titles26();
    assert.equal(ch['8'].team.abbr, 'UGA');
    assert.equal(ch['4'].team.abbr, 'UTAH');
    assert.equal(ch['1'].team.abbr, 'WAKE');
    assert.equal(ch['5'].team.abbr, 'IU');
    assert.equal(ch['12'].team.abbr, 'JXST');
    assert.equal(ch['37'].team.abbr, 'GASO');
    assert.equal(ch['9'].team.abbr, 'BOIS');
    assert.equal(ch['17'].team.abbr, 'UNM');
    assert.equal(ch['15'].team.abbr, 'TOL');
    assert.equal(ch['151'].team.abbr, 'UTSA');
    assert.ok(Object.values(ch).every(c => c.final));
});

test('champions: a title game that is not final names no champion', () => {
    const games = C.parseGames(fx('cfp-titlegames-2026.json'));
    const sec = games.find(g => /SEC Championship/.test(g.headline));
    sec.state = 'in';
    const ch = C.champions(games, F26);
    assert.equal(ch['8'], undefined);
    assert.equal(ch['4'].team.abbr, 'UTAH');
});

test('isTitleGame goes by headline: ESPN flags title games conferenceCompetition:false', () => {
    const raw = fx('cfp-titlegames-2026.json');
    assert.ok(raw.events.every(e => e.competitions[0].conferenceCompetition === false));
    const games = C.parseGames(raw);
    assert.equal(games.filter(C.isTitleGame).length, 10);
    assert.equal(C.parseGames(fx('cfp-games-2025.json')).filter(C.isTitleGame).length, 0);
});

test('project 2026 Week 14 + title games: real field, seeds, reasons', () => {
    const p = C.project(ranking26(), titles26(), F26);
    eq(abbrs(p.field), ['UGA', 'UTAH', 'TEX', 'ND', 'TENN', 'MIA', 'WAKE', 'BYU', 'TTU', 'IOWA', 'IU', null]);
    eq(p.field.map(e => e.seed), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    eq(p.field.map(e => e.bye), [true, true, true, true, false, false, false, false, false, false, false, false]);
    const why = Object.fromEntries(p.field.filter(e => e.team).map(e => [e.team.abbr, e.kind]));
    assert.equal(why.UGA, 'auto');
    assert.equal(why.UTAH, 'auto');
    assert.equal(why.WAKE, 'auto');
    assert.equal(why.IU, 'auto');
    assert.equal(why.ND, 'notredame');
    assert.equal(why.TEX, 'atlarge');
    assert.match(p.field[0].reason, /SEC champion/);
    const g6 = p.field[11];
    assert.equal(g6.kind, 'g6');
    assert.equal(g6.team, null);
    assert.match(g6.reason, /Group of Six/);
    assert.equal(p.pending.length, 1);
    eq(abbrs(p.firstOut), ['USC', 'ALA', 'UCLA', 'OU']);
    eq(abbrs(p.bumped), ['USC']);
});

test('project: a ranked G6 team takes the bid even without winning its league', () => {
    const r = ranking26();
    r.teams[19] = { ...r.teams[19], abbr: 'LIB', id: '2335', confId: '12', conf: 'CUSA' };
    const p = C.project(r, titles26(), F26);
    const g6 = p.field.find(e => e.kind === 'g6');
    assert.equal(g6.team.abbr, 'LIB');
    assert.equal(g6.seed, 12);
    assert.equal(p.pending.length, 0);
});

test('project: unranked power champion is in, seeded below every ranked team', () => {
    const ch = titles26();
    ch['1'] = { team: { id: '999', abbr: 'DUKE', name: 'Duke' }, final: true };
    const p = C.project(ranking26(), ch, F26);
    const duke = p.field.find(e => e.team && e.team.abbr === 'DUKE');
    assert.equal(duke.kind, 'auto');
    assert.equal(duke.rank, null);
    assert.equal(duke.seed, 11);
    assert.equal(p.field[11].kind, 'g6');
    assert.equal(p.field.find(e => e.team && e.team.abbr === 'WAKE').kind, 'atlarge');
    eq(abbrs(p.bumped), ['IOWA', 'USC']);
});

test('project: before title games, the conference leader is the projected champion', () => {
    const p = C.project(ranking26(), {}, F26);
    const kind = (a) => p.field.find(e => e.team && e.team.abbr === a).kind;
    assert.equal(kind('UGA'), 'projected');
    assert.equal(kind('UTAH'), 'projected');
    assert.equal(kind('MIA'), 'projected');
    assert.equal(kind('IOWA'), 'projected');
    assert.match(p.field[0].reason, /leads the SEC/);
});

test('project: Notre Dame at 13 gets no automatic bid', () => {
    const r = ranking26();
    const nd = r.teams.splice(3, 1)[0];
    r.teams.splice(12, 0, nd);
    r.teams.forEach((t, i) => { t.rank = i + 1; });
    const p = C.project(r, titles26(), F26);
    assert.ok(!abbrs(p.field).includes('ND'));
    eq(abbrs(p.firstOut), ['ALA', 'ND', 'UCLA', 'OU']);
});

test('project returns null for a season with no rules', () => {
    assert.equal(C.FORMATS[2027], undefined);
    assert.equal(C.project(ranking26(), titles26(), C.FORMATS[2027]), null);
    assert.equal(C.project(null, titles26(), F26), null);
});

test('parseGames: CFP headline gives round and bowl; TBD teams are flagged', () => {
    const g = C.parseGames(fx('cfp-games-2026-tbd.json'));
    assert.equal(g.length, 11);
    eq(g.map(x => x.round), ['r1', 'r1', 'r1', 'r1', 'qf', 'qf', 'qf', 'qf', 'sf', 'sf', 'final']);
    assert.equal(g[4].bowl, 'Vrbo Fiesta Bowl');
    assert.ok(g.every(x => x.teams.every(t => t.tbd)));
    assert.equal(C.hasField(g), false);
    assert.equal(C.hasField(C.parseGames(fx('cfp-games-2025.json'))), true);
});

test('bracket 2025: real games land in the right slots', () => {
    const b = C.bracket(null, C.parseGames(fx('cfp-games-2025.json')), C.FORMATS[2025]);
    const pair = (slot) => slot.teams.map(t => `${t.seed}${t.abbr}`).sort().join(' v ');
    eq(b.r1.map(pair), ['8OU v 9ALA', '12JMU v 5ORE', '10MIA v 7TA&M', '11TULN v 6MISS']);
    eq(b.qf.map(s => s.bye), [1, 4, 2, 3]);
    assert.equal(b.qf[0].bowl, 'Rose Bowl Presented by Prudential');
    eq(b.qf.map(s => s.teams.map(t => t.abbr).sort().join('/')), ['ALA/IU', 'ORE/TTU', 'MIA/OSU', 'MISS/UGA']);
    eq(b.sf.map(s => s.teams.map(t => t.abbr).sort().join('/')), ['IU/ORE', 'MIA/MISS']);
    eq(b.final.teams.map(t => t.abbr).sort(), ['IU', 'MIA']);
    assert.equal(b.final.winner.abbr, 'IU');
    assert.equal(b.unplaced.length, 0);
});

test('bracket 2026 before selection: projected seeds fill slots, dates come from ESPN', () => {
    const p = C.project(ranking26(), titles26(), F26);
    const b = C.bracket(p.field, C.parseGames(fx('cfp-games-2026-tbd.json')), F26);
    eq(b.qf.map(s => s.bye), [1, 4, 2, 3]);
    assert.equal(b.qf[0].teams[0].abbr, 'UGA');
    eq(b.r1[0].teams.map(t => t.abbr), ['BYU', 'TTU']);
    assert.equal(b.r1[1].teams[0].abbr, 'TENN');
    assert.equal(b.r1[1].teams[1].tbd, true);
    assert.equal(b.r1[0].gameId, null);
    assert.equal(b.dates.r1.from, '2026-12-19T01:00Z');
    assert.equal(b.dates.final.from, '2027-01-26T00:30Z');
});

// Hand-computable season: A beat B 30-10 (B No. 5 at kickoff), lost to C
// 14-21 (C No. 10), beat FCS team D 42-0; B beat C 20-17. D has no rating
// (not in the FBS list), so it counts for scoring but not for SOS.
const SEASON = [
    { home: 'A', away: 'B', homeScore: 30, awayScore: 10, awayRank: 5 },
    { home: 'C', away: 'A', homeScore: 21, awayScore: 14, homeRank: 10 },
    { home: 'A', away: 'D', homeScore: 42, awayScore: 0 },
    { home: 'B', away: 'C', homeScore: 20, awayScore: 17, homeRank: 5, awayRank: 10 },
];
const RATINGS = [{ team: 'A', rating: 10, gamesPlayed: 3 }, { team: 'B', rating: 2, gamesPlayed: 2 }, { team: 'C', rating: -4, gamesPlayed: 2 }];

test('teamStats: per-game scoring, rating rank, schedule strength, record vs ranked', () => {
    const s = C.teamStats(SEASON, RATINGS);
    const r = (x) => Math.round(x * 100) / 100;
    assert.equal(s.A.gp, 3);
    eq([s.A.record, s.B.record, s.C.record], ['2-1', '1-1', '1-1']);
    assert.equal(r(s.A.ppg), 28.67);
    assert.equal(r(s.A.oppg), 10.33);
    assert.equal(r(s.A.margin), 18.33);
    assert.equal(s.A.rating, 10);
    eq([s.A.ratingRank, s.B.ratingRank, s.C.ratingRank], [1, 2, 3]);
    eq([s.A.sos, s.B.sos, s.C.sos], [-1, 3, 6]);
    eq([s.C.sosRank, s.B.sosRank, s.A.sosRank], [1, 2, 3]);
    eq(s.A.vsRanked, { w: 1, l: 1 });
    eq(s.B.vsRanked, { w: 1, l: 0 });
    eq(s.C.vsRanked, { w: 0, l: 1 });
    assert.equal(s.ranked, 3);
    assert.equal(s.D, undefined);
});

test('teamStats: no games or no ratings yields an empty result, not a throw', () => {
    eq(C.teamStats([], []), { ranked: 0 });
    eq(C.teamStats(null, null), { ranked: 0 });
});

test('parseRanking keeps last week\'s rank for movement', () => {
    const t = ranking26().teams;
    assert.equal(t[5].abbr, 'MIA');
    assert.equal(t[5].previous, 7);
});
