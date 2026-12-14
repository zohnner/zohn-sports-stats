// Shared session/membership/standings helpers for /api/leagues/* routes.
// Authorization always comes from the better-auth session; no route accepts
// a user id from the client.
import { buildAuth } from './api/auth/_instance.js';
import {
	defaultWeekForScope, normalizeLeagueSettings, parseLeagueSettings,
	rankStandings, roundMultiplier,
} from './_pickemCore.js';
import { nflverseSeason } from './_nflverse.js';

// NFLVERSE_CREDIT (functions/_nflverse.js) in the form the client renders:
// schedule/spread/score data is nflverse CC-BY 4.0 and must be credited
// wherever it appears.
export const DATA_CREDIT = { label: 'Data: nflverse (CC-BY 4.0)', url: 'https://github.com/nflverse' };

export async function requireSession(context) {
	const auth = buildAuth(context.env);
	return auth.api.getSession({ headers: context.request.headers });
}

export function unauthorized() {
	return Response.json({ error: 'not_signed_in' }, { status: 401 });
}

export function badRequest(error) {
	return Response.json({ error }, { status: 400 });
}

export function serializeLeague(row, membership = null) {
	if (!row) return null;
	return {
		id: row.id,
		name: row.name,
		commissionerId: row.commissioner_id,
		sport: row.sport,
		settings: parseLeagueSettings(row.settings),
		// Commissioner only (Zohn, 2026-12-13): members never receive the code.
		inviteCode: membership?.role === 'commissioner' ? row.invite_code : undefined,
		season: row.season,
		createdAt: row.created_at,
		memberCount: row.member_count == null ? undefined : Number(row.member_count),
		role: membership?.role,
		displayName: membership?.display_name,
	};
}

export async function getMembership(db, leagueId, userId) {
	return db.prepare(`
		SELECT l.*, m.display_name, m.role, m.joined_at,
		       (SELECT COUNT(*) FROM league_members
		         WHERE league_id = l.id AND removed_at IS NULL) AS member_count
		FROM leagues l
		JOIN league_members m ON m.league_id = l.id AND m.user_id = ? AND m.removed_at IS NULL
		WHERE l.id = ?
	`).bind(userId, leagueId).first();
}

export async function getMembers(db, leagueId) {
	const { results } = await db.prepare(`
		SELECT user_id, display_name, role, joined_at
		FROM league_members WHERE league_id = ? AND removed_at IS NULL
		ORDER BY joined_at ASC, display_name ASC
	`).bind(leagueId).all();
	return (results || []).map((row) => ({
		userId: row.user_id,
		displayName: row.display_name,
		role: row.role,
		joinedAt: row.joined_at,
	}));
}

