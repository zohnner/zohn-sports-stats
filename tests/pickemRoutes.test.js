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
let pickemSyncTool;

test.before(async () => {
	api = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemApi.js')).href);
	sync = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemSync.js')).href);
	core = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemCore.js')).href);
	pickemSyncTool = await import(pathToFileURL(path.join(ROOT, 'tools', 'pickem-sync.mjs')).href);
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

function seedLeague(db, { id = 'league1', commissioner = 'ann', settings = {}, season = 2026, inviteCode = 'CODE1234' } = {}) {
	db._sqlite.prepare(`
		INSERT INTO leagues (id, name, commissioner_id, sport, settings, invite_code, season, created_at)
		VALUES (?, 'Test League', ?, 'nfl', ?, ?, ?, 1000)
	`).run(id, commissioner, JSON.stringify(core.normalizeLeagueSettings(settings)), inviteCode, season);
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
		spreadHome: -3, spreadDetails: undefined, homeScore: null, awayScore: null, status: 'scheduled',
		syncedAt: 1000, gradedAt: null, espnId: null, freezeAt: null, spreadFrozenAt: 500,
		...game,
	};
	db._sqlite.prepare(`
		INSERT INTO pickem_games (
			id, espn_id, sport, season, season_type, week, round, home_team, away_team,
			home_name, away_name, kickoff_at, spread_home, spread_details,
			freeze_at, spread_frozen_at,
			home_score, away_score, status, source, synced_at, graded_at
		) VALUES (?, ?, 'nfl', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nflverse', ?, ?)
	`).run(
		g.id, g.espnId, g.season, g.seasonType, g.week, g.round, g.home, g.away,
		core.teamName(g.home), core.teamName(g.away), g.kickoffAt, g.spreadHome,
		g.spreadDetails ?? (g.spreadHome == null ? null : `${g.spreadHome < 0 ? g.home : g.away} -${Math.abs(g.spreadHome)}`),
		g.freezeAt, g.spreadFrozenAt,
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
	// Freeze sync first (Wed noon ET before the Sunday kickoff), then final.
	const freezeSync = await sync.applyGames(db, [{ ...parsed[0], homeScore: null, awayScore: null, status: 'scheduled' }],
		{ season: 2026, now: Date.UTC(2026, 11, 9, 18, 0) });
	assert.equal(freezeSync.gamesWritten, 1);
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

test('item 3: payload validation is the trust boundary', async () => {
	const now = Date.UTC(2026, 11, 13, 18, 0);
	const game = {
		id: '2026_15_BUF_KC', espnId: '401', seasonType: 2, week: 15, round: null,
		homeTeam: 'KC', awayTeam: 'BUF', kickoffAt: Date.UTC(2026, 11, 20, 18, 0),
		spreadHome: -3, homeScore: null, awayScore: null,
	};
	assert.equal(sync.validateSyncPayload({ season: 2026, games: [game] }, now).ok, true);
	// Payload-level problems still reject everything.
	const badPayloads = [
		[{ season: 2030, games: [] }, 'invalid_season'],
		[{ season: 2026, games: Array(91).fill(game) }, 'invalid_games'],
	];
	for (const [body, error] of badPayloads) {
		assert.equal(sync.validateSyncPayload(body, now).error, error, error);
	}
	// A bad game ROW is skipped and reported; the valid rows beside it
	// still apply (pre-wild-card fix: one unknown team must not block
	// every score in the file).
	const badRows = [
		[{ ...game, homeTeam: 'XXX' }, 'invalid_teams'],
		[{ ...game, spreadHome: -3.25 }, 'invalid_spread'],
		[{ ...game, spreadHome: -60 }, 'invalid_spread'],
		[{ ...game, homeScore: 27 }, 'invalid_scores'],
		[{ ...game, homeScore: 27, awayScore: 20 }, 'scores_before_kickoff'],
		[{ ...game, id: '2025_15_BUF_KC' }, 'invalid_game_id'],
		[{ ...game, seasonType: 3 }, 'invalid_round'],
	];
	for (const [row, error] of badRows) {
		const result = sync.validateSyncPayload({ season: 2026, games: [row] }, now);
		assert.equal(result.ok, true, error);
		assert.equal(result.games.length, 0, error);
		assert.deepEqual(result.skipped, [{ id: row.id, error }], error);
	}
	const dup = sync.validateSyncPayload({ season: 2026, games: [game, game] }, now);
	assert.equal(dup.games.length, 1);
	assert.deepEqual(dup.skipped, [{ id: game.id, error: 'duplicate_game' }]);
	// A payload status field is ignored; status derives server-side.
	const payload = sync.validateSyncPayload(
		{ season: 2026, games: [{ ...game, status: 'final' }] }, now);
	const db = makeDb();
	await sync.ingestSyncPayload(db, payload, now);
	assert.equal(db._sqlite.prepare('SELECT status FROM pickem_games').get().status, 'scheduled');
});

test('pre-wild-card: bad row skipped+reported, valid score in same payload saved', async () => {
	const db = makeDb();
	const kickoff = Date.UTC(2026, 11, 13, 18, 0);
	const good = {
		id: '2026_15_BUF_KC', espnId: null, seasonType: 2, week: 15, round: null,
		homeTeam: 'KC', awayTeam: 'BUF', kickoffAt: kickoff,
		spreadHome: -3, homeScore: null, awayScore: null,
	};
	const badRow = { ...good, id: '2026_15_XXX_KC', awayTeam: 'XXX' };
	const finalNow = kickoff + 5 * 3600e3;
	// Claude's repro: unknown team + a changed valid score in one file.
	const result = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e1',
		games: [badRow, { ...good, homeScore: 27, awayScore: 20 }],
	}, finalNow), finalNow);
	assert.equal(result.gamesReceived, 1);
	assert.equal(result.gamesSkipped, 1);
	assert.deepEqual(result.skipped, [{ id: '2026_15_XXX_KC', error: 'invalid_teams' }]);
	const stored = db._sqlite.prepare(
		'SELECT home_score, away_score, status FROM pickem_games WHERE id = ?',
	).get('2026_15_BUF_KC');
	assert.deepEqual({ ...stored }, { home_score: 27, away_score: 20, status: 'final' });
	// Reported in sync state, and visible on the status read.
	const state = db._sqlite.prepare('SELECT last_skipped FROM pickem_sync_state').get();
	assert.match(state.last_skipped, /1 skipped: 2026_15_XXX_KC invalid_teams/);
	assert.equal((await sync.getSyncStatus(db, finalNow)).lastSkipped, state.last_skipped);
	// Same bad row again inside the hour: no extra state write.
	db._stats.rowsWritten = 0;
	const again = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e1',
		games: [badRow, { ...good, homeScore: 27, awayScore: 20 }],
	}, finalNow + 600e3), finalNow + 600e3);
	assert.equal(again.gamesSkipped, 1);
	assert.equal(db._stats.rowsWritten, 0);
	// A clean payload clears the record.
	await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e2', games: [{ ...good, homeScore: 27, awayScore: 20 }],
	}, finalNow + 1200e3), finalNow + 1200e3);
	assert.equal(db._sqlite.prepare('SELECT last_skipped FROM pickem_sync_state').get().last_skipped, null);
});

