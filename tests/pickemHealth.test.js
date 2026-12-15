// ============================================================
// Pick'em sync monitor (D-265): the grade endpoint's ?health=1 view
// (functions/_pickemSync.js healthProblems/getSyncHealth) and the Actions
// side that files the incident (tools/probe/pickem-health.cjs).
// Run: node --test tests/pickemHealth.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');
const monitor = require('../tools/probe/pickem-health.cjs');
const { decide } = require('../tools/probe/incident.cjs');

const ROOT = path.join(__dirname, '..');
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Tuesday 2026-12-15 18:00 UTC, inside the 2026 season.
const NOW = Date.UTC(2026, 11, 15, 18);

let sync, grade;
test.before(async () => {
	sync = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemSync.js')).href);
	grade = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', 'leagues', 'grade.js')).href);
});

function makeDb() {
	const sqlite = new DatabaseSync(':memory:');
	sqlite.exec('PRAGMA foreign_keys = ON');
	sqlite.exec('CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT, name TEXT)');
	sqlite.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0012_pickem_leagues.sql'), 'utf8'));
	const stats = { queries: 0, rowsWritten: 0 };
	function statement(sql, params = []) {
		return {
			bind: (...values) => statement(sql, values),
			async all() { stats.queries += 1; return { results: sqlite.prepare(sql).all(...params) }; },
			async first() { stats.queries += 1; return sqlite.prepare(sql).get(...params) ?? null; },
			async run() { stats.queries += 1; const info = sqlite.prepare(sql).run(...params); stats.rowsWritten += Number(info.changes); return { success: true }; },
		};
	}
	return {
		prepare: (sql) => statement(sql),
		async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; },
		_sqlite: sqlite,
		_stats: stats,
	};
}

function addGame(db, { id, kickoff, freeze = kickoff - 3 * DAY, spread = -3.5, frozenAt = null, home = null, away = null, status = 'scheduled', syncedAt = NOW - DAY, gradedAt = null, round = null }) {
	db._sqlite.prepare(`
		INSERT INTO pickem_games (id, season, season_type, week, round, home_team, away_team, kickoff_at,
			spread_home, freeze_at, spread_frozen_at, home_score, away_score, status, synced_at, graded_at)
		VALUES (?, 2026, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`).run(id, round ? 3 : 2, Number(id.slice(5, 7)), round, id.slice(-3).replace('_', ''), id.slice(8, 11).replace('_', ''),
		kickoff, spread, freeze, frozenAt, home, away, status, syncedAt, gradedAt);
}

function setState(db, { checkedAt = NOW - 20 * MIN, error = null, errorAt = null } = {}) {
	db._sqlite.prepare(`
		INSERT INTO pickem_sync_state (id, season, last_fetch_at, last_checked_at, last_error, last_error_at)
		VALUES (1, 2026, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET last_checked_at = excluded.last_checked_at,
			last_error = excluded.last_error, last_error_at = excluded.last_error_at
	`).run(checkedAt, checkedAt, error, errorAt);
}

function addPick(db, gameId, { result = null } = {}) {
	const s = db._sqlite;
	s.prepare("INSERT OR IGNORE INTO user (id) VALUES ('u1')").run();
	s.prepare("INSERT OR IGNORE INTO leagues (id, name, commissioner_id, settings, invite_code, season, created_at) VALUES ('L1', 'Test', 'u1', '{\"format\":\"straight\"}', 'ABC123', 2026, 0)").run();
	s.prepare("INSERT OR IGNORE INTO league_members (league_id, user_id, display_name, role, joined_at) VALUES ('L1', 'u1', 'Ann', 'commissioner', 0)").run();
	s.prepare('INSERT INTO picks (league_id, user_id, game_id, season, season_type, week, selection, created_at, updated_at, result) VALUES (?, ?, ?, 2026, 2, ?, ?, 0, 0, ?)')
		.run('L1', 'u1', gameId, Number(gameId.slice(5, 7)), 'home', result);
}

