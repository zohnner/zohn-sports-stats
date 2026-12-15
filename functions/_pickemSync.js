// Server-side pick'em sync ingest + idempotent grading.
//
// FREE-TIER DESIGN (Zohn's decision, PR #406 2026-12-13; D-248): Cloudflare
// free tier allows 10ms CPU per run and unzip+parse of nflverse
// games.csv.gz alone measures 37-100ms, so NOTHING parses on Cloudflare.
// Parsing happens in GitHub Actions (.github/workflows/pickem-sync.yml,
// started every 10 minutes by worker/heat-trigger.js — no workflow
// schedule:, which runs ~8h late on this repo, D-222; no new Worker, so
// the fifth cron slot stays free). The workflow downloads the file
// conditionally, parses it, and POSTs a small JSON payload (current + next
// week, plus recent finals that could still be corrected) to the
// secret-gated grade endpoint. This module is the receiving end:
//
//   - validateSyncPayload: the payload is untrusted input even with the
//     secret — season, known teams, score/spread ranges, size caps.
//     Payload-level problems (season, validators, size) reject the whole
//     payload; a bad game ROW is skipped and reported, never allowed to
//     block the valid rows beside it (one unknown team in the source file
//     must not stall every score).
//   - applyGames: diff against stored rows, write only changes. A
//     no-change run writes 0 rows to the game and pick tables.
//   - maintainClockState: spread freeze and final status are decided HERE
//     from stored rows and the clock, never taken from the payload, and run
//     on EVERY ingest — including an unchanged-file check with no games —
//     so a 304 can never stall a freeze or a final (review item 2).
//   - gradeFinalGames: bounded reads (changed/ungraded picks on finals),
//     self-correcting from stored scores + frozen spreads.
//
// Locks never depend on sync: they use the stored kickoff time. Pages only
// read stored rows; there is no sync in page requests. ESPN is never a
// source (it refuses Cloudflare, D-176) and client-supplied spreads/scores
// are never trusted — the only writer is the secret-gated endpoint fed by
// the Actions workflow.
import {
	FINAL_AFTER_MS, freezeAtMs, gradePick, isKnownTeam, parseLeagueSettings,
	spreadDetailsFor, teamName,
} from './_pickemCore.js';
import { nflverseSeason } from './_nflverse.js';

const RECENT_FINAL_MS = 10 * 24 * 60 * 60 * 1000;
const LIVE_WINDOW_BEFORE_MS = 30 * 60 * 1000;
// last_checked_at is the UI's "last successful check"; writing it on every
// 10-minute dispatch would spend the shared 100k rows-written/day budget
// for no information. At most one state write an hour for the timestamp
// alone (validator/error changes still write immediately).
const CHECK_WRITE_THROTTLE_MS = 55 * 60 * 1000;
// Largest real payload 2021-2025 was 63 games (current + next week +
// recent finals); 90 leaves headroom while staying under D1's 100
// bound-parameter limit — applyGames binds one parameter per game.
export const MAX_PAYLOAD_GAMES = 90;

// --- Payload validation (the endpoint's trust boundary) ---

const GAME_ID_RE = /^(\d{4})_(\d{2})_([A-Z]{2,3})_([A-Z]{2,3})$/;
const ROUNDS = ['WC', 'DIV', 'CON', 'SB'];

