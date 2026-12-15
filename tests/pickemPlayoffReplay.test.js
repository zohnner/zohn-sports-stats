// ============================================================
// Pick'em playoff replay (D-248 launch check). Replays the real 2025 NFL
// postseason (tests/fixtures/nflverse-2025-postseason.json, nflverse CC-BY
// 4.0) through the production sync, freeze, lock, grading and standings
// code against SQLite with migration 0012, on a simulated clock stepped
// every 10 minutes from 2026-01-01 to 2026-02-10 — the same cadence as the
// heat-trigger dispatch.
//
// The source file is simulated as nflverse publishes it: a playoff game's
// row appears only once its matchup is set (no placeholder rows; checked
// against the live file 2026-12-15, which has no 2026 postseason rows
// before Week 18), its line moves before the Wednesday freeze, one line
// arrives late, and scores appear after the game. Expected results are
// computed here, independently, from the final rows.
// Run: node --test tests/pickemPlayoffReplay.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'nflverse-2025-postseason.json'), 'utf8'));
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TICK = 10 * MIN;
const START = Date.UTC(2026, 0, 1);
const END = Date.UTC(2026, 1, 10);
let PUBLISH_LAG = 6 * HOUR;      // matchup set -> row in nflverse (varied per run)
const SCORE_LAG = 3 * HOUR + 20 * MIN;
const LATE_LINE_GAME = '2025_20_SF_SEA';
const ROUND_OF = { WC: 19, DIV: 20, CON: 21, SB: 22 };

let api, sync, core, tool;

function makeDb() {
	const sqlite = new DatabaseSync(':memory:');
	sqlite.exec('PRAGMA foreign_keys = ON');
	sqlite.exec('CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT, name TEXT)');
	sqlite.exec(fs.readFileSync(path.join(ROOT, 'migrations', '0012_pickem_leagues.sql'), 'utf8'));
	// queries counts the way D1's per-invocation limit does: a db.batch() is
	// one query however many statements it holds (developers.cloudflare.com/
	// d1/platform/limits, checked 2026-12-15); a lone statement is one.
	const stats = { rowsWritten: 0, rowsRead: 0, statements: 0, queries: 0 };
	let inBatch = false;
	const cache = new Map();
	const prep = (sql) => { let st = cache.get(sql); if (!st) { st = sqlite.prepare(sql); cache.set(sql, st); } return st; };
	function statement(sql, params = []) {
		return {
			bind: (...values) => statement(sql, values),
			async all() { stats.statements += 1; if (!inBatch) stats.queries += 1; const results = prep(sql).all(...params); stats.rowsRead += results.length; return { results }; },
			async first() { stats.statements += 1; if (!inBatch) stats.queries += 1; const row = prep(sql).get(...params) ?? null; if (row) stats.rowsRead += 1; return row; },
			async run() { stats.statements += 1; if (!inBatch) stats.queries += 1; const info = prep(sql).run(...params); stats.rowsWritten += Number(info.changes || 0); return { success: true, meta: { changes: Number(info.changes || 0) } }; },
		};
	}
	return {
		prepare: (sql) => statement(sql),
		async batch(statements) {
			stats.queries += 1;
			inBatch = true;
			sqlite.exec('BEGIN');
			try { const out = []; for (const s of statements) out.push(await s.run()); sqlite.exec('COMMIT'); return out; }
			catch (error) { sqlite.exec('ROLLBACK'); throw error; }
			finally { inBatch = false; }
		},
		_sqlite: sqlite,
		_stats: stats,
	};
}

// --- The simulated source -------------------------------------------------

// Kickoff and freeze times never change; Intl date math per tick was most of the runtime.
const TIMES = new Map();
function timesOf(row) {
	let t = TIMES.get(row.game_id);
	if (!t) {
		const kickoff = core.easternKickoffMs(row.gameday, row.gametime);
		t = { kickoff, freeze: core.freezeAtMs(kickoff) };
		TIMES.set(row.game_id, t);
	}
	return t;
}
const kickoffOf = (row) => timesOf(row).kickoff;
const roundRows = (week) => FIXTURE.rows.filter((r) => Number(r.week) === week);
const lastKickoff = (week) => Math.max(...roundRows(week).map(kickoffOf));