export async function getStandings(db, leagueId, { season, seasonType, week } = {}) {
	// Super Bowl total-points tiebreaker: applies to season standings once
	// the Super Bowl is final. Distance is attached per member below; a
	// missing guess sorts behind any guess (see compareStandings).
	let sbTotal = null;
	if (season != null && week == null) {
		const sb = await db.prepare(`
			SELECT home_score, away_score FROM pickem_games
			WHERE sport = 'nfl' AND season = ? AND round = 'SB' AND status = 'final'
			  AND home_score IS NOT NULL AND away_score IS NOT NULL
			LIMIT 1
		`).bind(season).first();
		if (sb) sbTotal = Number(sb.home_score) + Number(sb.away_score);
	}
	const filters = [];
	const binds = [leagueId];
	if (season != null) { filters.push('g.season = ?'); binds.push(season); }
	if (seasonType != null) { filters.push('g.season_type = ?'); binds.push(seasonType); }
	if (week != null) { filters.push('g.week = ?'); binds.push(week); }
	const gameFilter = filters.length ? `AND ${filters.join(' AND ')}` : '';
	// The season/week filter sits on the LEFT JOIN to pickem_games, so a pick
	// outside the filter still joins with g.id NULL. Every aggregate must be
	// gated on g.id IS NOT NULL or weekly standings show all-time points
	// (PR #406 round-2 review, item 1). Members with no matching picks keep
	// their row via the LEFT JOINs.
	const { results } = await db.prepare(`
		SELECT m.user_id, m.display_name, m.role, m.tiebreaker_total,
		       COALESCE(SUM(CASE WHEN g.id IS NOT NULL THEN p.points ELSE 0 END), 0) AS points,
		       COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND p.result = 'win' THEN 1 ELSE 0 END), 0) AS wins,
		       COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND p.result = 'loss' THEN 1 ELSE 0 END), 0) AS losses,
		       COALESCE(SUM(CASE WHEN g.id IS NOT NULL AND p.result = 'push' THEN 1 ELSE 0 END), 0) AS pushes,
		       COUNT(g.id) AS picks_made
		FROM league_members m
		LEFT JOIN picks p ON p.league_id = m.league_id AND p.user_id = m.user_id
		LEFT JOIN pickem_games g ON g.id = p.game_id ${gameFilter}
		WHERE m.league_id = ? AND m.removed_at IS NULL
		GROUP BY m.user_id, m.display_name, m.role, m.tiebreaker_total
	`).bind(...binds.slice(1), leagueId).all();
	// The filter binds belong to the JOIN above; leagueId is the final WHERE bind.
	return rankStandings((results || []).map((row) => ({
		userId: row.user_id,
		displayName: row.display_name,
		role: row.role,
		points: Number(row.points || 0),
		wins: Number(row.wins || 0),
		losses: Number(row.losses || 0),
		pushes: Number(row.pushes || 0),
		picksMade: Number(row.picks_made || 0),
		tiebreakerTotal: row.tiebreaker_total == null ? null : Number(row.tiebreaker_total),
		tiebreakDistance: sbTotal == null || row.tiebreaker_total == null
			? null
			: Math.abs(Number(row.tiebreaker_total) - sbTotal),
	})));
}

export function serializeGame(row, now = Date.now()) {
	return {
		id: row.id,
		espnId: row.espn_id || null,
		sport: row.sport,
		season: row.season,
		seasonType: row.season_type,
		week: row.week,
		round: row.round || null,
		multiplier: roundMultiplier(row.round),
		homeTeam: row.home_team,
		awayTeam: row.away_team,
		homeName: row.home_name,
		awayName: row.away_name,
		kickoffAt: row.kickoff_at,
		spreadHome: row.spread_home,
		spreadDetails: row.spread_details,
		freezeAt: row.freeze_at,
		spreadFrozenAt: row.spread_frozen_at,
		spreadProvisional: row.spread_home != null && row.spread_frozen_at == null,
		homeScore: row.home_score,
		awayScore: row.away_score,
		status: row.status,
		locked: now >= row.kickoff_at,
		source: row.source,
		syncedAt: row.synced_at,
	};
}