// A normal Tuesday: last week graded, this week's lines in, nothing late.
function healthyWeek(db) {
	setState(db);
	addGame(db, { id: '2026_15_KC_BUF', kickoff: NOW - 2 * DAY, frozenAt: NOW - 4 * DAY, home: 27, away: 20, status: 'final', syncedAt: NOW - 2 * DAY + 5 * HOUR, gradedAt: NOW - 2 * DAY + 5 * HOUR });
	addPick(db, '2026_15_KC_BUF', { result: 'win' });
	addGame(db, { id: '2026_16_DAL_PHI', kickoff: NOW + 5 * DAY, freeze: NOW + DAY });
}

const codes = (h) => h.problems.map((p) => p.code).sort();

test('a normal week is healthy, in four queries and no writes', async () => {
	const db = makeDb();
	healthyWeek(db);
	const h = await sync.getSyncHealth(db, NOW);
	assert.deepEqual(h.problems, []);
	assert.equal(h.healthy, true);
	assert.equal(h.season, 2026);
	assert.equal(h.games, 2);
	assert.equal(db._stats.queries, 4);
	assert.equal(db._stats.rowsWritten, 0);
});

test('sync_silent: no successful check for 3 hours, or ever this season', async () => {
	const db = makeDb();
	assert.ok(codes(await sync.getSyncHealth(db, NOW)).includes('sync_silent'));
	healthyWeek(db);
	setState(db, { checkedAt: NOW - 3 * HOUR + MIN });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
	setState(db, { checkedAt: NOW - 3 * HOUR });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), ['sync_silent']);
	// Last season's check does not count for this one.
	db._sqlite.prepare('UPDATE pickem_sync_state SET season = 2025, last_checked_at = ?').run(NOW);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), ['sync_silent']);
});

test('sync_error: an error that outlives 30 minutes, not a blip', async () => {
	const db = makeDb();
	healthyWeek(db);
	setState(db, { error: 'nflverse games.csv.gz: 503', errorAt: NOW - 29 * MIN });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
	setState(db, { error: 'nflverse games.csv.gz: 503', errorAt: NOW - 30 * MIN });
	const h = await sync.getSyncHealth(db, NOW);
	assert.deepEqual(codes(h), ['sync_error']);
	assert.match(h.problems[0].detail, /503/);
});

test('freeze_late vs no_line: a line past its freeze, or no line at all', async () => {
	const db = makeDb();
	healthyWeek(db);
	addGame(db, { id: '2026_16_NYG_WAS', kickoff: NOW + 4 * DAY, freeze: NOW - 29 * MIN });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
	addGame(db, { id: '2026_16_SF_SEA', kickoff: NOW + 4 * DAY, freeze: NOW - HOUR });
	addGame(db, { id: '2026_16_LV_DEN', kickoff: NOW + 4 * DAY, freeze: NOW - HOUR, spread: null });
	const h = await sync.getSyncHealth(db, NOW);
	assert.deepEqual(codes(h), ['freeze_late', 'no_line']);
	assert.match(h.problems.find((p) => p.code === 'freeze_late').detail, /2026_16_SF_SEA/);
	assert.match(h.problems.find((p) => p.code === 'no_line').detail, /2026_16_LV_DEN/);
	// After kickoff a missed freeze is moot (maintenance stamps it at kickoff).
	db._sqlite.prepare("UPDATE pickem_games SET kickoff_at = ? WHERE id IN ('2026_16_SF_SEA', '2026_16_LV_DEN')").run(NOW - MIN);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
});

test('one ingest clears a late freeze: the monitor and the sync agree', async () => {
	const db = makeDb();
	healthyWeek(db);
	addGame(db, { id: '2026_16_SF_SEA', kickoff: NOW + 4 * DAY, freeze: NOW - HOUR });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), ['freeze_late']);
	await sync.ingestSyncPayload(db, { season: 2026, games: [], unchanged: true, skipped: [] }, NOW);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
});

test('scores_late: kicked off 12 hours ago and still not final; old seasons are not chased', async () => {
	const db = makeDb();
	healthyWeek(db);
	addGame(db, { id: '2026_15_MIA_NYJ', kickoff: NOW - 12 * HOUR + MIN, frozenAt: NOW - 3 * DAY, status: 'live' });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
	db._sqlite.prepare("UPDATE pickem_games SET kickoff_at = ? WHERE id = '2026_15_MIA_NYJ'").run(NOW - 12 * HOUR);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), ['scores_late']);
	// A game with no score for 10 days (cancelled, say) stops alerting.
	db._sqlite.prepare("UPDATE pickem_games SET kickoff_at = ? WHERE id = '2026_15_MIA_NYJ'").run(NOW - 11 * DAY);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
});