function publishAt(row) {
	const week = Number(row.week);
	if (week === 18) return 0;
	return lastKickoff(week - 1) + 4 * HOUR + PUBLISH_LAG;
}

// What games.csv held at `now`, as parsed row objects.
function visibleRows(now) {
	const out = [];
	for (const row of FIXTURE.rows) {
		if (now < publishAt(row)) continue;
		const { kickoff, freeze } = timesOf(row);
		let spread = row.spread_line;
		if (row.game_id === LATE_LINE_GAME) {
			spread = now >= freeze + 20 * HOUR ? row.spread_line : '';
		} else if (Number(row.week) >= 19 && now < freeze - 2 * HOUR) {
			spread = String(Number(row.spread_line) + 1); // provisional line that moves
		}
		const scored = now >= kickoff + SCORE_LAG;
		out.push({
			...row,
			spread_line: spread,
			home_score: scored ? row.home_score : '',
			away_score: scored ? row.away_score : '',
		});
	}
	return out;
}

// --- Independent expectations ----------------------------------------------

const finalRow = (id) => FIXTURE.rows.find((r) => r.game_id === id);
function expectedOutcome(gameId, mode, selection, confidence, confidenceOn) {
	const r = finalRow(gameId);
	const home = Number(r.home_score), away = Number(r.away_score);
	const margin = mode === 'ats' ? home - Number(r.spread_line) - away : home - away;
	if (margin === 0) return { result: 'push', points: 0 };
	const won = (margin > 0 ? 'home' : 'away') === selection;
	const mult = { WC: 1, DIV: 2, CON: 4, SB: 8 }[r.game_type];
	return { result: won ? 'win' : 'loss', points: won ? (confidenceOn ? confidence : 1) * mult : 0 };
}

// --- Members and their pick strategies ---------------------------------------

const LEAGUES = [
	{ id: 'ats', settings: { mode: 'ats', confidence: true }, members: ['ann', 'bob', 'cat', 'dan'] },
	{ id: 'su', settings: { mode: 'su', confidence: false }, members: ['ann', 'eve', 'fay'] },
];
// A third, larger league measures per-run query volume at a plausible
// launch size (one commissioner's group chat).
const SCALE_MEMBERS = Array.from({ length: 24 }, (_, i) => `m${String(i).padStart(2, '0')}`);
LEAGUES.push({ id: 'big', settings: { mode: 'ats', confidence: true }, members: SCALE_MEMBERS });

function sheetFor(userId, league, games) {
	const byKick = [...games].sort((a, b) => a.kickoff_at - b.kickoff_at || a.id.localeCompare(b.id));
	const n = byKick.length;
	const conf = league.settings.confidence;
	if (userId === 'dan' && byKick[0].round === 'WC') return null; // skips Wild Card entirely
	return byKick.map((g, i) => {
		let selection;
		if (userId === 'ann' || userId === 'eve') selection = 'home';
		else if (userId === 'bob' || userId === 'fay') selection = g.spread_home != null && g.spread_home < 0 ? 'home' : 'away';
		else if (userId === 'cat' || userId === 'dan') selection = 'away';
		else selection = (Number(userId.slice(1)) + i) % 2 ? 'home' : 'away';
		const confidence = !conf ? null : userId === 'bob' ? n - i : (i + Number(userId.replace(/\D/g, '') || 0)) % n + 1;
		return { gameId: g.id, selection, confidence };
	});
}

// --- The replay --------------------------------------------------------------

function newReport() { return { ingests: 0, maxQueries: 0, maxStatements: 0, maxStatementsAt: null, writesByDay: new Map(), events: [] }; }
let report;