export async function getWeekPayload(db, league, userId, requested = {}) {
	const now = Date.now();
	// NO sync in page requests (free-tier CPU: unzip+parse alone exceeds
	// the 10ms budget). GitHub Actions parses and POSTs to the grade
	// endpoint; pages read stored rows and report the last successful
	// check from pickem_sync_state.
	const syncState = await db.prepare(
		'SELECT last_checked_at, last_fetch_at, last_error FROM pickem_sync_state WHERE id = 1',
	).first().catch(() => null);
	const syncError = syncState?.last_error || null;
	const syncedAt = syncState?.last_checked_at ?? syncState?.last_fetch_at ?? null;

	// A league plays its own season; ignore any other season requested.
	const season = league.season;
	const settings = parseLeagueSettings(league.settings);
	let seasonType = requested.seasonType;
	let week = requested.week;
	// Playoff-only leagues never serve a regular-season sheet (item 5).
	if (settings.scope === 'playoffs') seasonType = 3;
	if (seasonType == null || week == null) {
		const { results: seasonGames } = await db.prepare(`
			SELECT season_type, week, round, kickoff_at FROM pickem_games
			WHERE sport = 'nfl' AND season = ?
		`).bind(season).all();
		const current = defaultWeekForScope((seasonGames || []).map((row) => ({
			seasonType: row.season_type, week: row.week, round: row.round, kickoffAt: row.kickoff_at,
		})), settings.scope, now);
		if (!current) {
			return {
				season, seasonType: settings.scope === 'playoffs' ? 3 : 2, week: null, round: null,
				games: [], myPicks: [], visiblePicks: [], weeklyStandings: [],
				seasonStandings: await getStandings(db, league.id, {
					season, seasonType: settings.scope === 'playoffs' ? 3 : undefined,
				}),
				tiebreaker: null, availableWeeks: [], dataCredit: DATA_CREDIT, syncedAt, syncError,
			};
		}
		seasonType = seasonType ?? current.seasonType;
		week = week ?? current.week;
	}

	let { results: gameRows } = await db.prepare(`
		SELECT * FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND season_type = ? AND week = ?
		ORDER BY kickoff_at ASC, id ASC
	`).bind(season, seasonType, week).all();
	if (!(gameRows || []).length && requested.week != null) {
		// Requested week has no games in scope (e.g. week 15 in a
		// playoffs-only league, where Wild Card is week 19): fall back to
		// the default week instead of an empty sheet (review item 6).
		const { results: seasonGames } = await db.prepare(`
			SELECT season_type, week, round, kickoff_at FROM pickem_games
			WHERE sport = 'nfl' AND season = ?
		`).bind(season).all();
		const current = defaultWeekForScope((seasonGames || []).map((row) => ({
			seasonType: row.season_type, week: row.week, round: row.round, kickoffAt: row.kickoff_at,
		})), settings.scope, now);
		if (current && (current.seasonType !== seasonType || current.week !== week)) {
			seasonType = current.seasonType;
			week = current.week;
			({ results: gameRows } = await db.prepare(`
				SELECT * FROM pickem_games
				WHERE sport = 'nfl' AND season = ? AND season_type = ? AND week = ?
				ORDER BY kickoff_at ASC, id ASC
			`).bind(season, seasonType, week).all());
		}
	}
	// Named weeks for the picker: rounds by name, regular weeks by number.
	const { results: weekRows } = await db.prepare(`
		SELECT season_type, week, round, MIN(kickoff_at) AS first_kickoff
		FROM pickem_games WHERE sport = 'nfl' AND season = ?
		${settings.scope === 'playoffs' ? 'AND season_type = 3' : ''}
		GROUP BY season_type, week, round
		ORDER BY first_kickoff ASC
	`).bind(season).all();
	const availableWeeks = (weekRows || []).map((row) => ({
		seasonType: row.season_type,
		week: row.week,
		round: row.round || null,
		firstKickoff: row.first_kickoff,
	}));
	const games = (gameRows || []).map((row) => serializeGame(row, now));
	const gameIds = games.map((game) => game.id);
	let myPicks = [];
	let visiblePicks = [];
	if (gameIds.length) {
		const placeholders = gameIds.map(() => '?').join(',');
		const { results: pickRows } = await db.prepare(`
			SELECT p.user_id, m.display_name, p.game_id, p.selection, p.confidence,
			       p.result, p.points, p.updated_at, g.kickoff_at
			FROM picks p
			JOIN league_members m ON m.league_id = p.league_id AND m.user_id = p.user_id
			 AND m.removed_at IS NULL
			JOIN pickem_games g ON g.id = p.game_id
			WHERE p.league_id = ? AND p.game_id IN (${placeholders})
			ORDER BY m.display_name ASC, g.kickoff_at ASC
		`).bind(league.id, ...gameIds).all();
		const serializePick = (row) => ({
			userId: row.user_id,
			displayName: row.display_name,
			gameId: row.game_id,
			selection: row.selection,
			confidence: row.confidence,
			result: row.result,
			points: row.points,
			updatedAt: row.updated_at,
		});
		myPicks = (pickRows || []).filter((row) => row.user_id === userId).map(serializePick);
		// Other members' picks become visible only once that game locks.
		visiblePicks = (pickRows || [])
			.filter((row) => row.user_id === userId || now >= row.kickoff_at)
			.map(serializePick);
	}

	// Super Bowl total-points tiebreaker: the caller's own guess is always
	// returned; other members' guesses appear only after Super Bowl kickoff,
	// same visibility rule as picks. Locked once the SB game kicks off (the
	// row may not exist in nflverse until the matchup is set; until then the
	// guess is necessarily still open).
	const sbGame = await db.prepare(`
		SELECT kickoff_at, status, home_score, away_score FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND round = 'SB' LIMIT 1
	`).bind(season).first();
	const tiebreakerLocked = sbGame ? now >= sbGame.kickoff_at : false;
	const { results: memberRows } = await db.prepare(`
		SELECT user_id, display_name, tiebreaker_total FROM league_members
		WHERE league_id = ? AND removed_at IS NULL
	`).bind(league.id).all();
	const mine = (memberRows || []).find((row) => row.user_id === userId);
	const tiebreaker = {
		myGuess: mine?.tiebreaker_total == null ? null : Number(mine.tiebreaker_total),
		locked: tiebreakerLocked,
		actualTotal: sbGame?.status === 'final' && sbGame.home_score != null && sbGame.away_score != null
			? Number(sbGame.home_score) + Number(sbGame.away_score)
			: null,
		guesses: tiebreakerLocked
			? (memberRows || []).map((row) => ({
				userId: row.user_id,
				displayName: row.display_name,
				guess: row.tiebreaker_total == null ? null : Number(row.tiebreaker_total),
			}))
			: [],
	};

	const [weeklyStandings, seasonStandings] = await Promise.all([
		getStandings(db, league.id, { season, seasonType, week }),
		// Season standings respect league scope: a playoff-only league's
		// season is the postseason, however many regular-season picks exist.
		getStandings(db, league.id, {
			season, seasonType: settings.scope === 'playoffs' ? 3 : undefined,
		}),
	]);
	return {
		season,
		seasonType,
		week,
		round: games[0]?.round || null,
		games,
		myPicks,
		visiblePicks,
		weeklyStandings,
		seasonStandings,
		tiebreaker,
		availableWeeks,
		dataCredit: DATA_CREDIT,
		syncedAt,
		syncError,
	};
}