test('grading_late: a final with ungraded picks, cleared by the next ingest', async () => {
	const db = makeDb();
	healthyWeek(db);
	addGame(db, { id: '2026_15_GB_CHI', kickoff: NOW - DAY, frozenAt: NOW - 3 * DAY, home: 17, away: 24, status: 'final', syncedAt: NOW - 25 * MIN });
	addPick(db, '2026_15_GB_CHI');
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), [], 'a fresh final gets one run to grade');
	db._sqlite.prepare("UPDATE pickem_games SET synced_at = ? WHERE id = '2026_15_GB_CHI'").run(NOW - 31 * MIN);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), ['grading_late']);
	await sync.ingestSyncPayload(db, { season: 2026, games: [], unchanged: true, skipped: [] }, NOW);
	assert.equal(db._sqlite.prepare("SELECT result FROM picks WHERE game_id = '2026_15_GB_CHI'").get().result, 'loss');
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
	// A corrected score (synced after grading) counts as ungraded again.
	db._sqlite.prepare("UPDATE pickem_games SET away_score = 10, synced_at = ? WHERE id = '2026_15_GB_CHI'").run(NOW - HOUR);
	db._sqlite.prepare("UPDATE pickem_games SET graded_at = ? WHERE id = '2026_15_GB_CHI'").run(NOW - 2 * HOUR);
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), ['grading_late']);
});

test('a final with no picks is never ungraded (graded_at stays null by design)', async () => {
	const db = makeDb();
	healthyWeek(db);
	addGame(db, { id: '2026_15_GB_CHI', kickoff: NOW - DAY, frozenAt: NOW - 3 * DAY, home: 17, away: 24, status: 'final', syncedAt: NOW - DAY });
	assert.deepEqual(codes(await sync.getSyncHealth(db, NOW)), []);
});

test('next_week_missing: Week 18 done for 48 hours, no Wild Card rows; silent after the Super Bowl', async () => {
	const db = makeDb();
	setState(db);
	const week18 = Date.UTC(2027, 0, 11, 1, 20); // Sun 2027-01-10 8:20pm ET
	addGame(db, { id: '2026_18_DET_GB', kickoff: week18, frozenAt: week18 - 3 * DAY, home: 20, away: 13, status: 'final', syncedAt: week18 + 5 * HOUR });
	const at = (t) => sync.getSyncHealth(db, t);
	setState(db, { checkedAt: week18 + 47 * HOUR });
	assert.deepEqual(codes(await at(week18 + 47 * HOUR + 50 * MIN)), []);
	setState(db, { checkedAt: week18 + 48 * HOUR });
	const h = await at(week18 + 48 * HOUR);
	assert.deepEqual(codes(h), ['next_week_missing']);
	// Rows arrive: healthy again.
	addGame(db, { id: '2026_19_LA_CAR', kickoff: week18 + 5 * DAY, freeze: week18 + 2.6 * DAY, round: 'WC' });
	assert.deepEqual(codes(await at(week18 + 48 * HOUR)), []);
	// After a final Super Bowl, an empty calendar is the offseason.
	db._sqlite.exec('DELETE FROM pickem_games');
	addGame(db, { id: '2026_22_SEA_NE', kickoff: week18 + 28 * DAY, frozenAt: week18 + 25 * DAY, home: 13, away: 29, status: 'final', syncedAt: week18 + 28 * DAY + 5 * HOUR, round: 'SB' });
	setState(db, { checkedAt: week18 + 40 * DAY });
	assert.deepEqual(codes(await at(week18 + 40 * DAY)), []);
});

// --- Endpoint ---

function ctx(db, url, secret) {
	return {
		env: { USER_DB: db, PICKEM_GRADE_SECRET: 's3cret' },
		request: new Request(url, { headers: secret ? { 'X-Pickem-Secret': secret } : {} }),
	};
}