function validGame(game, season, now) {
	if (!game || typeof game !== 'object') return 'game_not_object';
	const id = GAME_ID_RE.exec(String(game.id || ''));
	if (!id || Number(id[1]) !== season) return 'invalid_game_id';
	if (game.espnId != null && !/^\d{1,12}$/.test(String(game.espnId))) return 'invalid_espn_id';
	if (game.seasonType !== 2 && game.seasonType !== 3) return 'invalid_season_type';
	if (!Number.isInteger(game.week) || game.week < 1 || game.week > 25) return 'invalid_week';
	const round = game.round ?? null;
	if (game.seasonType === 3 ? !ROUNDS.includes(round) : round !== null) return 'invalid_round';
	if (!isKnownTeam(game.homeTeam) || !isKnownTeam(game.awayTeam)
		|| game.homeTeam === game.awayTeam) return 'invalid_teams';
	// Kickoff inside the season window (Aug 1 of the season year to
	// Mar 15 of the next, UTC — generous around every real kickoff).
	if (!Number.isInteger(game.kickoffAt)
		|| game.kickoffAt < Date.UTC(season, 7, 1)
		|| game.kickoffAt > Date.UTC(season + 1, 2, 15)) return 'invalid_kickoff';
	if (game.spreadHome != null
		&& (!Number.isFinite(game.spreadHome) || Math.abs(game.spreadHome) > 40
			|| !Number.isInteger(game.spreadHome * 2))) return 'invalid_spread';
	const scoreOk = (v) => v == null || (Number.isInteger(v) && v >= 0 && v <= 99);
	if (!scoreOk(game.homeScore) || !scoreOk(game.awayScore)
		|| (game.homeScore == null) !== (game.awayScore == null)) return 'invalid_scores';
	if (game.homeScore != null && game.kickoffAt > now) return 'scores_before_kickoff';
	return null;
}

// Returns { ok: true, season, games, etag, lastModified, unchanged, error }
// or { ok: false, error }. `error` payloads let the workflow record a
// download/parse failure so the UI can show it instead of going silently
// stale; they carry no games.
export function validateSyncPayload(body, now = Date.now()) {
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		return { ok: false, error: 'body_not_object' };
	}
	const season = body.season;
	if (!Number.isInteger(season) || Math.abs(season - nflverseSeason(new Date(now))) > 1) {
		return { ok: false, error: 'invalid_season' };
	}
	const validator = (v) => (v == null ? null
		: typeof v === 'string' && v.length <= 200 ? v : undefined);
	const etag = validator(body.etag);
	const lastModified = validator(body.lastModified);
	if (etag === undefined || lastModified === undefined) {
		return { ok: false, error: 'invalid_validators' };
	}
	if (body.error != null) {
		if (typeof body.error !== 'string' || !body.error || body.error.length > 300) {
			return { ok: false, error: 'invalid_error' };
		}
		return { ok: true, season, games: [], skipped: [], etag, lastModified, unchanged: true, error: body.error };
	}
	const games = body.games ?? [];
	if (!Array.isArray(games) || games.length > MAX_PAYLOAD_GAMES) {
		return { ok: false, error: 'invalid_games' };
	}
	const seen = new Set();
	const valid = [];
	const skipped = [];
	for (const game of games) {
		const problem = validGame(game, season, now)
			|| (seen.has(game.id) ? 'duplicate_game' : null);
		if (problem) {
			skipped.push({
				id: typeof game?.id === 'string' ? game.id.slice(0, 40) : null,
				error: problem,
			});
			continue;
		}
		seen.add(game.id);
		valid.push(game);
	}
	return {
		ok: true,
		season,
		games: valid,
		skipped,
		etag,
		lastModified,
		unchanged: body.unchanged === true,
		error: null,
	};
}

// Status is derived on the server from scores + kickoff + clock; a payload
// status field is ignored even if present.
function deriveStatus(game, now) {
	const hasScores = game.homeScore != null && game.awayScore != null;
	if (hasScores && now >= game.kickoffAt + FINAL_AFTER_MS) return 'final';
	if (hasScores || now >= game.kickoffAt) return 'live';
	return 'scheduled';
}

// --- Write step (diff + batched upserts of changed rows only) ---