async function run({ outages = [], publishLag = 6 * HOUR } = {}) {
	PUBLISH_LAG = publishLag;
	report = newReport();
	const db = makeDb();
	for (const lg of LEAGUES) for (const u of lg.members) {
		db._sqlite.prepare('INSERT OR IGNORE INTO user (id, email, name) VALUES (?, ?, ?)').run(u, `${u}@example.com`, u);
	}
	const leagueRow = {};
	for (const lg of LEAGUES) {
		const created = await api.createLeague(db, lg.members[0], {
			name: `Replay ${lg.id}`, displayName: lg.members[0], season: 2025, settings: lg.settings,
		}, START);
		assert.equal(created.status, 201, `create ${lg.id}: ${JSON.stringify(created.body)}`);
		lg.leagueId = created.body.league.id;
		for (const u of lg.members.slice(1)) {
			const joined = await api.joinLeague(db, u, { inviteCode: created.body.league.inviteCode, displayName: u }, START);
			assert.ok([200, 201].includes(joined.status), `join ${u}: ${JSON.stringify(joined.body)}`);
		}
		leagueRow[lg.id] = await api.getMembership(db, lg.leagueId, lg.members[0]);
	}

	const submitted = new Set();
	let etag = null;
	const realNow = Date.now;
	try {
		for (let now = START; now <= END; now += TICK) {
			// The Actions step (tools/pickem-sync.mjs main), with its own pure selector.
			// During an outage no workflow runs; members can still pick (pages read D1).
			const down = outages.some(([from, to]) => now >= from && now < to);
			if (!down) {
			const status = await sync.getSyncStatus(db, now);
			assert.equal(status.season, 2025);
			const rows = visibleRows(now);
			const fileTag = JSON.stringify(rows);
			let body = null;
			if (status.etag === fileTag || (etag === fileTag && status.etag != null)) {
				if (status.due) body = { season: 2025, games: [], unchanged: true, etag: status.etag, lastModified: null };
			} else {
				const games = tool.selectPayloadGames(core.parseNflverseGames(rows, now), now);
				body = { season: 2025, games, unchanged: false, etag: fileTag.length > 200 ? `"${hash(fileTag)}"` : fileTag, lastModified: null };
				etag = fileTag;
			}
			if (body) {
				if (!body.unchanged) etag = fileTag;
				const payload = sync.validateSyncPayload(body, now);
				assert.ok(payload.ok, `payload rejected at ${new Date(now).toISOString()}: ${payload.error}`);
				assert.deepEqual(payload.skipped, [], `rows skipped at ${new Date(now).toISOString()}`);
				const before = { ...db._stats };
				await sync.ingestSyncPayload(db, payload, now);
				const statements = db._stats.statements - before.statements;
				report.maxQueries = Math.max(report.maxQueries, db._stats.queries - before.queries);
				report.ingests += 1;
				if (statements > report.maxStatements) { report.maxStatements = statements; report.maxStatementsAt = now; }
				const day = new Date(now).toISOString().slice(0, 10);
				report.writesByDay.set(day, (report.writesByDay.get(day) || 0) + db._stats.rowsWritten - before.rowsWritten);
			}
			}

			// Members pick each round at noon ET the day before its first kickoff.
			for (const [round, week] of Object.entries(ROUND_OF)) {
				const firstKick = Math.min(...roundRows(week).map(kickoffOf));
				const pickTime = firstKick - DAY - ((firstKick - DAY) % TICK);
				if (now !== pickTime) continue;
				const games = db._sqlite.prepare('SELECT * FROM pickem_games WHERE season = 2025 AND week = ? ORDER BY kickoff_at, id').all(week);
				assert.equal(games.length, roundRows(week).length, `${round}: every game synced a day before kickoff`);
				for (const lg of LEAGUES) for (const u of lg.members) {
					const sheet = sheetFor(u, lg, games);
					if (!sheet) continue;
					const member = await api.getMembership(db, lg.leagueId, u);
					const res = await api.submitPicks(db, member, u, {
						picks: sheet,
						...(round === 'WC' ? { tiebreakerTotal: 40 + lg.members.indexOf(u) * 3 } : {}),
					}, now);
					assert.equal(res.status, 200, `${lg.id}/${u} ${round}: ${JSON.stringify(res.body)}`);
					for (const p of sheet) submitted.add(`${lg.id}|${u}|${p.gameId}|${p.selection}|${p.confidence}`);
				}
				report.events.push(`${round} picks in at ${new Date(now).toISOString()}`);
			}

			// Spot checks at fixed moments, through the read path pages use.
			// Their dates assume rows publish on time.
			Date.now = () => now;
			if (publishLag === 6 * HOUR) {
			if (now === Date.UTC(2026, 0, 4, 12)) {
				const page = await api.getWeekPayload(db, leagueRow.ats, 'ann');
				assert.equal(page.week, null, 'before Week 18 ends a playoff league shows no week');
				assert.deepEqual(page.availableWeeks, []);
			}
			if (now === Date.UTC(2026, 0, 6, 12)) {
				const page = await api.getWeekPayload(db, leagueRow.ats, 'ann');
				assert.equal(page.week, 19);
				assert.equal(page.games.length, 6);
				assert.ok(page.games.every((g) => g.spreadProvisional), 'WC lines are provisional before Wednesday');
				const early = await api.submitPicks(db, await api.getMembership(db, leagueRow.ats.id, 'cat'), 'cat',
					{ picks: [{ gameId: page.games[0].id, selection: 'home', confidence: 1 }] }, now);
				assert.equal(early.status, 409);
				assert.equal(early.body.error, 'spread_not_frozen');
				const su = await api.submitPicks(db, await api.getMembership(db, leagueRow.su.id, 'eve'), 'eve',
					{ picks: [{ gameId: page.games[0].id, selection: 'away' }] }, now);
				assert.equal(su.status, 200, 'straight-up leagues can pick before the freeze');
			}
			if (now === Date.UTC(2026, 0, 11, 19)) { // Sunday WC, after Saturday's games kicked off
				const cat = await api.getMembership(db, leagueRow.ats.id, 'cat');
				const late = await api.submitPicks(db, cat, 'cat', { picks: [{ gameId: '2025_19_LA_CAR', selection: 'home', confidence: 6 }] }, now);
				assert.equal(late.status, 409);
				assert.equal(late.body.error, 'pick_locked');
				const page = await api.getWeekPayload(db, leagueRow.ats, 'ann');
				const seen = new Set(page.visiblePicks.filter((p) => p.userId !== 'ann').map((p) => p.gameId));
				assert.ok(seen.has('2025_19_LA_CAR'), 'others’ picks show once a game locks');
				assert.ok(!seen.has('2025_19_HOU_PIT'), 'others’ picks stay hidden before kickoff');
			}
			if (now === Date.UTC(2026, 0, 14, 12)) {
				const page = await api.getWeekPayload(db, leagueRow.ats, 'ann');
				assert.equal(page.week, 20, 'after WC settles the default is the Divisional round');
			}
			if (now === Date.UTC(2026, 1, 9, 12)) {
				const ann = await api.getMembership(db, leagueRow.ats.id, 'ann');
				const tb = await api.submitPicks(db, ann, 'ann', { picks: [], tiebreakerTotal: 50 }, now);
				assert.equal(tb.status, 409);
				assert.equal(tb.body.error, 'tiebreaker_locked');
			}
			}
			Date.now = realNow;
		}
	} finally {
		Date.now = realNow;
	}
	const ids = Object.fromEntries(LEAGUES.map((lg) => [lg.id, lg.leagueId]));
	return { db, submitted, report, ids };
}

