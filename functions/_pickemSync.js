// Server-side NFL sync + idempotent grading for pick'em leagues.
//
// Source: nflverse schedules/games.csv.gz, read through functions/_nflverse.js
// (the same reader /api/nflfp already uses from Cloudflare in production).
// ESPN refuses requests from Cloudflare (D-176) — the slice-1 ESPN scoreboard
// sync 403s in production even though it worked from a developer network —
// and client-supplied spreads/scores are never trusted, so there is no
// browser fallback. If nflverse is unreachable, stored games and locks keep
// working and the failure is recorded in pickem_sync_state for the UI.
//
// FREE-TIER BUDGET (Cloudflare free plan; review item 4): D1 allows 100k
// rows written/day shared with sign-in and page views, 5M rows read/day,
// 50 queries per run, and 10ms CPU per cron run — unzip+parse of
// games.csv.gz alone measured 37-100ms warm on a Mac. So:
//   - NO sync inside page requests. Only the cron Worker and the
//     secret-gated grade endpoint sync; pages read stored rows.
//   - Most cron runs skip the download entirely (syncDue below): nothing
//     near kickoff, awaiting a final, or due a spread freeze means no fetch.
//   - When a fetch happens it is conditional (ETag/Last-Modified); a 304
//     skips unzip+parse.
//   - Writes touch only changed rows (index updates count as writes), so a
//     no-change run writes 0 rows. The sync-state row is written only when
//     validators or error state change.
//   - Grading reads only picks on final games that changed since they were
//     graded, plus ungraded picks on finals — never every pick.
//   - db.batch() counts as one query; writes are batched, never looped.
// The source step (fetchSeasonGames) is separate from the write/grade step
// (applyGames/gradeFinalGames) so parsing can move to GitHub Actions if
// cron CPU is still over budget.
import {
	currentWeekKey, freezeAtMs, gradePick, parseLeagueSettings,
	parseNflverseGames, spreadDetailsFor,
} from './_pickemCore.js';
import { nflverseSeason, nflverseSeasonGamesConditional } from './_nflverse.js';

const RECENT_FINAL_MS = 48 * 60 * 60 * 1000;
const LIVE_WINDOW_BEFORE_MS = 30 * 60 * 1000;

// --- Source step (fetch + parse; the CPU-expensive part) ---

export async function fetchSeasonGames(season, validators, now = Date.now()) {
	const result = await nflverseSeasonGamesConditional(season, validators);
	if (result.notModified) {
		return { games: null, notModified: true, etag: result.etag, lastModified: result.lastModified };
	}
	return {
		games: parseNflverseGames(result.rows, now),
		notModified: false,
		etag: result.etag,
		lastModified: result.lastModified,
	};
}

// --- Skip logic (pure; decides whether a cron run fetches at all) ---

// summary: { storedCount, games: [{status, kickoffAt, seasonType, round,
// spreadFrozenAt, freezeAt}], regComplete, playoffCount }
export function syncDue(summary, now = Date.now()) {
	if (!summary || summary.storedCount === 0) return { due: true, reason: 'empty' };
	for (const game of summary.games || []) {
		// Spread freeze due: line must lock in from the first sync at/after
		// the freeze time, before kickoff.
		if (game.spreadFrozenAt == null && game.freezeAt != null
			&& game.freezeAt <= now && now < game.kickoffAt) {
			return { due: true, reason: 'freeze_due' };
		}
		// Live window / awaiting a final score.
		if (game.status !== 'final'
			&& game.kickoffAt - LIVE_WINDOW_BEFORE_MS <= now
			&& now <= game.kickoffAt + RECENT_FINAL_MS) {
			return { due: true, reason: 'live_window' };
		}
	}
	const date = new Date(now);
	// Playoff-matchup discovery: regular season done, bracket incomplete.
	// Clock-throttled to once an hour so no state write is needed to pace it.
	if (summary.regComplete && summary.playoffCount < 13 && date.getUTCMinutes() < 5) {
		return { due: true, reason: 'playoff_discovery' };
	}
	// Daily schedule refresh (flexed kickoffs, provisional lines, new rows):
	// 17:00 UTC = noon ET, the freeze hour. One parse a day worst case.
	if (date.getUTCHours() === 17 && date.getUTCMinutes() < 5) {
		return { due: true, reason: 'daily_refresh' };
	}
	return { due: false, reason: 'nothing_due' };
}