function mergeGameRow(stored, incoming, season, now) {
	// Returns the full row to store, or null when nothing changed.
	const freezeAt = freezeAtMs(incoming.kickoffAt);
	// Wednesday-noon ET freeze: provisional line moves until the freeze,
	// then the first ingest at/after it locks the line forever. If ingest
	// was down through kickoff, the last provisional stored before kickoff
	// freezes retroactively (it was knowable and pickable); a line first
	// seen after kickoff is never adopted. A stored frozen line is NEVER
	// cleared or moved, whatever the payload says (review item 1).
	let spreadHome;
	let spreadFrozenAt;
	if (stored?.spread_frozen_at != null) {
		spreadHome = stored.spread_home;
		spreadFrozenAt = stored.spread_frozen_at;
	} else if (now >= freezeAt && now < incoming.kickoffAt && incoming.spreadHome != null) {
		spreadHome = incoming.spreadHome;
		spreadFrozenAt = now;
	} else if (now >= incoming.kickoffAt && stored?.spread_home != null) {
		spreadHome = stored.spread_home;
		spreadFrozenAt = incoming.kickoffAt;
	} else if (now >= incoming.kickoffAt) {
		spreadHome = null;
		spreadFrozenAt = null;
	} else {
		spreadHome = incoming.spreadHome ?? stored?.spread_home ?? null;
		spreadFrozenAt = null;
	}
	const status = deriveStatus(incoming, now);
	const merged = {
		id: incoming.id,
		espn_id: incoming.espnId != null ? String(incoming.espnId) : stored?.espn_id ?? null,
		season,
		season_type: incoming.seasonType,
		week: incoming.week,
		round: incoming.round ?? null,
		home_team: incoming.homeTeam,
		away_team: incoming.awayTeam,
		home_name: teamName(incoming.homeTeam),
		away_name: teamName(incoming.awayTeam),
		kickoff_at: incoming.kickoffAt,
		spread_home: spreadHome,
		spread_details: spreadDetailsFor(spreadHome, incoming.homeTeam, incoming.awayTeam),
		freeze_at: stored?.spread_frozen_at != null ? stored.freeze_at : freezeAt,
		spread_frozen_at: spreadFrozenAt,
		// Scores: a later non-null score replaces the stored one (nflverse
		// corrections self-correct on the next grade), but a blank score
		// never erases a known one, and a final game never regresses.
		home_score: incoming.homeScore ?? stored?.home_score ?? null,
		away_score: incoming.awayScore ?? stored?.away_score ?? null,
		status: stored?.status === 'final' && status !== 'final' ? 'final' : status,
	};
	if (!stored) return merged;
	const changed = Object.entries(merged).some(([key, value]) => stored[key] !== value);
	return changed ? merged : null;
}

// Applies validated payload games. Stored rows are loaded by payload id, so
// an old final in the payload always merges against its stored row — the
// round-2 bug loaded only non-finals/recent finals and, once none were
// left, treated every game as new and wiped frozen spreads (item 1). The
// upsert additionally refuses in SQL to clear a frozen spread, so no caller
// bug can erase one. Returns rows read/written for budget checks.
export async function applyGames(db, games, { season, now = Date.now() } = {}) {
	if (!games?.length) return { gamesRead: 0, gamesWritten: 0 };
	const placeholders = games.map(() => '?').join(',');
	const { results: storedRows } = await db.prepare(
		`SELECT * FROM pickem_games WHERE id IN (${placeholders})`,
	).bind(...games.map((game) => game.id)).all();
	const storedById = new Map((storedRows || []).map((row) => [row.id, row]));
	const statements = [];
	for (const game of games) {
		const merged = mergeGameRow(storedById.get(game.id), game, season, now);
		if (!merged) continue;
		statements.push(db.prepare(`
			INSERT INTO pickem_games (
				id, espn_id, sport, season, season_type, week, round, home_team, away_team,
				home_name, away_name, kickoff_at, spread_home, spread_details,
				freeze_at, spread_frozen_at,
				home_score, away_score, status, source, synced_at
			) VALUES (?, ?, 'nfl', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nflverse', ?)
			ON CONFLICT(id) DO UPDATE SET
				espn_id = excluded.espn_id,
				season = excluded.season,
				season_type = excluded.season_type,
				week = excluded.week,
				round = excluded.round,
				home_team = excluded.home_team,
				away_team = excluded.away_team,
				home_name = excluded.home_name,
				away_name = excluded.away_name,
				kickoff_at = excluded.kickoff_at,
				spread_home = CASE WHEN pickem_games.spread_frozen_at IS NOT NULL
					THEN pickem_games.spread_home ELSE excluded.spread_home END,
				spread_details = CASE WHEN pickem_games.spread_frozen_at IS NOT NULL
					THEN pickem_games.spread_details ELSE excluded.spread_details END,
				freeze_at = CASE WHEN pickem_games.spread_frozen_at IS NOT NULL
					THEN pickem_games.freeze_at ELSE excluded.freeze_at END,
				spread_frozen_at = COALESCE(pickem_games.spread_frozen_at, excluded.spread_frozen_at),
				home_score = COALESCE(excluded.home_score, pickem_games.home_score),
				away_score = COALESCE(excluded.away_score, pickem_games.away_score),
				status = CASE WHEN pickem_games.status = 'final'
					THEN 'final' ELSE excluded.status END,
				source = 'nflverse',
				synced_at = excluded.synced_at
		`).bind(
			merged.id, merged.espn_id, merged.season, merged.season_type, merged.week,
			merged.round, merged.home_team, merged.away_team, merged.home_name,
			merged.away_name, merged.kickoff_at, merged.spread_home, merged.spread_details,
			merged.freeze_at, merged.spread_frozen_at,
			merged.home_score, merged.away_score, merged.status, now,
		));
	}
	for (let i = 0; i < statements.length; i += 50) {
		await db.batch(statements.slice(i, i + 50));
	}
	return { gamesRead: (storedRows || []).length, gamesWritten: statements.length };
}