function hash(s) {
	let h = 0;
	for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
	return (h >>> 0).toString(16);
}

let result;
let outage;
let slow;
// Sync dark across the Wild Card freeze (Wed 2026-01-07 noon ET = 17:00 UTC)
// and across Sunday's Wild Card games through Monday afternoon.
const OUTAGES = [
	[Date.UTC(2026, 0, 7, 8), Date.UTC(2026, 0, 8, 2)],
	[Date.UTC(2026, 0, 11, 12), Date.UTC(2026, 0, 12, 18)],
];
test.before(async () => {
	api = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemApi.js')).href);
	sync = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemSync.js')).href);
	core = await import(pathToFileURL(path.join(ROOT, 'functions', '_pickemCore.js')).href);
	tool = await import(pathToFileURL(path.join(ROOT, 'tools', 'pickem-sync.mjs')).href);
	result = await run();
	outage = await run({ outages: OUTAGES });
	// nflverse adds the playoff rows Thursday, after the Wednesday freeze.
	slow = await run({ publishLag: 3.5 * DAY });
});

const playoffIds = FIXTURE.rows.filter((r) => r.game_type !== 'REG').map((r) => r.game_id);

test('every playoff game syncs, freezes at Wednesday noon ET on the final line, and goes final', () => {
	const { db } = result;
	for (const id of playoffIds) {
		const g = db._sqlite.prepare('SELECT * FROM pickem_games WHERE id = ?').get(id);
		assert.ok(g, `${id} synced`);
		const r = finalRow(id);
		assert.equal(g.round, r.game_type, id);
		assert.equal(g.spread_home, -Number(r.spread_line), `${id} froze on the line nflverse showed at the freeze`);
		assert.ok(g.spread_frozen_at < g.kickoff_at, `${id} froze before kickoff`);
		if (id === LATE_LINE_GAME) {
			assert.ok(g.spread_frozen_at >= g.freeze_at + 20 * HOUR, 'a late line freezes when first seen');
			assert.ok(g.spread_frozen_at < g.freeze_at + 20 * HOUR + TICK);
		} else {
			assert.ok(g.spread_frozen_at >= g.freeze_at && g.spread_frozen_at < g.freeze_at + TICK,
				`${id} froze within one tick of ${new Date(g.freeze_at).toISOString()}`);
		}
		assert.equal(g.status, 'final', id);
		assert.equal(g.home_score, Number(r.home_score), id);
		assert.equal(g.espn_id, r.espn, id);
	}
	const sb = db._sqlite.prepare("SELECT home_team, away_team FROM pickem_games WHERE round = 'SB'").get();
	assert.deepEqual([sb.away_team, sb.home_team], ['SEA', 'NE']);
});