// --- Write step (diff + batched upserts of changed rows only) ---

function mergeGameRow(stored, incoming, now) {
	// Returns the full row to store, or null when nothing changed.
	const freezeAt = incoming.freezeAt ?? freezeAtMs(incoming.kickoffAt);
	// Wednesday-noon ET freeze: provisional line moves until the freeze,
	// then the first sync at/after it locks the line forever. If sync was
	// down through kickoff, the last provisional stored before kickoff
	// freezes retroactively (it was knowable and pickable); a line first
	// seen after kickoff is never adopted.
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
	const merged = {
		id: incoming.id,
		espn_id: incoming.espnId ?? stored?.espn_id ?? null,
		season: incoming.season,
		season_type: incoming.seasonType,
		week: incoming.week,
		round: incoming.round,
		home_team: incoming.homeTeam,
		away_team: incoming.awayTeam,
		home_name: incoming.homeName,
		away_name: incoming.awayName,
		kickoff_at: incoming.kickoffAt,
		spread_home: spreadHome,
		spread_details: spreadDetailsFor(spreadHome, incoming.homeTeam, incoming.awayTeam),
		freeze_at: stored?.spread_frozen_at != null ? stored.freeze_at : freezeAt,
		spread_frozen_at: spreadFrozenAt,
		// Scores: a later non-null score replaces the stored one (nflverse
		// corrections self-correct on the next grade run), but a blank score
		// never erases a known one, and a final game never regresses.
		home_score: incoming.homeScore ?? stored?.home_score ?? null,
		away_score: incoming.awayScore ?? stored?.away_score ?? null,
		status: stored?.status === 'final' && incoming.status !== 'final'
			? 'final'
			: incoming.status,
	};
	if (!stored) return merged;
	const changed = Object.entries(merged).some(([key, value]) => stored[key] !== value);
	return changed ? merged : null;
}