test('pre-wild-card: payload cap is 90 games (D1 bound-parameter headroom)', () => {
	const now = Date.UTC(2026, 11, 13, 18, 0);
	const teams = ['KC', 'BUF', 'BAL', 'CIN', 'PIT', 'MIA', 'NYJ', 'NE', 'HOU', 'IND'];
	const games = [];
	for (let week = 1; week <= 9; week += 1) {
		for (let i = 0; i < 10; i += 1) {
			const home = teams[i];
			const away = teams[(i + 1) % teams.length];
			games.push({
				id: `2026_${String(week).padStart(2, '0')}_${away}_${home}`,
				espnId: null, seasonType: 2, week, round: null,
				homeTeam: home, awayTeam: away,
				kickoffAt: Date.UTC(2026, 8, 6 + week * 7, 18, 0),
				spreadHome: -3, homeScore: null, awayScore: null,
			});
		}
	}
	assert.equal(games.length, 90);
	const atCap = sync.validateSyncPayload({ season: 2026, games }, now);
	assert.equal(atCap.ok, true);
	assert.equal(atCap.games.length, 90);
	assert.equal(atCap.skipped.length, 0);
	const overCap = sync.validateSyncPayload(
		{ season: 2026, games: [...games, games[0]] }, now);
	assert.equal(overCap.ok, false);
	assert.equal(overCap.error, 'invalid_games');
	assert.equal(sync.MAX_PAYLOAD_GAMES, 90);
});