test('every pick grades to the independently computed result and points', () => {
	const { db } = result;
	let checked = 0;
	for (const lg of LEAGUES) {
		const rows = db._sqlite.prepare('SELECT * FROM picks WHERE league_id = ?').all(result.ids[lg.id]);
		for (const p of rows) {
			const want = expectedOutcome(p.game_id, lg.settings.mode, p.selection, p.confidence, lg.settings.confidence);
			assert.deepEqual({ result: p.result, points: p.points }, want, `${lg.id}/${p.user_id}/${p.game_id}`);
			checked += 1;
		}
	}
	assert.ok(checked > 300, `checked ${checked} picks`);
});

test('season standings match the totals and the Super Bowl tiebreaker applies', async () => {
	const { db } = result;
	for (const lg of LEAGUES) {
		const standings = await api.getStandings(db, result.ids[lg.id], { season: 2025, seasonType: 3 });
		const totals = new Map(lg.members.map((u) => [u, 0]));
		for (const p of db._sqlite.prepare('SELECT user_id, game_id, selection, confidence FROM picks WHERE league_id = ?').all(result.ids[lg.id])) {
			totals.set(p.user_id, totals.get(p.user_id) + expectedOutcome(p.game_id, lg.settings.mode, p.selection, p.confidence, lg.settings.confidence).points);
		}
		for (const row of standings) assert.equal(row.points, totals.get(row.userId), `${lg.id}/${row.userId}`);
		for (let i = 1; i < standings.length; i += 1) assert.ok(standings[i - 1].rank <= standings[i].rank);
		// Super Bowl LX: SEA 29, NE 13 = 42 total points.
		for (const row of standings) {
			// Dan skipped Wild Card, the round the guesses rode along with: no guess.
			const want = row.userId === 'dan' ? null : Math.abs(40 + lg.members.indexOf(row.userId) * 3 - 42);
			assert.equal(row.tiebreakDistance, want, `${lg.id}/${row.userId} tiebreak`);
		}
	}
	const ats = await api.getStandings(db, result.ids.ats, { season: 2025, seasonType: 3, week: 19 });
	assert.equal(ats.find((r) => r.userId === 'dan').picksMade, 0, 'a member who skipped Wild Card has no WC picks');
});