// Clock-driven transitions from stored rows (review item 2): freeze a
// provisional line once its freeze time passes (retroactively at kickoff if
// ingest was down), mark scored games final once FINAL_AFTER_MS passes, and
// mark kicked-off games live. Runs on every ingest, changed file or not, so
// an unchanged source can never stall a freeze or a final — the Super Bowl
// most of all, since no later game forces a file change. Bounded read:
// only rows a transition could apply to.
export async function maintainClockState(db, season, now = Date.now()) {
	const { results: rows } = await db.prepare(`
		SELECT id, kickoff_at, spread_home, spread_frozen_at, freeze_at,
		       home_score, away_score, status
		FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND (
			(spread_frozen_at IS NULL AND spread_home IS NOT NULL AND freeze_at <= ?)
			OR (status != 'final' AND kickoff_at <= ?)
		)
	`).bind(season, now, now).all();
	const statements = [];
	let frozen = 0;
	let finalized = 0;
	for (const row of rows || []) {
		let spreadFrozenAt = row.spread_frozen_at;
		if (spreadFrozenAt == null && row.spread_home != null
			&& row.freeze_at != null && row.freeze_at <= now) {
			// Before kickoff the freeze stamps now; after kickoff it stamps
			// kickoff (the last provisional line was the pickable one).
			spreadFrozenAt = now < row.kickoff_at ? now : row.kickoff_at;
			frozen += 1;
		}
		let status = row.status;
		if (status !== 'final' && now >= row.kickoff_at) {
			status = row.home_score != null && row.away_score != null
				&& now >= row.kickoff_at + FINAL_AFTER_MS ? 'final' : 'live';
			if (status === 'final') finalized += 1;
		}
		if (spreadFrozenAt === row.spread_frozen_at && status === row.status) continue;
		statements.push(db.prepare(`
			UPDATE pickem_games
			SET spread_frozen_at = ?, status = ?, synced_at = ?
			WHERE id = ?
		`).bind(spreadFrozenAt, status, now, row.id));
	}
	for (let i = 0; i < statements.length; i += 50) {
		await db.batch(statements.slice(i, i + 50));
	}
	return {
		gamesRead: (rows || []).length,
		gamesWritten: statements.length,
		frozen,
		finalized,
	};
}