test('item 3: ingest writes only changes; no-change run writes 0 game/pick rows', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const kickoff = Date.UTC(2026, 11, 13, 18, 0);
	const game = {
		id: '2026_15_BUF_KC', espnId: null, seasonType: 2, week: 15, round: null,
		homeTeam: 'KC', awayTeam: 'BUF', kickoffAt: kickoff,
		spreadHome: -3, homeScore: null, awayScore: null,
	};
	// Freeze-time ingest (Wed noon ET Dec 9 17:00Z is before this Sunday
	// kickoff's freeze; use the freeze instant itself).
	const freezeNow = core.freezeAtMs(kickoff);
	const first = await sync.ingestSyncPayload(db,
		sync.validateSyncPayload({ season: 2026, games: [game], etag: 'e1' }, freezeNow), freezeNow);
	assert.equal(first.gamesWritten, 1);
	seedPick(db, 'league1', 'ann', '2026_15_BUF_KC', 'home', 10, null, null);
	const finalNow = kickoff + 5 * 3600e3;
	const graded = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e2',
		games: [{ ...game, homeScore: 27, awayScore: 20 }],
	}, finalNow), finalNow);
	assert.equal(graded.grading.picksWritten, 1);
	// No-change run, same payload again 30 minutes later: 0 rows written
	// total (state write throttled inside the hour, maintenance settled).
	db._stats.rowsWritten = 0;
	const again = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e2',
		games: [{ ...game, homeScore: 27, awayScore: 20 }],
	}, finalNow + 1800e3), finalNow + 1800e3);
	assert.equal(again.gamesWritten, 0);
	assert.equal(again.grading.picksWritten, 0);
	assert.equal(db._stats.rowsWritten, 0);
	// Unchanged-file check with no games: also zero writes inside the hour.
	const check = await sync.ingestSyncPayload(db, sync.validateSyncPayload(
		{ season: 2026, games: [], unchanged: true, etag: 'e2' }, finalNow + 1900e3), finalNow + 1900e3);
	assert.equal(check.rowsWritten, 0);
});

test('item 3: sync status reports validators and due clock work', async () => {
	const db = makeDb();
	const now = Date.UTC(2026, 11, 15, 12, 0);
	const empty = await sync.getSyncStatus(db, now);
	assert.equal(empty.season, 2026);
	assert.ok(empty.dueReasons.includes('empty'));
	assert.ok(empty.dueReasons.includes('stale_check'));
	seedGame(db, {
		id: 'g1', kickoffAt: now + 4 * 86400e3, spreadFrozenAt: null,
		freezeAt: now - 60e3, spreadHome: -3,
	});
	const due = await sync.getSyncStatus(db, now);
	assert.ok(due.dueReasons.includes('freeze_due'));
});

test('item 3: payload selection is current + next week plus recent finals', async () => {
	const now = Date.UTC(2027, 0, 16, 18, 0); // Wild Card Saturday, before kickoff
	const mk = (id, seasonType, week, round, kickoffAt) => ({
		id, espnId: null, seasonType, week, round, homeTeam: 'KC', awayTeam: 'BUF',
		kickoffAt, spreadHome: -3, homeScore: null, awayScore: null,
	});
	const games = [
		mk('reg18', 2, 18, null, Date.UTC(2027, 0, 10, 18)),
		mk('wc', 3, 19, 'WC', Date.UTC(2027, 0, 16, 21)),
		mk('div', 3, 20, 'DIV', Date.UTC(2027, 0, 23, 21)),
		mk('con', 3, 21, 'CON', Date.UTC(2027, 0, 31, 20)),
		mk('sb', 3, 22, 'SB', Date.UTC(2027, 1, 14, 23)),
	];
	const selected = pickemSyncTool.selectPayloadGames(games, now).map((g) => g.id);
	// WC (current) + DIV (next); reg18 is a recent final inside 10 days.
	assert.deepEqual(selected.sort(), ['div', 'reg18', 'wc']);
});

