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
	status: 'final', homeScore, awayScore, spreadHome,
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

test('parseScoreboard extracts frozen-spread inputs and final scores', () => {
	const parsed = core.parseScoreboard({
		season: { year: 2026, type: { type: 3 } },
		week: { number: 1 },
		events: [{
			id: '401', date: '2027-01-16T21:30:00Z',
			competitions: [{
				status: { type: { state: 'post', completed: true } },
				odds: [{ spread: -3.5, details: 'KC -3.5' }],
				competitors: [
					{ homeAway: 'home', score: '27', team: { abbreviation: 'KC', displayName: 'Kansas City Chiefs' } },
					{ homeAway: 'away', score: '20', team: { abbreviation: 'BUF', displayName: 'Buffalo Bills' } },
				],
			}],
		}],
	});
	assert.equal(parsed.seasonType, 3);
	assert.equal(parsed.games[0].spreadHome, -3.5);
	assert.equal(parsed.games[0].status, 'final');
	assert.equal(parsed.games[0].homeScore, 27);
});

test('parseScoreboard accepts the live top-level season shape', () => {
	// Verified against site.web.api.espn.com on 2026-12-13: top-level
	// season.type is a bare number, and an away favorite carries a positive
	// spread (BUF -2.5 at GB => spread +2.5, home-team perspective).
	const parsed = core.parseScoreboard({
		season: { type: 2, year: 2026 },
		week: { number: 14 },
		events: [{
			id: '402', date: '2026-12-14T01:20:00Z',
			competitions: [{
				status: { type: { state: 'pre', completed: false } },
				odds: [{ spread: 2.5, details: 'BUF -2.5' }],
				competitors: [
					{ homeAway: 'home', score: '0', team: { abbreviation: 'GB', displayName: 'Green Bay Packers' } },
					{ homeAway: 'away', score: '0', team: { abbreviation: 'BUF', displayName: 'Buffalo Bills' } },
				],
			}],
		}],
	});
	assert.equal(parsed.season, 2026);
	assert.equal(parsed.seasonType, 2);
	assert.equal(parsed.week, 14);
	assert.equal(parsed.games[0].spreadHome, 2.5);
	assert.equal(parsed.games[0].status, 'scheduled');
	assert.equal(parsed.games[0].homeScore, null);
});
