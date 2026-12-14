// Pick'em league grading math (functions/_pickemCore.js).
// Run: node --test tests/pickemLeagues.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let core;
test.before(async () => {
	core = await import(pathToFileURL(path.join(__dirname, '..', 'functions', '_pickemCore.js')).href);
});

const finalGame = (homeScore, awayScore, spreadHome) => ({
	status: 'final', homeScore, awayScore, spreadHome, spreadFrozenAt: 1,
});

test('ATS: home favorite covers only beyond the frozen spread', () => {
	const settings = { mode: 'ats', confidence: true };
	assert.deepEqual(
		core.gradePick({ selection: 'home', confidence: 12, settings, game: finalGame(27, 20, -3.5) }),
		{ result: 'win', points: 12 },
	);
	assert.deepEqual(
		core.gradePick({ selection: 'home', confidence: 12, settings, game: finalGame(24, 21, -3.5) }),
		{ result: 'loss', points: 0 },
	);
	assert.deepEqual(
		core.gradePick({ selection: 'away', confidence: 4, settings, game: finalGame(24, 21, -3.5) }),
		{ result: 'win', points: 4 },
	);
});

test('ATS: exact spread is a push worth zero, even at high confidence', () => {
	assert.deepEqual(
		core.gradePick({
			selection: 'home', confidence: 16,
			settings: { mode: 'ats', confidence: true },
			game: finalGame(24, 21, -3),
		}),
		{ result: 'push', points: 0 },
	);
});

test('ATS: home underdog can lose the game and still cover', () => {
	assert.deepEqual(
		core.gradePick({
			selection: 'home', confidence: 2,
			settings: { mode: 'ats', confidence: true },
			game: finalGame(20, 24, 6.5),
		}),
		{ result: 'win', points: 2 },
	);
});

test('straight-up ignores the spread; tie game pushes', () => {
	const settings = { mode: 'su', confidence: false };
	assert.deepEqual(
		core.gradePick({ selection: 'away', confidence: null, settings, game: finalGame(20, 24, -10) }),
		{ result: 'win', points: 1 },
	);
	assert.deepEqual(
		core.gradePick({ selection: 'home', confidence: null, settings, game: finalGame(20, 20, -3) }),
		{ result: 'push', points: 0 },
	);
});

test('non-final games and missing ATS spreads stay ungraded', () => {
	assert.deepEqual(
		core.gradePick({
			selection: 'home', confidence: 8,
			settings: { mode: 'ats', confidence: true },
			game: { status: 'live', homeScore: 14, awayScore: 0, spreadHome: -3 },
		}),
		{ result: null, points: null },
	);
	const missing = core.gradePick({
		selection: 'home', confidence: 8,
		settings: { mode: 'ats', confidence: true },
		game: finalGame(14, 0, null),
	});
	assert.equal(missing.result, null);
	assert.equal(missing.ungradedReason, 'missing_spread');
});

test('confidence validation requires unique values inside the week size', () => {
	assert.equal(core.validateConfidence([
		{ confidence: 16 }, { confidence: 1 }, { confidence: 9 },
	], 16, true), true);
	assert.equal(core.validateConfidence([
		{ confidence: 16 }, { confidence: 16 },
	], 16, true), false);
	assert.equal(core.validateConfidence([{ confidence: 17 }], 16, true), false);
	assert.equal(core.validateConfidence([{ confidence: null }], 16, false), true);
	assert.equal(core.validateConfidence([{ confidence: 3 }], 16, false), false);
});

test('standings order: points, wins, fewer losses, then name; ties share rank', () => {
	const ranked = core.rankStandings([
		{ displayName: 'Zed', points: 80, wins: 9, losses: 7, pushes: 0 },
		{ displayName: 'Amy', points: 80, wins: 10, losses: 6, pushes: 0 },
		{ displayName: 'Bo', points: 80, wins: 10, losses: 5, pushes: 1 },
		{ displayName: 'Cy', points: 80, wins: 10, losses: 5, pushes: 1 },
		{ displayName: 'Dee', points: 79, wins: 12, losses: 4, pushes: 0 },
	]);
	assert.deepEqual(ranked.map((row) => [row.displayName, row.rank]), [
		['Bo', 1], ['Cy', 1], ['Amy', 3], ['Zed', 4], ['Dee', 5],
	]);
});