test('freeze: Wednesday noon ET, early-kickoff fallback, DST both sides', () => {
	// Sunday Jan 17 2027 18:30 ET (EST) Wild Card -> Wed Jan 13 12:00 ET = 17:00Z.
	assert.equal(core.freezeAtMs(Date.UTC(2027, 0, 17, 23, 30)), Date.UTC(2027, 0, 13, 17, 0));
	// Thursday Sep 10 2026 20:15 ET (EDT) -> Wed Sep 9 12:00 ET = 16:00Z.
	assert.equal(core.freezeAtMs(Date.UTC(2026, 8, 11, 0, 15)), Date.UTC(2026, 8, 9, 16, 0));
	// Wednesday kickoff 13:00 ET (Dec 24, 2025) -> freeze 24h before (Tue 13:00 ET).
	assert.equal(core.freezeAtMs(Date.UTC(2025, 11, 24, 18, 0)), Date.UTC(2025, 11, 23, 18, 0));
	// Monday night -> the Wednesday before, not after.
	assert.equal(core.freezeAtMs(Date.UTC(2026, 11, 15, 1, 15)), Date.UTC(2026, 11, 9, 17, 0));
});

test('freeze: provisional moves, frozen locks, missed sync, no line', async () => {
	const db = makeDb();
	const kickoff = Date.UTC(2027, 0, 17, 23, 30); // Sun WC
	const freeze = Date.UTC(2027, 0, 13, 17, 0);
	const game = (spreadHome, extra = {}) => ({
		id: 'wc1', espnId: null, season: 2026, seasonType: 3, week: 19, round: 'WC',
		homeTeam: 'KC', awayTeam: 'BUF', homeName: 'KC', awayName: 'BUF',
		kickoffAt: kickoff, spreadHome, spreadDetails: null, freezeAt: freeze,
		homeScore: null, awayScore: null, status: 'scheduled', ...extra,
	});
	const stored = () => db._sqlite.prepare('SELECT spread_home, spread_frozen_at FROM pickem_games WHERE id = ?').get('wc1');
	// Before freeze: provisional updates with the market.
	await sync.applyGames(db, [game(-3)], { season: 2026, now: freeze - 86400e3 });
	assert.deepEqual({ ...stored() }, { spread_home: -3, spread_frozen_at: null });
	await sync.applyGames(db, [game(-4.5)], { season: 2026, now: freeze - 3600e3 });
	assert.equal(stored().spread_home, -4.5);
	// First sync at/after freeze locks the line then current.
	await sync.applyGames(db, [game(-5)], { season: 2026, now: freeze + 300e3 });
	assert.deepEqual({ ...stored() }, { spread_home: -5, spread_frozen_at: freeze + 300e3 });
	// After freeze: market moves, stored line does not.
	const after = await sync.applyGames(db, [game(-7)], { season: 2026, now: freeze + 86400e3 });
	assert.equal(after.gamesWritten, 0);
	assert.equal(stored().spread_home, -5);

	// Missed sync through kickoff: last provisional freezes retroactively.
	const db2 = makeDb();
	await sync.applyGames(db2, [game(-3)], { season: 2026, now: freeze - 3600e3 });
	await sync.applyGames(db2, [game(-9, { homeScore: 27, awayScore: 20, status: 'final' })],
		{ season: 2026, now: kickoff + 5 * 3600e3 });
	const row2 = db2._sqlite.prepare('SELECT spread_home, spread_frozen_at FROM pickem_games').get();
	assert.deepEqual({ ...row2 }, { spread_home: -3, spread_frozen_at: kickoff });

	// No line ever: nothing adopted after kickoff, ATS stays ungraded.
	const db3 = makeDb();
	await sync.applyGames(db3, [game(null)], { season: 2026, now: freeze - 3600e3 });
	await sync.applyGames(db3, [game(-3, { homeScore: 27, awayScore: 20, status: 'final' })],
		{ season: 2026, now: kickoff + 5 * 3600e3 });
	const row3 = db3._sqlite.prepare('SELECT spread_home, spread_frozen_at FROM pickem_games').get();
	assert.deepEqual({ ...row3 }, { spread_home: null, spread_frozen_at: null });
});