// Grades picks on final games that changed since they were graded, plus
// ungraded picks on finals, and un-grades picks whose game is no longer
// final. Self-correcting: result/points always re-derive from the stored
// score and frozen spread, so a corrected score rewrites affected picks on
// the next run. Reads are bounded by the WHERE clause — never every pick.
export async function gradeFinalGames(db, now = Date.now()) {
	const { results } = await db.prepare(`
		SELECT p.league_id, p.user_id, p.game_id, p.selection, p.confidence,
		       p.result AS old_result, p.points AS old_points,
		       l.settings, g.home_score, g.away_score, g.spread_home, g.spread_frozen_at, g.status, g.round,
		       g.synced_at, g.graded_at
		FROM picks p
		JOIN leagues l ON l.id = p.league_id
		JOIN pickem_games g ON g.id = p.game_id
		WHERE (g.status = 'final' AND (p.result IS NULL OR g.synced_at > COALESCE(g.graded_at, 0)))
		   OR (p.result IS NOT NULL AND g.status != 'final')
	`).all();

	let graded = 0;
	let ungraded = 0;
	const statements = [];
	const gamesToStamp = new Set();
	for (const row of results || []) {
		const outcome = gradePick({
			selection: row.selection,
			confidence: row.confidence,
			settings: parseLeagueSettings(row.settings),
			game: {
				status: row.status,
				homeScore: row.home_score,
				awayScore: row.away_score,
				spreadHome: row.spread_home,
				spreadFrozenAt: row.spread_frozen_at,
				round: row.round,
			},
		});
		if (!outcome.result) {
			ungraded += 1;
			if (row.old_result != null) {
				statements.push(db.prepare(`
					UPDATE picks SET result = NULL, points = NULL
					WHERE league_id = ? AND user_id = ? AND game_id = ?
				`).bind(row.league_id, row.user_id, row.game_id));
			}
			continue;
		}
		graded += 1;
		if (row.old_result !== outcome.result || row.old_points !== outcome.points) {
			statements.push(db.prepare(`
				UPDATE picks SET result = ?, points = ?
				WHERE league_id = ? AND user_id = ? AND game_id = ?
			`).bind(outcome.result, outcome.points, row.league_id, row.user_id, row.game_id));
		}
		// Stamp graded_at once per processed game so later runs skip its
		// picks; only when the stamp is actually behind the last change.
		if (row.graded_at == null || row.graded_at < row.synced_at) {
			gamesToStamp.add(row.game_id);
		}
	}
	const picksWritten = statements.length;
	for (const gameId of gamesToStamp) {
		statements.push(db.prepare(`
			UPDATE pickem_games SET graded_at = ? WHERE id = ?
		`).bind(now, gameId));
	}
	for (let i = 0; i < statements.length; i += 50) {
		await db.batch(statements.slice(i, i + 50));
	}
	return {
		graded,
		ungraded,
		picksRead: (results || []).length,
		picksWritten,
		gamesStamped: gamesToStamp.size,
		gradedAt: now,
	};
}

// --- Sync state + due summary (the workflow's GET) ---

async function readState(db) {
	return db.prepare('SELECT * FROM pickem_sync_state WHERE id = 1').first();
}

