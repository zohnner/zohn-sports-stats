// Shared session/membership/standings helpers for /api/leagues/* routes.
// Authorization always comes from the better-auth session; no route accepts
// a user id from the client.
import { buildAuth } from './api/auth/_instance.js';
import { parseLeagueSettings, rankStandings } from './_pickemCore.js';
import { syncAndGrade } from './_pickemSync.js';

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
		inviteCode: membership ? row.invite_code : undefined,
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
		       (SELECT COUNT(*) FROM league_members WHERE league_id = l.id) AS member_count
		FROM leagues l
		JOIN league_members m ON m.league_id = l.id AND m.user_id = ?
		WHERE l.id = ?
	`).bind(userId, leagueId).first();
}

export async function getMembers(db, leagueId) {
	const { results } = await db.prepare(`
		SELECT user_id, display_name, role, joined_at
		FROM league_members WHERE league_id = ?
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
	const filters = [];
	const binds = [leagueId];
	if (season != null) { filters.push('g.season = ?'); binds.push(season); }
	if (seasonType != null) { filters.push('g.season_type = ?'); binds.push(seasonType); }
	if (week != null) { filters.push('g.week = ?'); binds.push(week); }
	const gameFilter = filters.length ? `AND ${filters.join(' AND ')}` : '';
	const { results } = await db.prepare(`
		SELECT m.user_id, m.display_name, m.role,
		       COALESCE(SUM(p.points), 0) AS points,
		       COALESCE(SUM(CASE WHEN p.result = 'win' THEN 1 ELSE 0 END), 0) AS wins,
		       COALESCE(SUM(CASE WHEN p.result = 'loss' THEN 1 ELSE 0 END), 0) AS losses,
		       COALESCE(SUM(CASE WHEN p.result = 'push' THEN 1 ELSE 0 END), 0) AS pushes,
		       COUNT(p.game_id) AS picks_made
		FROM league_members m
		LEFT JOIN picks p ON p.league_id = m.league_id AND p.user_id = m.user_id
		LEFT JOIN pickem_games g ON g.id = p.game_id ${gameFilter}
		WHERE m.league_id = ?
		GROUP BY m.user_id, m.display_name, m.role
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
	})));
}

export function serializeGame(row, now = Date.now()) {
	return {
		id: row.id,
		sport: row.sport,
		season: row.season,
		seasonType: row.season_type,
		week: row.week,
		homeTeam: row.home_team,
		awayTeam: row.away_team,
		homeName: row.home_name,
		awayName: row.away_name,
		kickoffAt: row.kickoff_at,
		spreadHome: row.spread_home,
		spreadDetails: row.spread_details,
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
	let sync = null;
	let syncError = null;
	try {
		sync = await syncAndGrade(db, {
			season: requested.season,
			seasonType: requested.seasonType,
			week: requested.week,
			now,
		});
	} catch (error) {
		// A stale-but-known week beats a blank screen; the payload names the
		// failure so the UI can show the receipt instead of pretending fresh.
		syncError = String(error?.message || error);
	}

	let season = requested.season ?? sync?.season;
	let seasonType = requested.seasonType ?? sync?.seasonType;
	let week = requested.week ?? sync?.week;
	if (season == null || seasonType == null || week == null) {
		const latest = await db.prepare(`
			SELECT season, season_type, week FROM pickem_games
			WHERE sport = 'nfl' ORDER BY kickoff_at DESC LIMIT 1
		`).first();
		if (!latest) {
			return { season: league.season, seasonType: 2, week: null, games: [], myPicks: [], visiblePicks: [], syncError };
		}
		season = latest.season;
		seasonType = latest.season_type;
		week = latest.week;
	}

	const { results: gameRows } = await db.prepare(`
		SELECT * FROM pickem_games
		WHERE sport = 'nfl' AND season = ? AND season_type = ? AND week = ?
		ORDER BY kickoff_at ASC, id ASC
	`).bind(season, seasonType, week).all();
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

	const [weeklyStandings, seasonStandings] = await Promise.all([
		getStandings(db, league.id, { season, seasonType, week }),
		getStandings(db, league.id, { season }),
	]);
	return {
		season,
		seasonType,
		week,
		games,
		myPicks,
		visiblePicks,
		weeklyStandings,
		seasonStandings,
		syncedAt: sync ? now : null,
		syncError,
	};
}

export function cleanDisplayName(value, fallback) {
	const name = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
	return name || String(fallback || 'Player').trim().slice(0, 40) || 'Player';
}

export function makeInviteCode() {
	const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
	const bytes = new Uint8Array(8);
	crypto.getRandomValues(bytes);
	return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
}
