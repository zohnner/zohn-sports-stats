// Route-logic tests for pick'em leagues against a real SQLite database
// (PR #406 round-2 review: the pure-function tests let standings/confidence/
// sync bugs through). Route files are thin session wrappers; the logic they
// call (functions/_pickemApi.js, functions/_pickemSync.js) runs here against
// node:sqlite through a minimal D1-shaped shim, with migration 0012 applied
// exactly as production will apply it.
// Run: node --test tests/pickemRoutes.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
let api;
let sync;
let core;

test.before(async () => {
	api = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemApi.js')).href);
	sync = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemSync.js')).href);
	core = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemCore.js')).href);
});

// Minimal D1 surface the pick'em code uses: prepare/bind/all/first/run/batch.
// batch is transactional, matching D1. Writes are counted (rows changed by
// INSERT/UPDATE/DELETE) so sync write volume is assertable.
function makeDb() {
	const sqlite = new DatabaseSync(':memory:');
	sqlite.exec('PRAGMA foreign_keys = ON');
	// better-auth owns `user` in production (migration 0002); tests need only
	// the columns pick'em foreign keys point at.
	sqlite.exec(`CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT, name TEXT)`);
	sqlite.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0012_pickem_leagues.sql'), 'utf8'));
	const stats = { rowsWritten: 0, rowsRead: 0, statements: 0 };
	function statement(sql, params = []) {
		return {
			bind: (...values) => statement(sql, values),
			async all() {
				stats.statements += 1;
				const results = sqlite.prepare(sql).all(...params);
				stats.rowsRead += results.length;
				return { results };
			},
			async first() {
				stats.statements += 1;
				const row = sqlite.prepare(sql).get(...params) ?? null;
				if (row) stats.rowsRead += 1;
				return row;
			},
			async run() {
				stats.statements += 1;
				const info = sqlite.prepare(sql).run(...params);
				stats.rowsWritten += Number(info.changes || 0);
				return { success: true, meta: { changes: Number(info.changes || 0) } };
			},
			_sql: sql,
			_params: params,
		};
	}
	return {
		prepare: (sql) => statement(sql),
		async batch(statements) {
			sqlite.exec('BEGIN');
			try {
				const out = [];
				for (const stmt of statements) out.push(await stmt.run());
				sqlite.exec('COMMIT');
				return out;
			} catch (error) {
				sqlite.exec('ROLLBACK');
				throw error;
			}
		},
		_sqlite: sqlite,
		_stats: stats,
	};
}

function seedUser(db, id) {
	db._sqlite.prepare('INSERT INTO user (id, email, name) VALUES (?, ?, ?)')
		.run(id, `${id}@example.com`, id);
}

function seedLeague(db, { id = 'league1', commissioner = 'ann', settings = {}, season = 2026 } = {}) {
	db._sqlite.prepare(`
		INSERT INTO leagues (id, name, commissioner_id, sport, settings, invite_code, season, created_at)
		VALUES (?, 'Test League', ?, 'nfl', ?, 'CODE1234', ?, 1000)
	`).run(id, commissioner, JSON.stringify(core.normalizeLeagueSettings(settings)), season);
}

function seedMember(db, leagueId, userId, displayName, role = 'member', joinedAt = 1000) {
	db._sqlite.prepare(`
		INSERT INTO league_members (league_id, user_id, display_name, role, joined_at)
		VALUES (?, ?, ?, ?, ?)
	`).run(leagueId, userId, displayName, role, joinedAt);
}