// PUT /api/leagues/:id/picks logic (route file is the session wrapper).
// The batch is atomic at the validation level: any locked or invalid pick
// rejects the whole submission, so a partial sheet can never slip through.
// Confidence is validated against the FULL resulting week (stored picks
// merged with submitted ones — review item 2) and backed by a unique index
// so concurrent submissions cannot both store the same value.
export async function submitPicks(db, league, userId, body, now = Date.now()) {
	const fail = (status, error, extra = {}) => ({ status, body: { error, ...extra } });
	// Optional Super Bowl total-points tiebreaker guess (playoff pools). May
	// ride along with a pick sheet or be submitted on its own.
	const tiebreakerTotal = body?.tiebreakerTotal == null ? null : Number(body.tiebreakerTotal);
	if (tiebreakerTotal != null
		&& (!Number.isInteger(tiebreakerTotal) || tiebreakerTotal < 0 || tiebreakerTotal > 200)) {
		return fail(400, 'invalid_tiebreaker');
	}
	const submitted = Array.isArray(body?.picks) ? body.picks : null;
	if (!submitted || submitted.length > 32 || (submitted.length === 0 && tiebreakerTotal == null)) {
		return fail(400, 'invalid_picks');
	}
	const picks = submitted.map((pick) => ({
		gameId: String(pick?.gameId || ''),
		selection: pick?.selection,
		confidence: pick?.confidence == null ? null : Number(pick.confidence),
	}));
	if (picks.some((pick) => !pick.gameId || !['home', 'away'].includes(pick.selection))) {
		return fail(400, 'invalid_picks');
	}
	if (new Set(picks.map((pick) => pick.gameId)).size !== picks.length) {
		return fail(400, 'duplicate_game_pick');
	}

	const placeholders = picks.map(() => '?').join(',');
	const games = picks.length ? (await db.prepare(`
		SELECT * FROM pickem_games WHERE id IN (${placeholders})
	`).bind(...picks.map((pick) => pick.gameId)).all()).results : [];
	if (!games || games.length !== picks.length) return fail(400, 'unknown_game');
	const gameById = new Map(games.map((game) => [game.id, game]));
	const weekKeys = new Set(games.map((game) => `${game.season}:${game.season_type}:${game.week}`));
	if (weekKeys.size > 1) return fail(400, 'picks_span_multiple_weeks');
	const [season, seasonType, week] = picks.length
		? [...weekKeys][0].split(':').map(Number)
		: [league.season, null, null];
	if (season !== league.season) return fail(400, 'wrong_season');
	const settings = parseLeagueSettings(league.settings);
	// Playoff-only leagues accept postseason picks only (review item 5).
	if (picks.length && settings.scope === 'playoffs' && seasonType !== 3) {
		return fail(400, 'playoffs_only');
	}
	const locked = picks.filter((pick) => now >= gameById.get(pick.gameId).kickoff_at);
	if (locked.length) {
		return fail(409, 'pick_locked', { lockedGameIds: locked.map((pick) => pick.gameId) });
	}
	// ATS picks open only once the line is frozen (review item 9): picking
	// against a provisional line that can still move is picking blind.
	// Straight-up leagues can pick any time before kickoff.
	if (settings.mode === 'ats') {
		const unfrozen = picks.filter((pick) => gameById.get(pick.gameId).spread_frozen_at == null);
		if (unfrozen.length) {
			return fail(409, 'spread_not_frozen', { gameIds: unfrozen.map((pick) => pick.gameId) });
		}
	}

	const { results: weekGames } = picks.length ? await db.prepare(`
		SELECT id, kickoff_at FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND season_type = ? AND week = ?
	`).bind(season, seasonType, week).all() : { results: [] };
	const { results: existingRows } = picks.length ? await db.prepare(`
		SELECT game_id, selection, confidence FROM picks
		WHERE league_id = ? AND user_id = ? AND season = ? AND season_type = ? AND week = ?
	`).bind(league.id, userId, season, seasonType, week).all() : { results: [] };
	const existingByGame = new Map((existingRows || []).map((row) => [row.game_id, row]));

	if (picks.length && settings.confidence) {
		const gameCount = weekGames.length;
		if (picks.some((pick) => !Number.isInteger(pick.confidence)
			|| pick.confidence < 1 || pick.confidence > gameCount)) {
			return fail(400, 'invalid_confidence');
		}
		const submittedIds = new Set(picks.map((pick) => pick.gameId));
		const kickoffByGame = new Map(weekGames.map((game) => [game.id, game.kickoff_at]));
		// Values locked on earlier kickoffs stay reserved.
		const lockedValues = new Set((existingRows || [])
			.filter((row) => now >= kickoffByGame.get(row.game_id) && !submittedIds.has(row.game_id))
			.map((row) => row.confidence));
		if (picks.some((pick) => lockedValues.has(pick.confidence))) {
			return fail(400, 'confidence_already_locked');
		}
		// A locked game the member never picked costs the lowest available
		// confidence value (review item 3): those values are reserved too, so
		// skipping Thursday cannot be converted into a free top value later.
		const missedLocked = weekGames.filter((game) => now >= game.kickoff_at
			&& !existingByGame.has(game.id)).length;
		const missedReserved = new Set();
		for (let value = 1; missedReserved.size < missedLocked && value <= gameCount; value += 1) {
			if (!lockedValues.has(value)) missedReserved.add(value);
		}
		if (picks.some((pick) => missedReserved.has(pick.confidence))) {
			return fail(400, 'confidence_reserved_for_missed');
		}
		// Full resulting week: stored picks merged with submitted ones must
		// hold unique values. (Three separate requests each storing 16 was
		// the review repro; only checking locked reservations missed it.)
		const merged = new Map();
		for (const row of existingRows || []) {
			if (!submittedIds.has(row.game_id)) merged.set(row.game_id, row.confidence);
		}
		for (const pick of picks) merged.set(pick.gameId, pick.confidence);
		const values = [...merged.values()];
		if (new Set(values).size !== values.length) return fail(400, 'invalid_confidence');
	} else if (picks.length && picks.some((pick) => pick.confidence != null)) {
		return fail(400, 'confidence_not_enabled');
	}

	const statements = [];
	let changed = 0;
	// Two-phase confidence write: clear values on changed existing picks
	// first so swapping two values inside one batch cannot trip the unique
	// index mid-batch. D1 batch is transactional; the index is the
	// concurrency backstop, this ordering is the same-request one.
	for (const pick of picks) {
		const old = existingByGame.get(pick.gameId) || null;
		if (old && old.selection === pick.selection && old.confidence === pick.confidence) continue;
		changed += 1;
		if (old && settings.confidence) {
			statements.push(db.prepare(`
				UPDATE picks SET confidence = NULL
				WHERE league_id = ? AND user_id = ? AND game_id = ?
			`).bind(league.id, userId, pick.gameId));
		}
	}
	for (const pick of picks) {
		const old = existingByGame.get(pick.gameId) || null;
		if (old && old.selection === pick.selection && old.confidence === pick.confidence) continue;
		statements.push(db.prepare(`
			INSERT INTO picks (
				league_id, user_id, game_id, season, season_type, week,
				selection, confidence, created_at, updated_at, result, points
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
			ON CONFLICT(league_id, user_id, game_id) DO UPDATE SET
				selection = excluded.selection,
				confidence = excluded.confidence,
				updated_at = excluded.updated_at,
				result = NULL,
				points = NULL
		`).bind(
			league.id, userId, pick.gameId, season, seasonType, week,
			pick.selection, pick.confidence, now, now,
		));
		statements.push(db.prepare(`
			INSERT INTO pick_audit (league_id, user_id, game_id, action, old_value, new_value, at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
		`).bind(
			league.id, userId, pick.gameId, old ? 'update' : 'create',
			old ? JSON.stringify({ selection: old.selection, confidence: old.confidence }) : null,
			JSON.stringify({ selection: pick.selection, confidence: pick.confidence }),
			now,
		));
	}
	let tiebreakerChanged = false;
	if (tiebreakerTotal != null) {
		// Locks at Super Bowl kickoff. The SB row may not exist in nflverse
		// until the matchup is set; until then the guess is still open.
		const sbGame = await db.prepare(`
			SELECT kickoff_at FROM pickem_games
			WHERE sport = 'nfl' AND season = ? AND round = 'SB' LIMIT 1
		`).bind(league.season).first();
		if (sbGame && now >= sbGame.kickoff_at) return fail(409, 'tiebreaker_locked');
		const member = await db.prepare(`
			SELECT tiebreaker_total FROM league_members WHERE league_id = ? AND user_id = ?
		`).bind(league.id, userId).first();
		if (member?.tiebreaker_total !== tiebreakerTotal) {
			tiebreakerChanged = true;
			statements.push(db.prepare(`
				UPDATE league_members SET tiebreaker_total = ?
				WHERE league_id = ? AND user_id = ?
			`).bind(tiebreakerTotal, league.id, userId));
			statements.push(db.prepare(`
				INSERT INTO pick_audit (league_id, user_id, game_id, action, old_value, new_value, at)
				VALUES (?, ?, NULL, 'tiebreaker', ?, ?, ?)
			`).bind(
				league.id, userId,
				member?.tiebreaker_total == null ? null : JSON.stringify({ tiebreakerTotal: member.tiebreaker_total }),
				JSON.stringify({ tiebreakerTotal }),
				now,
			));
		}
	}
	if (statements.length) {
		try {
			await db.batch(statements);
		} catch (error) {
			// Unique-index backstop: a concurrent submission stored one of
			// these confidence values between validation and write.
			if (/unique|constraint/i.test(String(error?.message || error))) {
				return fail(409, 'confidence_conflict');
			}
			throw error;
		}
	}
	return { status: 200, body: { ok: true, changed, tiebreakerChanged, savedAt: now } };
}