test('free-tier budget: rows written per day and D1 statements per ingest', () => {
	({ report } = result);
	const maxDay = Math.max(...report.writesByDay.values());
	if (process.env.REPLAY_REPORT) {
		console.log(JSON.stringify({ ingests: report.ingests, maxQueries: report.maxQueries, maxStatements: report.maxStatements,
			maxStatementsAt: new Date(report.maxStatementsAt).toISOString(), maxRowsWrittenInADay: maxDay,
			events: report.events }, null, 1));
	}
	// D1 free tier: 100,000 rows written/day, shared with the whole site.
	assert.ok(maxDay < 2000, `busiest day wrote ${maxDay} rows`);
	// Free plan: 50 D1 queries per Worker invocation, a batch counting as one.
	assert.ok(report.maxQueries <= 50, `one ingest ran ${report.maxQueries} D1 queries (limit 50)`);
	// Statements inside batches are not that limit, but they are D1 work:
	// keep a ceiling so a regression to per-pick round trips shows up.
	assert.ok(report.maxStatements <= 200, `one ingest ran ${report.maxStatements} statements`);
});

test('two long sync outages: lines still freeze before kickoff and every pick grades the same', () => {
	// League ids are random per run: key rows by league name.
	const pick = (run) => {
		const name = new Map(Object.entries(run.ids).map(([k, v]) => [v, k]));
		return run.db._sqlite.prepare('SELECT league_id, user_id, game_id, result, points FROM picks').all()
			.map((r) => `${name.get(r.league_id)}|${r.user_id}|${r.game_id}|${r.result}|${r.points}`).sort();
	};
	assert.deepEqual(pick(outage), pick(result));
	for (const id of playoffIds.filter((i) => i.startsWith('2025_19_'))) {
		const g = outage.db._sqlite.prepare('SELECT * FROM pickem_games WHERE id = ?').get(id);
		assert.equal(g.spread_home, -Number(finalRow(id).spread_line), `${id} froze on the current line`);
		assert.ok(g.spread_frozen_at >= OUTAGES[0][1] && g.spread_frozen_at < OUTAGES[0][1] + TICK,
			`${id} froze on the first run after the outage`);
	}
	// The catch-up run grades a whole Sunday at once and stays inside the limit.
	assert.ok(outage.report.maxQueries <= 50, `catch-up ingest ran ${outage.report.maxQueries} D1 queries`);
});

test('rows published after the Wednesday freeze: lines freeze on first sight, picks still open before kickoff', () => {
	for (const id of playoffIds) {
		const g = slow.db._sqlite.prepare('SELECT * FROM pickem_games WHERE id = ?').get(id);
		assert.ok(g.spread_frozen_at != null && g.spread_frozen_at < g.kickoff_at, `${id} froze before kickoff`);
		assert.equal(g.status, 'final', id);
	}
	const wc = slow.db._sqlite.prepare("SELECT MIN(spread_frozen_at) AS f, MIN(freeze_at) AS w FROM pickem_games WHERE round = 'WC'").get();
	assert.ok(wc.f > wc.w, 'Wild Card lines froze after Wednesday noon, when the rows first appeared');
	const graded = slow.db._sqlite.prepare('SELECT COUNT(*) AS n FROM picks WHERE result IS NULL').get();
	assert.equal(graded.n, 0, 'every pick graded');
});