// What the Actions workflow needs before it downloads: the season, the
// stored conditional-fetch validators, and whether clock work is due even
// if the source file is unchanged (freeze, pending final, retry after an
// error, or a stale last-checked timestamp). Bounded reads only.
export async function getSyncStatus(db, now = Date.now()) {
	const season = nflverseSeason(new Date(now));
	const state = await readState(db);
	const sameSeason = state?.season === season;
	const { results: dueRows } = await db.prepare(`
		SELECT status, kickoff_at, spread_home, spread_frozen_at, freeze_at
		FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND (
			(spread_frozen_at IS NULL AND spread_home IS NOT NULL AND freeze_at <= ? AND kickoff_at > ?)
			OR (status != 'final' AND kickoff_at <= ? AND kickoff_at >= ?)
			OR (status = 'scheduled' AND kickoff_at <= ?)
		)
	`).bind(season, now, now, now, now - RECENT_FINAL_MS, now + LIVE_WINDOW_BEFORE_MS).all();
	const counts = await db.prepare(`
		SELECT COUNT(*) AS total FROM pickem_games WHERE sport = 'nfl' AND season = ?
	`).bind(season).first();
	const reasons = [];
	if (Number(counts?.total || 0) === 0) reasons.push('empty');
	for (const row of dueRows || []) {
		if (row.spread_frozen_at == null && row.spread_home != null
			&& row.freeze_at != null && row.freeze_at <= now && row.kickoff_at > now
			&& !reasons.includes('freeze_due')) reasons.push('freeze_due');
		if (row.status !== 'final' && row.kickoff_at <= now
			&& !reasons.includes('pending_final')) reasons.push('pending_final');
		if (row.status === 'scheduled' && row.kickoff_at > now
			&& row.kickoff_at <= now + LIVE_WINDOW_BEFORE_MS
			&& !reasons.includes('live_window')) reasons.push('live_window');
	}
	if (state?.last_error) reasons.push('retry');
	const lastCheckedAt = sameSeason ? state?.last_checked_at ?? null : null;
	if (lastCheckedAt == null || now - lastCheckedAt >= CHECK_WRITE_THROTTLE_MS) {
		reasons.push('stale_check');
	}
	return {
		season,
		etag: sameSeason ? state?.etag ?? null : null,
		lastModified: sameSeason ? state?.last_modified ?? null : null,
		lastCheckedAt,
		lastError: state?.last_error ?? null,
		lastSkipped: sameSeason ? state?.last_skipped ?? null : null,
		due: reasons.length > 0,
		dueReasons: reasons,
		serverNow: now,
	};
}

// One-line record of rows skipped by the last ingest, stored in sync
// state so a bad source row is visible without reading workflow logs.
// Null when the last payload was clean. Capped; the count is exact.
export function skippedSummary(skipped) {
	if (!skipped?.length) return null;
	const shown = skipped.slice(0, 5)
		.map((row) => `${row.id || '(no id)'} ${row.error}`).join('; ');
	const more = skipped.length > 5 ? `; +${skipped.length - 5} more` : '';
	return `${skipped.length} skipped: ${shown}${more}`.slice(0, 300);
}

async function writeSyncState(db, previous, next, now) {
	// Infrequent-write rule: touch the row only when validators, season,
	// error or skipped-rows state change, or the last-checked timestamp
	// is an hour stale. A persistent bad row therefore writes once.
	const changed = !previous
		|| previous.season !== next.season
		|| previous.etag !== next.etag
		|| previous.last_modified !== next.lastModified
		|| previous.last_error !== next.lastError
		|| (previous.last_skipped ?? null) !== (next.lastSkipped ?? null)
		|| previous.last_checked_at == null
		|| now - previous.last_checked_at >= CHECK_WRITE_THROTTLE_MS;
	if (!changed) return 0;
	await db.prepare(`
		INSERT INTO pickem_sync_state
			(id, season, etag, last_modified, last_fetch_at, last_checked_at,
			 last_error, last_error_at, last_skipped, last_skipped_at)
		VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			season = excluded.season,
			etag = excluded.etag,
			last_modified = excluded.last_modified,
			last_fetch_at = excluded.last_fetch_at,
			last_checked_at = excluded.last_checked_at,
			last_error = excluded.last_error,
			last_error_at = excluded.last_error_at,
			last_skipped = excluded.last_skipped,
			last_skipped_at = excluded.last_skipped_at
	`).bind(
		next.season, next.etag, next.lastModified, next.lastFetchAt, now,
		next.lastError, next.lastError ? now : null,
		next.lastSkipped ?? null, next.lastSkipped ? now : null,
	).run();
	return 1;
}