function seedGame(db, game) {
	const g = {
		season: 2026, seasonType: 2, week: 14, round: null,
		home: 'KC', away: 'BUF', kickoffAt: Date.UTC(2026, 11, 13, 18, 0),
		spreadHome: -3, homeScore: null, awayScore: null, status: 'scheduled',
		syncedAt: 1000, gradedAt: null, espnId: null,
		...game,
	};
	db._sqlite.prepare(`
		INSERT INTO pickem_games (
			id, espn_id, sport, season, season_type, week, round, home_team, away_team,
			home_name, away_name, kickoff_at, spread_home, spread_details,
			home_score, away_score, status, source, synced_at, graded_at
		) VALUES (?, ?, 'nfl', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'nflverse', ?, ?)
	`).run(
		g.id, g.espnId, g.season, g.seasonType, g.week, g.round, g.home, g.away,
		g.home, g.away, g.kickoffAt, g.spreadHome,
		g.homeScore, g.awayScore, g.status, g.syncedAt, g.gradedAt,
	);
	return g;
}

function seedPick(db, leagueId, userId, gameId, selection, confidence, result, points) {
	const game = db._sqlite.prepare('SELECT season, season_type, week FROM pickem_games WHERE id = ?').get(gameId);
	db._sqlite.prepare(`
		INSERT INTO picks (league_id, user_id, game_id, season, season_type, week,
		                   selection, confidence, created_at, updated_at, result, points)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1000, 1000, ?, ?)
	`).run(leagueId, userId, gameId, game.season, game.season_type, game.week,
		selection, confidence, result, points);
}

test('item 1: weekly standings count only that week, season only that season', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedUser(db, 'bob');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	seedMember(db, 'league1', 'bob', 'Bob');
	// Ann: 14 points in week 13, 3 in week 14 (the review repro). Bob: none.
	seedGame(db, { id: 'g13', week: 13, status: 'final', homeScore: 27, awayScore: 20 });
	seedGame(db, { id: 'g14', week: 14, status: 'final', homeScore: 27, awayScore: 20 });
	seedGame(db, { id: 'g25', season: 2025, week: 14, status: 'final', homeScore: 27, awayScore: 20 });
	seedPick(db, 'league1', 'ann', 'g13', 'home', 14, 'win', 14);
	seedPick(db, 'league1', 'ann', 'g14', 'home', 3, 'win', 3);
	seedPick(db, 'league1', 'ann', 'g25', 'home', 16, 'win', 16);

	const week12 = await api.getStandings(db, 'league1', { season: 2026, seasonType: 2, week: 12 });
	const week13 = await api.getStandings(db, 'league1', { season: 2026, seasonType: 2, week: 13 });
	const week14 = await api.getStandings(db, 'league1', { season: 2026, seasonType: 2, week: 14 });
	const season = await api.getStandings(db, 'league1', { season: 2026 });
	const ann = (rows) => rows.find((row) => row.userId === 'ann');
	const bob = (rows) => rows.find((row) => row.userId === 'bob');
	assert.equal(ann(week12).points, 0);
	assert.equal(ann(week13).points, 14);
	assert.equal(ann(week14).points, 3);
	assert.equal(ann(season).points, 17);
	assert.equal(ann(week13).wins, 1);
	assert.equal(ann(week14).picksMade, 1);
	// Members with no picks still appear.
	assert.equal(bob(week14).points, 0);
	assert.equal(bob(week14).picksMade, 0);
});

test('items 5+11: create defaults to playoffs-only and rejects other seasons', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	const now = Date.UTC(2026, 11, 13, 18, 0); // Dec 2026 -> 2026 season
	const bad = await api.createLeague(db, 'ann', {
		name: 'Future', displayName: 'Ann', season: 2030, settings: {},
	}, now);
	assert.equal(bad.status, 400);
	assert.equal(bad.body.error, 'invalid_season');
	const ok = await api.createLeague(db, 'ann', {
		name: 'Playoff Pool', displayName: 'Ann', settings: {},
	}, now);
	assert.equal(ok.status, 201);
	assert.equal(ok.body.league.season, 2026);
	assert.equal(ok.body.league.settings.scope, 'playoffs');
	const full = await api.createLeague(db, 'ann', {
		name: 'Full Season', displayName: 'Ann', settings: { scope: 'full' },
	}, now);
	assert.equal(full.body.league.settings.scope, 'full');
});

