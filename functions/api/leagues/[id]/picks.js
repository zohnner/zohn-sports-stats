// PUT /api/leagues/:id/picks — submit/update the signed-in member's picks.
// The batch is atomic at the validation level: any locked or invalid pick
// rejects the whole submission, so a partial sheet can never slip through.
import { parseLeagueSettings, validateConfidence } from '../../../_pickemCore.js';
import {
	badRequest, getMembership, requireSession, unauthorized,
} from '../../../_pickemApi.js';

export async function onRequestPut(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const db = context.env.USER_DB;
	const league = await getMembership(db, context.params.id, session.user.id);
	if (!league) return Response.json({ error: 'league_not_found' }, { status: 404 });

	const body = await context.request.json().catch(() => null);
	const submitted = Array.isArray(body?.picks) ? body.picks : null;
	if (!submitted || submitted.length === 0 || submitted.length > 32) {
		return badRequest('invalid_picks');
	}
	const picks = submitted.map((pick) => ({
		gameId: String(pick?.gameId || ''),
		selection: pick?.selection,
		confidence: pick?.confidence == null ? null : Number(pick.confidence),
	}));
	if (picks.some((pick) => !pick.gameId || !['home', 'away'].includes(pick.selection))) {
		return badRequest('invalid_picks');
	}
	if (new Set(picks.map((pick) => pick.gameId)).size !== picks.length) {
		return badRequest('duplicate_game_pick');
	}

	const placeholders = picks.map(() => '?').join(',');
	const { results: games } = await db.prepare(`
		SELECT * FROM pickem_games WHERE id IN (${placeholders})
	`).bind(...picks.map((pick) => pick.gameId)).all();
	if (!games || games.length !== picks.length) return badRequest('unknown_game');
	const gameById = new Map(games.map((game) => [game.id, game]));
	const weekKeys = new Set(games.map((game) => `${game.season}:${game.season_type}:${game.week}`));
	if (weekKeys.size !== 1) return badRequest('picks_span_multiple_weeks');
	const [season, seasonType, week] = [...weekKeys][0].split(':').map(Number);
	if (season !== league.season) return badRequest('wrong_season');

	const now = Date.now();
	const locked = picks.filter((pick) => now >= gameById.get(pick.gameId).kickoff_at);
	if (locked.length) {
		return Response.json({
			error: 'pick_locked',
			lockedGameIds: locked.map((pick) => pick.gameId),
		}, { status: 409 });
	}

	const settings = parseLeagueSettings(league.settings);
	const { results: weekGames } = await db.prepare(`
		SELECT id, kickoff_at FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND season_type = ? AND week = ?
	`).bind(season, seasonType, week).all();
	if (settings.confidence) {
		if (!validateConfidence(picks, weekGames.length, true)) {
			return badRequest('invalid_confidence');
		}
		// Confidence values already locked on earlier kickoffs stay reserved;
		// an unlocked pick may not reuse one.
		const submittedIds = new Set(picks.map((pick) => pick.gameId));
		const { results: existing } = await db.prepare(`
			SELECT p.game_id, p.confidence, g.kickoff_at
			FROM picks p JOIN pickem_games g ON g.id = p.game_id
			WHERE p.league_id = ? AND p.user_id = ?
			  AND g.season = ? AND g.season_type = ? AND g.week = ?
		`).bind(league.id, session.user.id, season, seasonType, week).all();
		const reserved = new Set((existing || [])
			.filter((row) => now >= row.kickoff_at && !submittedIds.has(row.game_id))
			.map((row) => row.confidence));
		if (picks.some((pick) => reserved.has(pick.confidence))) {
			return badRequest('confidence_already_locked');
		}
	} else if (!validateConfidence(picks, weekGames.length, false)) {
		return badRequest('confidence_not_enabled');
	}

	const { results: oldRows } = await db.prepare(`
		SELECT game_id, selection, confidence FROM picks
		WHERE league_id = ? AND user_id = ? AND game_id IN (${placeholders})
	`).bind(league.id, session.user.id, ...picks.map((pick) => pick.gameId)).all();
	const oldByGame = new Map((oldRows || []).map((row) => [row.game_id, row]));
	const statements = [];
	for (const pick of picks) {
		const old = oldByGame.get(pick.gameId) || null;
		if (old && old.selection === pick.selection && old.confidence === pick.confidence) continue;
		statements.push(db.prepare(`
			INSERT INTO picks (
				league_id, user_id, game_id, selection, confidence,
				created_at, updated_at, result, points
			) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)
			ON CONFLICT(league_id, user_id, game_id) DO UPDATE SET
				selection = excluded.selection,
				confidence = excluded.confidence,
				updated_at = excluded.updated_at,
				result = NULL,
				points = NULL
		`).bind(league.id, session.user.id, pick.gameId, pick.selection, pick.confidence, now, now));
		statements.push(db.prepare(`
			INSERT INTO pick_audit (league_id, user_id, game_id, action, old_value, new_value, at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
		`).bind(
			league.id, session.user.id, pick.gameId, old ? 'update' : 'create',
			old ? JSON.stringify({ selection: old.selection, confidence: old.confidence }) : null,
			JSON.stringify({ selection: pick.selection, confidence: pick.confidence }),
			now,
		));
	}
	if (statements.length) await db.batch(statements);
	return Response.json({ ok: true, changed: statements.length / 2, savedAt: now });
}

// POST is accepted as an alias for clients that cannot PUT through a proxy.
export const onRequestPost = onRequestPut;