// One ingest: apply payload games (if any), run clock maintenance and
// grading from stored rows regardless, record the check. An unchanged-file
// payload carries no games and still freezes/finals/grades (item 2). An
// error payload only records the failure. Returns row counts for the
// free-tier budget report.
export async function ingestSyncPayload(db, payload, now = Date.now()) {
	const state = await readState(db);
	if (payload.error) {
		const stateWritten = await writeSyncState(db, state, {
			season: payload.season,
			etag: state?.season === payload.season ? state.etag : payload.etag,
			lastModified: state?.season === payload.season ? state.last_modified : payload.lastModified,
			lastFetchAt: state?.last_fetch_at ?? null,
			lastError: payload.error,
			lastSkipped: state?.season === payload.season ? state.last_skipped ?? null : null,
		}, now);
		return {
			season: payload.season, error: payload.error,
			rowsRead: 1, rowsWritten: stateWritten, stateWritten,
		};
	}
	const applied = await applyGames(db, payload.games, { season: payload.season, now });
	const maintenance = await maintainClockState(db, payload.season, now);
	const grading = await gradeFinalGames(db, now);
	const stateWritten = await writeSyncState(db, state, {
		season: payload.season,
		etag: payload.etag ?? (state?.season === payload.season ? state.etag : null),
		lastModified: payload.lastModified
			?? (state?.season === payload.season ? state.last_modified : null),
		lastFetchAt: payload.unchanged ? state?.last_fetch_at ?? null : now,
		lastError: null,
		// An unchanged-file check carries no rows to judge; keep the last
		// ingest's skipped record until a real payload replaces it.
		lastSkipped: payload.unchanged
			? (state?.season === payload.season ? state.last_skipped ?? null : null)
			: skippedSummary(payload.skipped),
	}, now);
	return {
		season: payload.season,
		unchanged: payload.unchanged,
		gamesReceived: payload.games.length,
		gamesSkipped: payload.skipped?.length || 0,
		skipped: payload.skipped || [],
		gamesWritten: applied.gamesWritten,
		maintenance,
		grading,
		stateWritten,
		rowsRead: 1 + applied.gamesRead + maintenance.gamesRead + grading.picksRead,
		rowsWritten: applied.gamesWritten + maintenance.gamesWritten
			+ grading.picksWritten + grading.gamesStamped + stateWritten,
	};
}

// --- Health (the monitor's GET ?health=1, D-265) ---

// How late each step may run before the monitor calls it a problem. The
// sync dispatches every 10 minutes and writes last_checked_at at least
// hourly, so 3 hours of silence means several missed runs, not one slow one.
export const HEALTH_LIMITS = {
	silentMs: 3 * 60 * 60 * 1000,
	errorMs: 30 * 60 * 1000,
	freezeMs: 30 * 60 * 1000,
	gradeMs: 30 * 60 * 1000,
	// nflverse scores have landed within hours of the final whistle; 12h
	// after kickoff leaves room for a slow night without waiting a day.
	scoresMs: 12 * 60 * 60 * 1000,
	// Week 18 ends Sunday night and Wild Card lines freeze Wednesday noon
	// ET: 48h with no next game warns by Tuesday night.
	nextWeekMs: 48 * 60 * 60 * 1000,
};

function idList(ids) {
	const shown = ids.slice(0, 5).join(', ');
	return ids.length > 5 ? `${shown}, +${ids.length - 5} more` : shown;
}