// Applies parsed games to stored rows. Only games that could have changed
// are read: non-finals and finals from the last 48h (score corrections).
// Older finals are immutable. Returns rows read/written for budget checks.
export async function applyGames(db, games, { season, now = Date.now() } = {}) {
	const { results: storedRows } = await db.prepare(`
		SELECT * FROM pickem_games
		WHERE season = ? AND (status != 'final' OR kickoff_at >= ?)
	`).bind(season, now - RECENT_FINAL_MS).all();
	const storedById = new Map((storedRows || []).map((row) => [row.id, row]));
	const relevant = (games || []).filter((game) => storedById.has(game.id)
		|| game.kickoffAt >= now - RECENT_FINAL_MS
		|| storedRows.length === 0);
	const statements = [];
	for (const game of relevant) {
		const merged = mergeGameRow(storedById.get(game.id), game, now);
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
				spread_home = excluded.spread_home,
				spread_details = excluded.spread_details,
				freeze_at = excluded.freeze_at,
				spread_frozen_at = excluded.spread_frozen_at,
				home_score = excluded.home_score,
				away_score = excluded.away_score,
				status = excluded.status,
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

async function readSyncSummary(db, season, now) {
	const state = await db.prepare('SELECT * FROM pickem_sync_state WHERE id = 1').first();
	// Only games that could make a sync due: live window or freeze due.
	// Future scheduled games beyond that cannot change the decision, so
	// they are not read on every cron run.
	const { results: games } = await db.prepare(`
		SELECT status, kickoff_at, season_type, round, spread_frozen_at, freeze_at FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND status != 'final'
		  AND (kickoff_at <= ? OR (spread_frozen_at IS NULL AND freeze_at <= ?))
	`).bind(season, now + LIVE_WINDOW_BEFORE_MS, now).all();
	const counts = await db.prepare(`
		SELECT COUNT(*) AS total,
		       SUM(CASE WHEN season_type = 2 AND status != 'final' THEN 1 ELSE 0 END) AS reg_open,
		       SUM(CASE WHEN season_type = 3 THEN 1 ELSE 0 END) AS playoff_count
		FROM pickem_games WHERE sport = 'nfl' AND season = ?
	`).bind(season).first();
	return {
		state,
		summary: {
			storedCount: Number(counts?.total || 0),
			games: (games || []).map((row) => ({
				status: row.status,
				kickoffAt: row.kickoff_at,
				seasonType: row.season_type,
				round: row.round,
				spreadFrozenAt: row.spread_frozen_at,
				freezeAt: row.freeze_at,
			})),
			regComplete: Number(counts?.total || 0) > 0 && Number(counts?.reg_open || 0) === 0,
			playoffCount: Number(counts?.playoff_count || 0),
		},
		gamesRead: (games || []).length,
	};
}

async function writeSyncState(db, previous, next) {
	// Zero-write rule: only touch the row when validators or error state
	// actually change. last_fetch_at rides along on those writes only.
	const changed = !previous
		|| previous.season !== next.season
		|| previous.etag !== next.etag
		|| previous.last_modified !== next.lastModified
		|| previous.last_error !== next.lastError;
	if (!changed) return 0;
	await db.prepare(`
		INSERT INTO pickem_sync_state (id, season, etag, last_modified, last_fetch_at, last_error, last_error_at)
		VALUES (1, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			season = excluded.season,
			etag = excluded.etag,
			last_modified = excluded.last_modified,
			last_fetch_at = excluded.last_fetch_at,
			last_error = excluded.last_error,
			last_error_at = excluded.last_error_at
	`).bind(
		next.season, next.etag, next.lastModified, next.lastFetchAt,
		next.lastError, next.lastError ? next.lastFetchAt : null,
	).run();
	return 1;
}

// One cron/operator run: maybe fetch (skip logic + conditional), apply
// changed rows, grade bounded picks. `force` is for the operator endpoint.
// Throws only on fetch failure after recording it; grading of stored finals
// still runs first in that case via the caller's fallback.
export async function syncAndGrade(db, options = {}) {
	const now = options.now || Date.now();
	const season = Number.isInteger(options.season) ? options.season : nflverseSeason(new Date(now));
	const { state, summary, gamesRead } = await readSyncSummary(db, season, now);
	const decision = options.force ? { due: true, reason: 'forced' } : syncDue(summary, now);
	let fetched = false;
	let notModified = false;
	let gamesWritten = 0;
	let stateWritten = 0;
	let currentWeek = null;
	if (decision.due) {
		let result;
		try {
			result = await fetchSeasonGames(season, {
				etag: state?.season === season ? state.etag : null,
				lastModified: state?.season === season ? state.last_modified : null,
			}, now);
		} catch (error) {
			await writeSyncState(db, state, {
				season,
				etag: state?.etag ?? null,
				lastModified: state?.last_modified ?? null,
				lastFetchAt: now,
				lastError: String(error?.message || error),
			});
			throw error;
		}
		fetched = true;
		notModified = result.notModified;
		if (!result.notModified) {
			const applied = await applyGames(db, result.games, { season, now });
			gamesWritten = applied.gamesWritten;
			currentWeek = currentWeekKey(result.games, now);
		}
		stateWritten = await writeSyncState(db, state, {
			season,
			etag: result.etag,
			lastModified: result.lastModified,
			lastFetchAt: now,
			lastError: null,
		});
	}
	const grading = await gradeFinalGames(db, now);
	return {
		season,
		skipped: !decision.due,
		reason: decision.reason,
		fetched,
		notModified,
		gamesRead,
		gamesWritten,
		stateWritten,
		rowsWritten: gamesWritten + stateWritten + grading.picksWritten + grading.gamesStamped,
		currentWeek,
		grading,
	};
}