test('item 5: playoff-only season standings exclude regular-season points', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'playoffs' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	seedGame(db, { id: 'reg', week: 14, status: 'final', homeScore: 27, awayScore: 20 });
	seedGame(db, {
		id: 'wc', seasonType: 3, week: 19, round: 'WC',
		status: 'final', homeScore: 27, awayScore: 20,
	});
	seedPick(db, 'league1', 'ann', 'reg', 'home', 16, 'win', 16);
	seedPick(db, 'league1', 'ann', 'wc', 'home', 6, 'win', 6);
	const scoped = await api.getStandings(db, 'league1', { season: 2026, seasonType: 3 });
	assert.equal(scoped[0].points, 6);
	assert.equal(scoped[0].picksMade, 1);
	// Default week for a playoffs league is the postseason round, not week 14.
	const games = [
		{ seasonType: 2, week: 14, round: null, kickoffAt: Date.UTC(2026, 11, 13, 18) },
		{ seasonType: 3, week: 19, round: 'WC', kickoffAt: Date.UTC(2027, 0, 16, 21) },
	];
	assert.deepEqual(
		core.defaultWeekForScope(games, 'playoffs', Date.UTC(2026, 11, 13, 12)),
		{ seasonType: 3, week: 19, round: 'WC' },
	);
	assert.equal(core.defaultWeekForScope(games, 'full', Date.UTC(2026, 11, 13, 12)).week, 14);
});

test('item 2: confidence cannot be reused across separate requests', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const kickoff = Date.UTC(2026, 11, 20, 18, 0);
	for (let i = 0; i < 16; i += 1) seedGame(db, { id: `w${i}`, kickoffAt: kickoff + i * 1000 });
	const league = await api.getMembership(db, 'league1', 'ann');
	const now = kickoff - 60_000;
	const first = await api.submitPicks(db, league, 'ann', {
		picks: [{ gameId: 'w0', selection: 'home', confidence: 16 }],
	}, now);
	assert.equal(first.status, 200);
	// The review repro: two more requests each storing confidence 16.
	for (const gameId of ['w1', 'w2']) {
		const dup = await api.submitPicks(db, league, 'ann', {
			picks: [{ gameId, selection: 'home', confidence: 16 }],
		}, now);
		assert.equal(dup.status, 400);
		assert.equal(dup.body.error, 'invalid_confidence');
	}
	// Swapping two values inside one batch works (two-phase write).
	await api.submitPicks(db, league, 'ann', {
		picks: [{ gameId: 'w1', selection: 'away', confidence: 15 }],
	}, now);
	const swap = await api.submitPicks(db, league, 'ann', {
		picks: [
			{ gameId: 'w0', selection: 'home', confidence: 15 },
			{ gameId: 'w1', selection: 'away', confidence: 16 },
		],
	}, now);
	assert.equal(swap.status, 200);
	// Write-time backstop: the unique index itself rejects a duplicate.
	assert.throws(() => seedPick(db, 'league1', 'ann', 'w3', 'home', 16, null, null), /UNIQUE/);
});

test('item 3 server rule: missed locked game reserves the lowest value', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const thu = Date.UTC(2026, 11, 17, 1, 15);
	const sun = Date.UTC(2026, 11, 20, 18, 0);
	seedGame(db, { id: 'thu', kickoffAt: thu });
	for (let i = 0; i < 15; i += 1) seedGame(db, { id: `s${i}`, kickoffAt: sun + i * 1000 });
	const league = await api.getMembership(db, 'league1', 'ann');
	const now = sun - 60_000; // Thursday locked, never picked
	const cheap = await api.submitPicks(db, league, 'ann', {
		picks: [{ gameId: 's0', selection: 'home', confidence: 1 }],
	}, now);
	assert.equal(cheap.status, 400);
	assert.equal(cheap.body.error, 'confidence_reserved_for_missed');
	const ok = await api.submitPicks(db, league, 'ann', {
		picks: [{ gameId: 's0', selection: 'home', confidence: 16 }],
	}, now);
	assert.equal(ok.status, 200);
});