test('item 9: ATS picks blocked until frozen, straight-up allowed', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'full', mode: 'ats' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const kickoff = Date.UTC(2026, 11, 20, 18, 0);
	seedGame(db, { id: 'g1', kickoffAt: kickoff, spreadFrozenAt: null, freezeAt: kickoff - 4 * 86400e3 });
	const league = await api.getMembership(db, 'league1', 'ann');
	const blocked = await api.submitPicks(db, league, 'ann', {
		picks: [{ gameId: 'g1', selection: 'home', confidence: 1 }],
	}, kickoff - 5 * 86400e3);
	assert.equal(blocked.status, 409);
	assert.equal(blocked.body.error, 'spread_not_frozen');
	// Straight-up league: same game, pick accepted pre-freeze.
	seedLeague(db, { id: 'league2', inviteCode: 'CODE5678', settings: { scope: 'full', mode: 'su', confidence: false } });
	seedMember(db, 'league2', 'ann', 'Ann', 'commissioner');
	const league2 = await api.getMembership(db, 'league2', 'ann');
	const ok = await api.submitPicks(db, league2, 'ann', {
		picks: [{ gameId: 'g1', selection: 'home', confidence: null }],
	}, kickoff - 5 * 86400e3);
	assert.equal(ok.status, 200);
});

test('item 12: removal keeps picks, regenerates code, blocks old code', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedUser(db, 'bob');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const joined = await api.joinLeague(db, 'bob', { inviteCode: 'CODE1234', displayName: 'Bob' });
	assert.equal(joined.status, 201);
	seedGame(db, { id: 'g1', status: 'final', homeScore: 27, awayScore: 20 });
	seedPick(db, 'league1', 'bob', 'g1', 'home', 10, 'win', 10);

	const asAnn = await api.getMembership(db, 'league1', 'ann');
	const asBob = await api.getMembership(db, 'league1', 'bob');
	// Non-commissioner cannot remove; commissioner cannot remove self.
	assert.equal((await api.removeMember(db, asBob, 'bob', 'ann')).status, 403);
	assert.equal((await api.removeMember(db, asAnn, 'ann', 'ann')).body.error,
		'commissioner_cannot_remove_self');

	const removed = await api.removeMember(db, asAnn, 'ann', 'bob', 2000);
	assert.equal(removed.status, 200);
	assert.notEqual(removed.body.inviteCode, 'CODE1234');
	// Picks and audit survive; membership/standings no longer include Bob.
	assert.equal(db._sqlite.prepare('SELECT COUNT(*) AS n FROM picks').get().n, 1);
	assert.equal(db._sqlite.prepare(
		"SELECT COUNT(*) AS n FROM pick_audit WHERE action = 'member_removed'").get().n, 1);
	assert.equal(await api.getMembership(db, 'league1', 'bob'), null);
	const standings = await api.getStandings(db, 'league1', { season: 2026 });
	assert.deepEqual(standings.map((row) => row.userId), ['ann']);
	// Old code is dead; new code rejoins with picks intact.
	assert.equal((await api.joinLeague(db, 'bob', { inviteCode: 'CODE1234', displayName: 'Bob' })).status, 404);
	const rejoined = await api.joinLeague(db, 'bob', {
		inviteCode: removed.body.inviteCode, displayName: 'Bob',
	});
	assert.equal(rejoined.status, 201);
	const standings2 = await api.getStandings(db, 'league1', { season: 2026 });
	assert.equal(standings2.find((row) => row.userId === 'bob').points, 10);
});

test('item 8: duplicate display names rejected, freed by removal', async () => {
	const db = makeDb();
	seedUser(db, 'ann');
	seedUser(db, 'bob');
	seedUser(db, 'cat');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Bob', 'commissioner');
	const dup = await api.joinLeague(db, 'bob', { inviteCode: 'CODE1234', displayName: 'bob' });
	assert.equal(dup.status, 409);
	assert.equal(dup.body.error, 'display_name_taken');
	const ok = await api.joinLeague(db, 'bob', { inviteCode: 'CODE1234', displayName: 'Bobby' });
	assert.equal(ok.status, 201);
	// Unique index backs the check at write time.
	assert.throws(() => seedMember(db, 'league1', 'cat', 'BOBBY'), /UNIQUE/);
});