// Pure: turns what getSyncHealth read into a list of problems. Each one
// names a step of the pipeline and what the owner can look at.
export function healthProblems({ state, season, games, ungradedGameIds, summary }, now, limits = HEALTH_LIMITS) {
	const problems = [];
	const checkedAt = state?.season === season ? state?.last_checked_at ?? null : null;
	if (checkedAt == null || now - checkedAt >= limits.silentMs) {
		problems.push({
			code: 'sync_silent',
			detail: checkedAt == null
				? `No successful check recorded for ${season}.`
				: `Last successful check ${Math.round((now - checkedAt) / 60000)} minutes ago.`,
		});
	}
	if (state?.last_error && state.last_error_at != null && now - state.last_error_at >= limits.errorMs) {
		problems.push({
			code: 'sync_error',
			detail: `Failing since ${new Date(state.last_error_at).toISOString()}: ${String(state.last_error).slice(0, 200)}`,
		});
	}
	const late = { freeze: [], noLine: [], scores: [] };
	for (const g of games) {
		if (g.spread_frozen_at == null && g.freeze_at != null && g.kickoff_at > now
			&& now - g.freeze_at >= limits.freezeMs) {
			(g.spread_home == null ? late.noLine : late.freeze).push(g.id);
		}
		if (g.status !== 'final' && now - g.kickoff_at >= limits.scoresMs) late.scores.push(g.id);
	}
	if (late.freeze.length) {
		problems.push({ code: 'freeze_late', detail: `Line past its freeze time but not frozen: ${idList(late.freeze)}.` });
	}
	if (late.noLine.length) {
		problems.push({ code: 'no_line', detail: `No spread in nflverse after the freeze time; spread leagues cannot pick: ${idList(late.noLine)}.` });
	}
	if (late.scores.length) {
		problems.push({ code: 'scores_late', detail: `Kicked off over ${limits.scoresMs / 3600000}h ago and not final: ${idList(late.scores)}.` });
	}
	if (ungradedGameIds.length) {
		problems.push({ code: 'grading_late', detail: `Final games with picks still ungraded: ${idList(ungradedGameIds)}.` });
	}
	const total = Number(summary?.total || 0);
	if (total > 0 && Number(summary.upcoming || 0) === 0 && Number(summary.sb_final || 0) === 0
		&& summary.last_kickoff != null && now - summary.last_kickoff >= limits.nextWeekMs) {
		problems.push({
			code: 'next_week_missing',
			detail: `No game after ${new Date(summary.last_kickoff).toISOString()} and no final Super Bowl: nflverse has not published the next round.`,
		});
	}
	return problems;
}

// What the monitor reads: four bounded queries, no writes. The pick scan
// matches the one gradeFinalGames already runs on every ingest.
export async function getSyncHealth(db, now = Date.now(), limits = HEALTH_LIMITS) {
	const season = nflverseSeason(new Date(now));
	const state = await readState(db);
	const { results: games } = await db.prepare(`
		SELECT id, kickoff_at, freeze_at, spread_home, spread_frozen_at, status
		FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND (
			(spread_frozen_at IS NULL AND freeze_at <= ? AND kickoff_at > ?)
			OR (status != 'final' AND kickoff_at <= ? AND kickoff_at >= ?)
		)
		ORDER BY kickoff_at LIMIT 50
	`).bind(season, now - limits.freezeMs, now, now - limits.scoresMs, now - RECENT_FINAL_MS).all();
	const { results: ungraded } = await db.prepare(`
		SELECT DISTINCT p.game_id AS id
		FROM picks p JOIN pickem_games g ON g.id = p.game_id
		WHERE g.status = 'final' AND g.synced_at <= ?
		  AND (p.result IS NULL OR COALESCE(g.graded_at, 0) < g.synced_at)
		LIMIT 20
	`).bind(now - limits.gradeMs).all();
	const summary = await db.prepare(`
		SELECT COUNT(*) AS total, MAX(kickoff_at) AS last_kickoff,
		       SUM(CASE WHEN kickoff_at > ? THEN 1 ELSE 0 END) AS upcoming,
		       SUM(CASE WHEN round = 'SB' AND status = 'final' THEN 1 ELSE 0 END) AS sb_final
		FROM pickem_games WHERE sport = 'nfl' AND season = ?
	`).bind(now, season).first();
	const problems = healthProblems({
		state, season, games: games || [], ungradedGameIds: (ungraded || []).map((r) => r.id), summary,
	}, now, limits);
	return {
		season,
		checkedAt: now,
		lastCheckedAt: state?.season === season ? state?.last_checked_at ?? null : null,
		lastFetchAt: state?.season === season ? state?.last_fetch_at ?? null : null,
		games: Number(summary?.total || 0),
		healthy: problems.length === 0,
		problems,
	};
}
