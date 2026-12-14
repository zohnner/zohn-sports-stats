// Server-side NFL sync + idempotent grading for pick'em leagues.
//
// Source: nflverse schedules/games.csv.gz, read through functions/_nflverse.js
// (the same reader /api/nflfp already uses from Cloudflare in production).
// ESPN refuses requests from Cloudflare (D-176) — the slice-1 ESPN scoreboard
// sync 403s in production even though it worked from a developer network —
// and client-supplied spreads/scores are never trusted, so there is no
// browser fallback. If nflverse is unreachable, stored games and locks keep
// working and callers surface the failure as syncError.
import { currentWeekKey, gradePick, parseLeagueSettings, parseNflverseGames } from './_pickemCore.js';
import { nflverseSeason, nflverseSeasonGames } from './_nflverse.js';

export async function fetchSeasonGames(season, now = Date.now()) {
	const rows = await nflverseSeasonGames(season);
	return parseNflverseGames(rows, now);
}

export async function upsertGames(db, games, now = Date.now()) {
	const statements = games.map((game) => db.prepare(`
		INSERT INTO pickem_games (
			id, espn_id, sport, season, season_type, week, round, home_team, away_team,
			home_name, away_name, kickoff_at, spread_home, spread_details,
			home_score, away_score, status, source, synced_at
		) VALUES (?, ?, 'nfl', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'nflverse', ?)
		ON CONFLICT(id) DO UPDATE SET
			espn_id = COALESCE(excluded.espn_id, pickem_games.espn_id),
			season = excluded.season,
			season_type = excluded.season_type,
			week = excluded.week,
			round = excluded.round,
			home_team = excluded.home_team,
			away_team = excluded.away_team,
			home_name = excluded.home_name,
			away_name = excluded.away_name,
			kickoff_at = excluded.kickoff_at,
			-- Freeze rule: the first non-null spread wins forever. A game first
			-- synced before a line exists may adopt the first line that appears;
			-- after that, line movement is display context, never a new target.
			spread_home = COALESCE(pickem_games.spread_home, excluded.spread_home),
			spread_details = COALESCE(pickem_games.spread_details, excluded.spread_details),
			-- Scores: a later non-null score replaces the stored one (nflverse
			-- corrections self-correct on the next grade run), but a blank score
			-- never erases a known one, and a game already final never regresses
			-- to live/scheduled on missing data.
			home_score = COALESCE(excluded.home_score, pickem_games.home_score),
			away_score = COALESCE(excluded.away_score, pickem_games.away_score),
			status = CASE
				WHEN pickem_games.status = 'final' AND excluded.status != 'final' THEN 'final'
				ELSE excluded.status
			END,
			source = 'nflverse',
			synced_at = excluded.synced_at
	`).bind(
		game.id, game.espnId, game.season, game.seasonType, game.week, game.round,
		game.homeTeam, game.awayTeam, game.homeName, game.awayName,
		game.kickoffAt, game.spreadHome, game.spreadDetails,
		game.homeScore, game.awayScore, game.status, now,
	));
	// D1 batch limits: chunk so a full season (~285 games) stays well inside.
	for (let i = 0; i < statements.length; i += 50) {
		await db.batch(statements.slice(i, i + 50));
	}
	return games;
}

// Syncs one full season (regular season + any playoff rounds nflverse has
// posted). Whole-season sync keeps every league's sheet current from one
// fetch and makes the current-week determination a pure function of the rows.
export async function syncSeason(db, { season, now = Date.now() } = {}) {
	const targetSeason = Number.isInteger(season) ? season : nflverseSeason(new Date(now));
	const games = await fetchSeasonGames(targetSeason, now);
	await upsertGames(db, games, now);
	return { season: targetSeason, games, currentWeek: currentWeekKey(games, now) };
}

// Grades every pick attached to final games, and un-grades picks whose game
// is no longer final. Safe to run repeatedly and self-correcting: result and
// points are always re-derived from the currently stored score, frozen spread
// and round multiplier, so a corrected score rewrites the affected picks on
// the next run instead of leaving stale standings behind.
export async function gradeFinalGames(db, now = Date.now()) {
	const { results } = await db.prepare(`
		SELECT p.league_id, p.user_id, p.game_id, p.selection, p.confidence,
		       p.result AS old_result, p.points AS old_points,
		       l.settings, g.home_score, g.away_score, g.spread_home, g.status, g.round
		FROM picks p
		JOIN leagues l ON l.id = p.league_id
		JOIN pickem_games g ON g.id = p.game_id
		WHERE g.status = 'final' OR p.result IS NOT NULL
	`).all();

	let graded = 0;
	let ungraded = 0;
	const statements = [];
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
	}
	for (let i = 0; i < statements.length; i += 50) {
		await db.batch(statements.slice(i, i + 50));
	}
	await db.prepare(`
		UPDATE pickem_games SET graded_at = ?
		WHERE status = 'final' AND home_score IS NOT NULL AND away_score IS NOT NULL
	`).bind(now).run();
	return { graded, ungraded, gradedAt: now };
}

export async function syncAndGrade(db, options = {}) {
	const now = options.now || Date.now();
	const synced = await syncSeason(db, { season: options.season, now });
	const grading = await gradeFinalGames(db, now);
	return {
		season: synced.season,
		gameCount: synced.games.length,
		currentWeek: synced.currentWeek,
		grading,
	};
}