test('round-3 item 1: post-season sync cannot erase frozen spreads or points', async () => {
	// Exact review repro: all games final, >48h since last kickoff, file
	// changed, sync. Round 2 wrote 277 rows, zeroed 16 frozen spreads and
	// nulled Ann's 31 points.
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const kickoff = Date.UTC(2026, 11, 13, 18, 0);
	const teams = ['KC', 'BUF', 'BAL', 'CIN', 'DAL', 'PHI', 'SF', 'GB',
		'DET', 'MIN', 'MIA', 'NYJ', 'PIT', 'CLE', 'HOU', 'IND'];
	const games = [];
	for (let i = 0; i < 16; i += 1) {
		const home = teams[i];
		const away = teams[(i + 1) % 16];
		const id = `2026_15_${away}_${home}`;
		seedGame(db, {
			id, home, away, week: 15, kickoffAt: kickoff, status: 'final',
			homeScore: 27, awayScore: 20, spreadHome: -3, spreadFrozenAt: kickoff - 4 * 86400e3,
			syncedAt: kickoff + 5 * 3600e3, gradedAt: kickoff + 5 * 3600e3,
		});
		seedPick(db, 'league1', 'ann', id, 'home', i + 1, 'win', i + 1);
		games.push({
			id, espnId: null, seasonType: 2, week: 15, round: null,
			homeTeam: home, awayTeam: away, kickoffAt: kickoff,
			// Changed file: lines gone/moved after the fact.
			spreadHome: i % 2 ? null : -10, homeScore: 27, awayScore: 20,
		});
	}
	const now = kickoff + 72 * 3600e3;
	const result = await sync.ingestSyncPayload(db,
		sync.validateSyncPayload({ season: 2026, games, etag: 'changed' }, now), now);
	assert.equal(result.gamesWritten, 0, 'no game row rewritten');
	assert.equal(result.grading.picksWritten, 0, 'no pick rewritten');
	const spreads = db._sqlite.prepare(
		'SELECT COUNT(*) AS n FROM pickem_games WHERE spread_home = -3 AND spread_frozen_at IS NOT NULL').get();
	assert.equal(spreads.n, 16, 'all frozen spreads intact');
	const points = db._sqlite.prepare('SELECT SUM(points) AS total FROM picks').get();
	assert.equal(points.total, 136, 'points intact');
	// Empty-database detection is by season rows, not by relevant rows: a
	// genuinely new game still inserts when only old finals are stored.
	const added = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'changed2',
		games: [{
			id: '2026_19_BUF_KC', espnId: null, seasonType: 3, week: 19, round: 'WC',
			homeTeam: 'KC', awayTeam: 'BUF', kickoffAt: Date.UTC(2027, 0, 16, 21, 0),
			spreadHome: -3, homeScore: null, awayScore: null,
		}],
	}, now), now);
	assert.equal(added.gamesWritten, 1);
});