// POST /api/leagues logic (route file is the session wrapper). Returns
// { status, body } so route-logic tests can drive it against SQLite.
export async function createLeague(db, userId, body, now = Date.now()) {
	const name = String(body?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
	if (!name) return { status: 400, body: { error: 'league_name_required' } };
	const displayName = cleanDisplayName(body?.displayName);
	if (!displayName) return { status: 400, body: { error: 'display_name_required' } };
	const settings = normalizeLeagueSettings(body?.settings);
	// Slice 1 is private leagues only; public discovery is a later phase.
	settings.visibility = 'private';
	// Only the current season can be created (review item 11): Sep+ is the
	// current season, otherwise the season whose playoffs are running
	// (January pool = last year's season number).
	const currentSeason = nflverseSeason(new Date(now));
	let season = Number(body?.season);
	if (!Number.isInteger(season)) season = currentSeason;
	if (season !== currentSeason) return { status: 400, body: { error: 'invalid_season' } };
	for (let attempt = 0; attempt < 5; attempt += 1) {
		const id = crypto.randomUUID();
		const inviteCode = makeInviteCode();
		try {
			await db.batch([
				db.prepare(`
					INSERT INTO leagues (id, name, commissioner_id, sport, settings, invite_code, season, created_at)
					VALUES (?, ?, ?, 'nfl', ?, ?, ?, ?)
				`).bind(id, name, userId, JSON.stringify(settings), inviteCode, season, now),
				db.prepare(`
					INSERT INTO league_members (league_id, user_id, display_name, role, joined_at)
					VALUES (?, ?, ?, 'commissioner', ?)
				`).bind(id, userId, displayName, now),
			]);
			return {
				status: 201,
				body: {
					league: serializeLeague({
						id, name, commissioner_id: userId, sport: 'nfl',
						settings: JSON.stringify(settings), invite_code: inviteCode,
						season, created_at: now, member_count: 1,
					}, { role: 'commissioner', display_name: displayName }),
				},
			};
		} catch (error) {
			if (!/unique|constraint/i.test(String(error?.message || error)) || attempt === 4) throw error;
		}
	}
	return { status: 503, body: { error: 'invite_code_collision' } };
}

// POST /api/leagues/join logic. A removed member who is given the NEW
// invite code by the commissioner rejoins with picks intact — that is the
// undo path for an accidental removal. The old code stops working at
// removal because the code is regenerated then.
export async function joinLeague(db, userId, body, now = Date.now()) {
	const fail = (status, error) => ({ status, body: { error } });
	const inviteCode = String(body?.inviteCode || '').trim().toUpperCase();
	if (!/^[A-Z0-9]{8}$/.test(inviteCode)) return fail(400, 'invalid_invite_code');
	const league = await db.prepare(`
		SELECT l.*, (SELECT COUNT(*) FROM league_members
		              WHERE league_id = l.id AND removed_at IS NULL) AS member_count
		FROM leagues l WHERE l.invite_code = ?
	`).bind(inviteCode).first();
	if (!league) return fail(404, 'league_not_found');
	const existing = await db.prepare(`
		SELECT display_name, role, removed_at FROM league_members
		WHERE league_id = ? AND user_id = ?
	`).bind(league.id, userId).first();
	if (existing && existing.removed_at == null) {
		return {
			status: 200,
			body: { league: serializeLeague(league, existing), alreadyMember: true },
		};
	}
	const settings = parseLeagueSettings(league.settings);
	if (Number(league.member_count) >= settings.maxMembers) return fail(409, 'league_full');
	const displayName = cleanDisplayName(body?.displayName);
	if (!displayName) return fail(400, 'display_name_required');
	// Display names are unique among active members (review item 8): two
	// Bobs merge in every name-keyed view. Partial unique index backs this.
	const nameTaken = await db.prepare(`
		SELECT user_id FROM league_members
		WHERE league_id = ? AND display_name = ? COLLATE NOCASE
		  AND removed_at IS NULL AND user_id != ?
	`).bind(league.id, displayName, userId).first();
	if (nameTaken) return fail(409, 'display_name_taken');
	if (existing) {
		await db.batch([
			db.prepare(`
				UPDATE league_members
				SET removed_at = NULL, removed_by = NULL, display_name = ?, role = 'member'
				WHERE league_id = ? AND user_id = ?
			`).bind(displayName, league.id, userId),
			db.prepare(`
				INSERT INTO pick_audit (league_id, user_id, game_id, action, old_value, new_value, at)
				VALUES (?, ?, NULL, 'member_rejoined', NULL, ?, ?)
			`).bind(league.id, userId, JSON.stringify({ displayName }), now),
		]);
	} else {
		await db.prepare(`
			INSERT INTO league_members (league_id, user_id, display_name, role, joined_at)
			VALUES (?, ?, ?, 'member', ?)
		`).bind(league.id, userId, displayName, now).run();
	}
	league.member_count = Number(league.member_count) + 1;
	return {
		status: 201,
		body: { league: serializeLeague(league, { role: 'member', display_name: displayName }) },
	};
}

// DELETE /api/leagues/:id/members/:userId logic (review item 12).
// Commissioner-only, enforced here on the server. The membership row,
// picks and audit rows are kept (removed_at stamp); the invite code is
// regenerated in the same batch so the removed member cannot walk back
// in with the code they joined with.
export async function removeMember(db, league, actorId, targetUserId, now = Date.now()) {
	const fail = (status, error) => ({ status, body: { error } });
	if (league.role !== 'commissioner') return fail(403, 'commissioner_only');
	if (targetUserId === actorId) return fail(400, 'commissioner_cannot_remove_self');
	const target = await db.prepare(`
		SELECT display_name, role FROM league_members
		WHERE league_id = ? AND user_id = ? AND removed_at IS NULL
	`).bind(league.id, targetUserId).first();
	if (!target) return fail(404, 'member_not_found');
	for (let attempt = 0; attempt < 5; attempt += 1) {
		const inviteCode = makeInviteCode();
		try {
			await db.batch([
				db.prepare(`
					UPDATE league_members SET removed_at = ?, removed_by = ?
					WHERE league_id = ? AND user_id = ?
				`).bind(now, actorId, league.id, targetUserId),
				db.prepare('UPDATE leagues SET invite_code = ? WHERE id = ?')
					.bind(inviteCode, league.id),
				db.prepare(`
					INSERT INTO pick_audit (league_id, user_id, game_id, action, old_value, new_value, at)
					VALUES (?, ?, NULL, 'member_removed', NULL, ?, ?)
				`).bind(
					league.id, actorId,
					JSON.stringify({ removedUserId: targetUserId, displayName: target.display_name }),
					now,
				),
			]);
			return { status: 200, body: { ok: true, inviteCode } };
		} catch (error) {
			if (!/unique|constraint/i.test(String(error?.message || error)) || attempt === 4) throw error;
		}
	}
	return fail(503, 'invite_code_collision');
}

// League display names are chosen by the member at create/join and are the
// only identity other members see. Never fall back to user.name or email:
// better-auth can default name to the email prefix, which would leak it to
// the whole league. Returns null when missing; routes reject with 400.
export function cleanDisplayName(value) {
	const name = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
	return name || null;
}

export function makeInviteCode() {
	const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
	const bytes = new Uint8Array(8);
	crypto.getRandomValues(bytes);
	return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
}

// Account deletion (functions/api/me.js): deleting a commissioner must not
// wipe the league or other members' picks. Transfer commissionership to
// the earliest-joined ACTIVE member — a removed member must never inherit
// it (round-3 review item 4: remove Bob, delete Ann, and Bob became
// commissioner while still removed, leaving nobody able to manage the
// league). If no active member remains, the league deletes with the
// account. The departing user's own membership/picks/audit cascade with
// their user row; nobody else's do.
export async function transferCommissionership(db, userId) {
	const { results: commissioned } = await db.prepare(
		'SELECT id FROM leagues WHERE commissioner_id = ?',
	).bind(userId).all();
	for (const league of commissioned || []) {
		const successor = await db.prepare(`
			SELECT user_id FROM league_members
			WHERE league_id = ? AND user_id != ? AND removed_at IS NULL
			ORDER BY joined_at ASC, user_id ASC LIMIT 1
		`).bind(league.id, userId).first();
		if (successor) {
			await db.batch([
				db.prepare('UPDATE leagues SET commissioner_id = ? WHERE id = ?')
					.bind(successor.user_id, league.id),
				db.prepare(`UPDATE league_members SET role = 'commissioner'
					WHERE league_id = ? AND user_id = ?`)
					.bind(league.id, successor.user_id),
			]);
		} else {
			await db.prepare('DELETE FROM leagues WHERE id = ?').bind(league.id).run();
		}
	}
}
