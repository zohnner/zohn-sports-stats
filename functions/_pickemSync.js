// Server-side NFL scoreboard sync + idempotent grading for pick'em leagues.
// Uses the same ESPN host as functions/api/nfl.js (site.web.api.espn.com;
// site.api.espn.com blocks Cloudflare egress). The browser helper reaches the
// same scoreboard through /api/nfl; this module is the server-side twin used
// by league APIs and the grading Worker.
import { gradePick, parseLeagueSettings, parseScoreboard } from './_pickemCore.js';

const ESPN_NFL = 'https://site.web.api.espn.com/apis/site/v2/sports/football/nfl';
const ESPN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

export async function fetchScoreboard({ season, seasonType, week, fetchImpl = fetch } = {}) {
	const url = new URL(`${ESPN_NFL}/scoreboard`);
	if (season != null) url.searchParams.set('dates', String(season));
	if (seasonType != null) url.searchParams.set('seasontype', String(seasonType));
	if (week != null) url.searchParams.set('week', String(week));
	const response = await fetchImpl(url.toString(), {
		headers: { Accept: 'application/json', 'User-Agent': ESPN_UA },
	});
	if (!response.ok) throw new Error(`ESPN scoreboard ${response.status}`);
	return parseScoreboard(await response.json());
}

export async function upsertGames(db, parsed, now = Date.now()) {
	const statements = parsed.games.map((game) => db.prepare(`
		INSERT INTO pickem_games (
			id, sport, season, season_type, week, home_team, away_team,
			home_name, away_name, kickoff_at, spread_home, spread_details,
			home_score, away_score, status, source, synced_at
		) VALUES (?, 'nfl', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'espn-scoreboard', ?)
		ON CONFLICT(id) DO UPDATE SET
			season = excluded.season,
			season_type = excluded.season_type,
			week = excluded.week,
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
			home_score = excluded.home_score,
			away_score = excluded.away_score,
			status = excluded.status,
			synced_at = excluded.synced_at
	`).bind(
		game.id, game.season, game.seasonType, game.week,
		game.homeTeam, game.awayTeam, game.homeName, game.awayName,
		game.kickoffAt, game.spreadHome, game.spreadDetails,
		game.homeScore, game.awayScore, game.status, now,
	));
	if (statements.length) await db.batch(statements);
	return parsed;
}

export async function syncWeek(db, options = {}) {
	const parsed = await fetchScoreboard(options);
	await upsertGames(db, parsed, options.now || Date.now());
	return parsed;
}

// Grades every pick attached to final games. Safe to run repeatedly: the same
// final score and frozen spread always produce the same result/points, and
// rows already carrying those values are rewritten with identical values.
export async function gradeFinalGames(db, now = Date.now()) {
	const { results } = await db.prepare(`
		SELECT p.league_id, p.user_id, p.game_id, p.selection, p.confidence,
		       l.settings, g.home_score, g.away_score, g.spread_home, g.status
		FROM picks p
		JOIN leagues l ON l.id = p.league_id
		JOIN pickem_games g ON g.id = p.game_id
		WHERE g.status = 'final' AND g.home_score IS NOT NULL AND g.away_score IS NOT NULL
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
			},
		});
		if (!outcome.result) { ungraded += 1; continue; }
		graded += 1;
		statements.push(db.prepare(`
			UPDATE picks SET result = ?, points = ?
			WHERE league_id = ? AND user_id = ? AND game_id = ?
		`).bind(outcome.result, outcome.points, row.league_id, row.user_id, row.game_id));
	}
	if (statements.length) await db.batch(statements);
	await db.prepare(`
		UPDATE pickem_games SET graded_at = ?
		WHERE status = 'final' AND home_score IS NOT NULL AND away_score IS NOT NULL
	`).bind(now).run();
	return { graded, ungraded, gradedAt: now };
}

export async function syncAndGrade(db, options = {}) {
	const parsed = await syncWeek(db, options);
	const grading = await gradeFinalGames(db, options.now || Date.now());
	return { ...parsed, games: undefined, gameCount: parsed.games.length, grading };
}