test('round-3 item 2: freeze and final run on an unchanged file', async () => {
	// Review repro 1: freeze due Wednesday noon ET, file unchanged, still
	// unfrozen Thursday 3pm ET so ATS picks were blocked.
	const db = makeDb();
	seedUser(db, 'ann');
	seedLeague(db, { settings: { scope: 'playoffs', mode: 'ats' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner');
	const kickoff = Date.UTC(2027, 0, 17, 23, 30); // Sun Jan 17 18:30 ET
	const freeze = Date.UTC(2027, 0, 13, 17, 0); // Wed Jan 13 noon ET
	seedGame(db, {
		id: '2026_19_BUF_KC', seasonType: 3, week: 19, round: 'WC',
		kickoffAt: kickoff, spreadHome: -3, spreadFrozenAt: null, freezeAt: freeze,
	});
	const thu3pmEt = Date.UTC(2027, 0, 14, 20, 0);
	const status = await sync.getSyncStatus(db, thu3pmEt);
	assert.ok(status.dueReasons.includes('freeze_due'), 'workflow is told clock work is due');
	const check = await sync.ingestSyncPayload(db, sync.validateSyncPayload(
		{ season: 2026, games: [], unchanged: true, etag: 'same' }, thu3pmEt), thu3pmEt);
	assert.equal(check.maintenance.frozen, 1);
	const row = db._sqlite.prepare(
		'SELECT spread_home, spread_frozen_at FROM pickem_games').get();
	assert.deepEqual({ ...row }, { spread_home: -3, spread_frozen_at: thu3pmEt });
	// ATS pick now accepted.
	const league = await api.getMembership(db, 'league1', 'ann');
	const pick = await api.submitPicks(db, league, 'ann', {
		picks: [{ gameId: '2026_19_BUF_KC', selection: 'home', confidence: 1 }],
	}, thu3pmEt);
	assert.equal(pick.status, 200);

	// Review repro 2: score posted 3h15 after kickoff, file unchanged,
	// still "live" and ungraded the next morning. Super Bowl shape: no
	// later game forces a file change.
	const db2 = makeDb();
	seedUser(db2, 'ann');
	seedLeague(db2, { settings: { scope: 'playoffs', mode: 'ats' } });
	seedMember(db2, 'league1', 'ann', 'Ann', 'commissioner');
	const sbKickoff = Date.UTC(2027, 1, 14, 23, 30);
	seedGame(db2, {
		id: '2026_22_BUF_KC', seasonType: 3, week: 22, round: 'SB',
		kickoffAt: sbKickoff, status: 'live', homeScore: 27, awayScore: 20,
		spreadHome: -3, spreadFrozenAt: sbKickoff - 4 * 86400e3,
		syncedAt: sbKickoff + 3.25 * 3600e3,
	});
	seedPick(db2, 'league1', 'ann', '2026_22_BUF_KC', 'home', 1, null, null);
	const nextMorning = sbKickoff + 14 * 3600e3;
	const status2 = await sync.getSyncStatus(db2, nextMorning);
	assert.ok(status2.dueReasons.includes('pending_final'));
	const check2 = await sync.ingestSyncPayload(db2, sync.validateSyncPayload(
		{ season: 2026, games: [], unchanged: true, etag: 'same' }, nextMorning), nextMorning);
	assert.equal(check2.maintenance.finalized, 1);
	assert.equal(db2._sqlite.prepare('SELECT status FROM pickem_games').get().status, 'final');
	const pickRow = db2._sqlite.prepare('SELECT result, points FROM picks').get();
	// SB confidence 1 x8 multiplier.
	assert.deepEqual({ ...pickRow }, { result: 'win', points: 8 });
	// And with the file changed, the same transitions happen via applyGames.
	const db3 = makeDb();
	seedGame(db3, {
		id: '2026_22_BUF_KC', seasonType: 3, week: 22, round: 'SB',
		kickoffAt: sbKickoff, status: 'live', homeScore: 27, awayScore: 20,
		spreadHome: -3, spreadFrozenAt: sbKickoff - 4 * 86400e3,
		syncedAt: sbKickoff + 3.25 * 3600e3,
	});
	const changed = await sync.ingestSyncPayload(db3, sync.validateSyncPayload({
		season: 2026, etag: 'new',
		games: [{
			id: '2026_22_BUF_KC', espnId: null, seasonType: 3, week: 22, round: 'SB',
			homeTeam: 'KC', awayTeam: 'BUF', kickoffAt: sbKickoff,
			spreadHome: -3, homeScore: 27, awayScore: 20,
		}],
	}, nextMorning), nextMorning);
	assert.equal(db3._sqlite.prepare('SELECT status FROM pickem_games').get().status, 'final');
	assert.ok(changed.gamesWritten + changed.maintenance.gamesWritten >= 1);
});

test('round-3 item 4: deleted commissioner never hands league to a removed member', async () => {
	// Review repro: remove Bob, delete Ann. Bob became commissioner while
	// still removed and Cat, an active member, was passed over.
	const db = makeDb();
	for (const id of ['ann', 'bob', 'cat']) seedUser(db, id);
	seedLeague(db, { settings: { scope: 'full' } });
	seedMember(db, 'league1', 'ann', 'Ann', 'commissioner', 1000);
	seedMember(db, 'league1', 'bob', 'Bob', 'member', 2000);
	seedMember(db, 'league1', 'cat', 'Cat', 'member', 3000);
	const asAnn = await api.getMembership(db, 'league1', 'ann');
	assert.equal((await api.removeMember(db, asAnn, 'ann', 'bob', 4000)).status, 200);
	await api.transferCommissionership(db, 'ann');
	const league = db._sqlite.prepare('SELECT commissioner_id FROM leagues').get();
	assert.equal(league.commissioner_id, 'cat');
	assert.equal(db._sqlite.prepare(
		"SELECT role FROM league_members WHERE user_id = 'cat'").get().role, 'commissioner');
	assert.equal(db._sqlite.prepare(
		"SELECT role FROM league_members WHERE user_id = 'bob'").get().role, 'member');

	// No active member remains: the league deletes with the account.
	const db2 = makeDb();
	seedUser(db2, 'ann');
	seedUser(db2, 'bob');
	seedLeague(db2, { settings: { scope: 'full' } });
	seedMember(db2, 'league1', 'ann', 'Ann', 'commissioner', 1000);
	seedMember(db2, 'league1', 'bob', 'Bob', 'member', 2000);
	const asAnn2 = await api.getMembership(db2, 'league1', 'ann');
	await api.removeMember(db2, asAnn2, 'ann', 'bob', 4000);
	await api.transferCommissionership(db2, 'ann');
	assert.equal(db2._sqlite.prepare('SELECT COUNT(*) AS n FROM leagues').get().n, 0);
});

test('free-tier targets: no-change run and 49-member one-game grade', async () => {
	// Zohn's decision targets: no-change sync writes 0 rows to game/pick
	// tables; report rows read/written grading one game with 49 members.
	const db = makeDb();
	seedUser(db, 'u0');
	seedLeague(db, { commissioner: 'u0', settings: { scope: 'full' } });
	for (let i = 0; i < 49; i += 1) {
		if (i > 0) seedUser(db, `u${i}`);
		seedMember(db, 'league1', `u${i}`, `Member ${i}`, i === 0 ? 'commissioner' : 'member', 1000 + i);
	}
	const kickoff = Date.UTC(2026, 11, 13, 18, 0);
	const game = {
		id: '2026_15_BUF_KC', espnId: null, seasonType: 2, week: 15, round: null,
		homeTeam: 'KC', awayTeam: 'BUF', kickoffAt: kickoff,
		spreadHome: -3, homeScore: null, awayScore: null,
	};
	const freezeNow = core.freezeAtMs(kickoff);
	await sync.ingestSyncPayload(db, sync.validateSyncPayload(
		{ season: 2026, games: [game], etag: 'e1' }, freezeNow), freezeNow);
	for (let i = 0; i < 49; i += 1) {
		seedPick(db, 'league1', `u${i}`, '2026_15_BUF_KC', i % 2 ? 'away' : 'home', 10, null, null);
	}
	const finalNow = kickoff + 5 * 3600e3;
	db._stats.rowsRead = 0;
	db._stats.rowsWritten = 0;
	const graded = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e2', games: [{ ...game, homeScore: 27, awayScore: 20 }],
	}, finalNow), finalNow);
	// 1 game row + 49 pick rows + 1 graded_at stamp + 1 sync-state row.
	assert.equal(graded.rowsWritten, 52);
	assert.equal(graded.grading.picksRead, 49);
	assert.equal(db._stats.rowsWritten, 52);
	// No-change re-send 30 minutes later: zero rows written anywhere.
	db._stats.rowsRead = 0;
	db._stats.rowsWritten = 0;
	const again = await sync.ingestSyncPayload(db, sync.validateSyncPayload({
		season: 2026, etag: 'e2', games: [{ ...game, homeScore: 27, awayScore: 20 }],
	}, finalNow + 1800e3), finalNow + 1800e3);
	assert.equal(again.rowsWritten, 0);
	assert.equal(db._stats.rowsWritten, 0);
	// Rows returned (not scanned; D1 scan accounting is item 10, deferred):
	// state 1 + stored game 1 + maintenance 0 + picks 0.
	assert.equal(again.rowsRead, 2);
});