test('nflverse spread_line sign: positive = home favored, stored negated', () => {
	// Verified against the live games.csv 2026-12-13 (spread_line always
	// agrees with home_moneyline < 0): PIT at JAX spread_line +6.5 means
	// JAX -6.5 (home favored); BUF at GB spread_line -2.5 means BUF -2.5
	// (away favored). Stored spreadHome is the negation.
	assert.equal(core.spreadHomeFromNflverse('6.5'), -6.5);
	assert.equal(core.spreadHomeFromNflverse('-2.5'), 2.5);
	assert.equal(core.spreadHomeFromNflverse('0'), -0);
	assert.equal(core.spreadHomeFromNflverse(''), null);
	assert.equal(core.spreadHomeFromNflverse(null), null);
	// And grading agrees: JAX -6.5 at home, wins by 7 -> home covers.
	const settings = { mode: 'ats', confidence: true };
	assert.deepEqual(
		core.gradePick({ selection: 'home', confidence: 5, settings, game: finalGame(27, 20, core.spreadHomeFromNflverse('6.5')) }),
		{ result: 'win', points: 5 },
	);
	// BUF -2.5 at GB, GB loses by 2 -> home (GB) covers as underdog.
	assert.deepEqual(
		core.gradePick({ selection: 'home', confidence: 5, settings, game: finalGame(20, 22, core.spreadHomeFromNflverse('-2.5')) }),
		{ result: 'win', points: 5 },
	);
});

test('eastern kickoff conversion handles DST (September EDT vs January EST)', () => {
	// September: EDT (UTC-4). 13:00 ET = 17:00 UTC.
	assert.equal(
		new Date(core.easternKickoffMs('2026-09-13', '13:00')).toISOString(),
		'2026-09-13T17:00:00.000Z',
	);
	// January playoff Sunday: EST (UTC-5). 13:00 ET = 18:00 UTC.
	assert.equal(
		new Date(core.easternKickoffMs('2027-01-17', '13:00')).toISOString(),
		'2027-01-17T18:00:00.000Z',
	);
	// Super Bowl Sunday evening: 18:30 ET = 23:30 UTC.
	assert.equal(
		new Date(core.easternKickoffMs('2027-02-14', '18:30')).toISOString(),
		'2027-02-14T23:30:00.000Z',
	);
	assert.equal(core.easternKickoffMs('', '13:00'), null);
	assert.equal(core.easternKickoffMs('2026-09-13', ''), null);
});

test('parseNflverseGames maps rounds, abbreviations and the final safeguard', () => {
	const kickoff = core.easternKickoffMs('2027-01-16', '16:30');
	const rows = [{
		game_id: '2026_19_LA_CAR', season: '2026', game_type: 'WC', week: '19',
		gameday: '2027-01-16', gametime: '16:30',
		away_team: 'LA', away_score: '34', home_team: 'CAR', home_score: '31',
		espn: '401772979', spread_line: '-10',
	}, {
		game_id: '2026_14_PIT_JAX', season: '2026', game_type: 'REG', week: '14',
		gameday: '2026-12-14', gametime: '20:15',
		away_team: 'PIT', away_score: '', home_team: 'JAX', home_score: '',
		espn: '401873123', spread_line: '6.5',
	}];
	// 2h after kickoff with scores present: still live, not final.
	const during = core.parseNflverseGames(rows, kickoff + 2 * 3600e3);
	assert.equal(during[0].status, 'live');
	assert.equal(during[0].round, 'WC');
	assert.equal(during[0].seasonType, 3);
	assert.equal(during[0].awayTeam, 'LAR');
	assert.equal(during[0].awayName, 'Los Angeles Rams');
	assert.equal(during[0].espnId, '401772979');
	assert.equal(during[0].spreadHome, 10);
	assert.equal(during[0].spreadDetails, 'LAR -10');
	// The December game is long past by the January 'now', blank scores and
	// all: live (never final, never scheduled again).
	assert.equal(during[1].status, 'live');
	const before = core.parseNflverseGames(rows, Date.UTC(2026, 11, 13));
	assert.equal(before[1].status, 'scheduled');
	assert.equal(during[1].homeScore, null);
	assert.equal(during[1].spreadDetails, 'JAX -6.5');
	// 4h+ after kickoff with scores: final.
	const after = core.parseNflverseGames(rows, kickoff + core.FINAL_AFTER_MS);
	assert.equal(after[0].status, 'final');
	// Blank scores never read as final, however late.
	const blank = core.parseNflverseGames([{ ...rows[0], home_score: '', away_score: '' }], kickoff + 24 * 3600e3);
	assert.equal(blank[0].status, 'live');
});