test('GET ?health=1 is secret-gated and returns the health view; plain GET is unchanged', async () => {
	const db = makeDb();
	healthyWeek(db);
	const refused = await grade.onRequestGet(ctx(db, 'https://x/api/leagues/grade?health=1'));
	assert.equal(refused.status, 401);
	const health = await (await grade.onRequestGet(ctx(db, 'https://x/api/leagues/grade?health=1', 's3cret'))).json();
	assert.ok(Array.isArray(health.problems));
	assert.equal('dueReasons' in health, false);
	const status = await (await grade.onRequestGet(ctx(db, 'https://x/api/leagues/grade', 's3cret'))).json();
	assert.ok(Array.isArray(status.dueReasons));
	assert.equal('problems' in status, false);
});

// --- Monitor script ---

const reply = (status, body) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

test('monitor: a healthy answer is not failing; problems are', async () => {
	const ok = await monitor.check('https://x', 's', reply(200, { season: 2026, checkedAt: NOW, problems: [] }));
	assert.equal(ok.failing, false);
	const bad = await monitor.check('https://x', 's', reply(200, { season: 2026, checkedAt: NOW, problems: [{ code: 'freeze_late', detail: 'x' }] }));
	assert.equal(bad.failing, true);
	assert.equal(monitor.title(bad), "Pick'em sync: freeze_late");
});

test('monitor: an endpoint that cannot answer is itself an incident, with the reason', async () => {
	const unauthorized = await monitor.check('https://x', 's', reply(401, { error: 'unauthorized' }));
	assert.equal(unauthorized.failing, true);
	assert.equal(unauthorized.problems[0].code, 'endpoint_down');
	assert.match(unauthorized.problems[0].detail, /secret/);
	const html = await monitor.check('https://x', 's', reply(502, '<html>Bad gateway</html>'));
	assert.match(html.problems[0].detail, /HTTP 502/);
	const net = await monitor.check('https://x', 's', async () => { throw new Error('ECONNRESET'); });
	assert.match(net.problems[0].detail, /ECONNRESET/);
});

test('monitor: issue text mentions the owner only on a failing report and never prints the secret', async () => {
	const fetchSeen = [];
	const report = await monitor.check('https://x', 'TOPSECRET', async (url, init) => {
		fetchSeen.push({ url, init });
		return new Response(JSON.stringify({ season: 2026, checkedAt: NOW, problems: [{ code: 'sync_silent', detail: 'Last successful check 200 minutes ago.' }] }));
	});
	assert.equal(fetchSeen[0].url.includes('TOPSECRET'), false, 'secret goes in a header, never the URL');
	assert.equal(fetchSeen[0].init.headers['X-Pickem-Secret'], 'TOPSECRET');
	const body = monitor.markdown(report, 'owner');
	assert.match(body, /^@owner /);
	assert.match(body, /sync_silent/);
	assert.doesNotMatch(body, /TOPSECRET/);
	const recovered = monitor.markdown({ ...report, failing: false, problems: [] }, null);
	assert.doesNotMatch(recovered, /@/);
});

test('monitor: every code the endpoint can report has a where-to-look line', async () => {
	const src = fs.readFileSync(path.join(ROOT, 'functions', '_pickemSync.js'), 'utf8');
	const health = src.slice(src.indexOf('export function healthProblems'));
	const emitted = [...health.matchAll(/code: '([a-z_]+)'/g)].map((m) => m[1]);
	assert.ok(emitted.length >= 7);
	for (const code of [...emitted, 'endpoint_down']) assert.ok(monitor.WHAT_TO_DO[code], code);
});

test('monitor: open, remind, close follow the site probe incident rule', () => {
	const failing = { failing: true };
	assert.deepEqual(decide(failing, null), { action: 'open' });
	assert.deepEqual(decide({ failing: false }, { number: 7, lastActivityAt: new Date(NOW).toISOString() }, NOW), { action: 'close', number: 7 });
	assert.deepEqual(decide(failing, { number: 7, lastActivityAt: new Date(NOW - HOUR).toISOString() }, NOW), { action: 'none' });
});