test('item 4: no-change apply + grade write zero rows; grading reads bounded', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const kickoff = Date.UTC(2026, 11, 13, 18, 0);
	const parsed = [{
		id: 'g1', espnId: '1', season: 2026, seasonType: 2, week: 14, round: null,
		homeTeam: 'KC', awayTeam: 'BUF', homeName: 'Kansas City Chiefs',
		awayName: 'Buffalo Bills', kickoffAt: kickoff, spreadHome: -3,
		spreadDetails: 'KC -3', homeScore: 27, awayScore: 20, status: 'final',
	}];
	const first = await sync.applyGames(db, parsed, { season: 2026, now: kickoff + 5 * 3600e3 });
	assert.equal(first.gamesWritten, 1);
	seedPick(db, 'league1', 'ann', 'g1', 'home', 10, null, null);
	const grade1 = await sync.gradeFinalGames(db, kickoff + 5 * 3600e3);
	assert.equal(grade1.picksWritten, 1);
	assert.equal(grade1.gamesStamped, 1);
	// No-change run: same parsed games, grade again.
	db._stats.rowsWritten = 0;
	db._stats.rowsRead = 0;
	const second = await sync.applyGames(db, parsed, { season: 2026, now: kickoff + 6 * 3600e3 });
	const grade2 = await sync.gradeFinalGames(db, kickoff + 6 * 3600e3);
	assert.equal(second.gamesWritten, 0);
	assert.equal(grade2.picksRead, 0);
	assert.equal(grade2.picksWritten, 0);
	assert.equal(db._stats.rowsWritten, 0);
	// Score correction: one changed game row, pick re-grades win -> loss.
	const corrected = [{ ...parsed[0], homeScore: 20, awayScore: 27 }];
	const third = await sync.applyGames(db, corrected, { season: 2026, now: kickoff + 7 * 3600e3 });
	assert.equal(third.gamesWritten, 1);
	const grade3 = await sync.gradeFinalGames(db, kickoff + 7 * 3600e3);
	assert.equal(grade3.picksRead, 1);
	assert.equal(grade3.picksWritten, 1);
	const row = db._sqlite.prepare('SELECT result, points FROM picks').get();
	assert.equal(row.result, 'loss');
});

test('item 4: syncDue skips quiet runs, wakes for live/freeze/discovery', () => {
	const now = Date.UTC(2026, 11, 15, 12, 30); // Tue 12:30 UTC
	const base = { storedCount: 272, games: [], regComplete: false, playoffCount: 0 };
	assert.equal(sync.syncDue(base, now).due, false);
	assert.equal(sync.syncDue({ ...base, storedCount: 0 }, now).reason, 'empty');
	const live = { status: 'scheduled', kickoffAt: now + 10 * 60e3, seasonType: 2 };
	assert.equal(sync.syncDue({ ...base, games: [live] }, now).reason, 'live_window');
	const freeze = {
		status: 'scheduled', kickoffAt: now + 4 * 86400e3, seasonType: 3,
		spreadFrozenAt: null, freezeAt: now - 60e3,
	};
	assert.equal(sync.syncDue({ ...base, games: [freeze] }, now).reason, 'freeze_due');
	const discovery = { ...base, regComplete: true, playoffCount: 6 };
	assert.equal(sync.syncDue(discovery, Date.UTC(2027, 0, 5, 12, 2)).reason, 'playoff_discovery');
	assert.equal(sync.syncDue(discovery, Date.UTC(2027, 0, 5, 12, 30)).due, false);
	assert.equal(sync.syncDue(base, Date.UTC(2026, 11, 15, 17, 2)).reason, 'daily_refresh');
});