test('playoff round multipliers scale confidence and straight-up points', () => {
	const settings = { mode: 'su', confidence: true };
	const game = (round) => ({ status: 'final', homeScore: 27, awayScore: 20, spreadHome: null, round });
	assert.equal(core.gradePick({ selection: 'home', confidence: 6, settings, game: game('WC') }).points, 6);
	assert.equal(core.gradePick({ selection: 'home', confidence: 4, settings, game: game('DIV') }).points, 8);
	assert.equal(core.gradePick({ selection: 'home', confidence: 2, settings, game: game('CON') }).points, 8);
	assert.equal(core.gradePick({ selection: 'home', confidence: 1, settings, game: game('SB') }).points, 8);
	assert.equal(core.gradePick({ selection: 'home', confidence: 16, settings, game: game(null) }).points, 16);
	const noConf = { mode: 'su', confidence: false };
	assert.equal(core.gradePick({ selection: 'home', confidence: null, settings: noConf, game: game('SB') }).points, 8);
	assert.equal(core.gradePick({ selection: 'home', confidence: null, settings: noConf, game: game(null) }).points, 1);
});

test('playoff math: a divisional-round leader can still be caught', () => {
	// Max points per round at perfect confidence: WC 21, DIV 20, CON 12, SB 8.
	const roundMax = (games, round) =>
		Array.from({ length: games }, (_, i) => i + 1).reduce((a, b) => a + b, 0) * core.roundMultiplier(round);
	assert.equal(roundMax(6, 'WC'), 21);
	assert.equal(roundMax(4, 'DIV'), 20);
	assert.equal(roundMax(2, 'CON'), 12);
	assert.equal(roundMax(1, 'SB'), 8);
	// Leader swept WC and most of DIV (35); trailer sits at 18 after DIV.
	// CON+SB still offer 20, so a perfect trailer (38) passes a scoreless
	// leader — late rounds are live. (Unmultiplied, only 4 would remain.)
	const leaderAfterDiv = 35;
	const trailerAfterDiv = 18;
	assert.ok(trailerAfterDiv + roundMax(2, 'CON') + roundMax(1, 'SB') > leaderAfterDiv);
});

test('standings: Super Bowl tiebreaker distance breaks exact ties', () => {
	const ranked = core.rankStandings([
		{ displayName: 'NoGuess', points: 40, wins: 8, losses: 5, pushes: 0, tiebreakDistance: null },
		{ displayName: 'Far', points: 40, wins: 8, losses: 5, pushes: 0, tiebreakDistance: 14 },
		{ displayName: 'Near', points: 40, wins: 8, losses: 5, pushes: 0, tiebreakDistance: 3 },
		{ displayName: 'AlsoNear', points: 40, wins: 8, losses: 5, pushes: 0, tiebreakDistance: 3 },
	]);
	assert.deepEqual(ranked.map((row) => [row.displayName, row.rank]), [
		['AlsoNear', 1], ['Near', 1], ['Far', 3], ['NoGuess', 4],
	]);
});

test('currentWeekKey opens on the earliest unsettled week', () => {
	const now = Date.UTC(2026, 11, 13, 20, 0); // Sun Dec 13 2026, 3pm ET
	const game = (seasonType, week, round, kickoffAt) => ({ seasonType, week, round, kickoffAt });
	const games = [
		game(2, 14, null, Date.UTC(2026, 11, 13, 18, 0)),
		game(2, 14, null, Date.UTC(2026, 11, 15, 1, 15)),
		game(2, 15, null, Date.UTC(2026, 11, 18, 1, 15)),
	];
	assert.deepEqual(core.currentWeekKey(games, now), { seasonType: 2, week: 14, round: null });
	// After week 14 settles (last kickoff + 4h), week 15 is current.
	assert.deepEqual(
		core.currentWeekKey(games, Date.UTC(2026, 11, 15, 6, 0)),
		{ seasonType: 2, week: 15, round: null },
	);
	assert.equal(core.currentWeekKey([], now), null);
});
