// GET /api/leagues — leagues the signed-in user belongs to.
// POST /api/leagues — create a private NFL pick'em league.
import { normalizeLeagueSettings } from '../../_pickemCore.js';
import {
	badRequest, cleanDisplayName, makeInviteCode, requireSession,
	serializeLeague, unauthorized,
} from '../../_pickemApi.js';
import { nflverseSeason } from '../../_nflverse.js';

export async function onRequestGet(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const { results } = await context.env.USER_DB.prepare(`
		SELECT l.*, m.display_name, m.role, m.joined_at,
		       (SELECT COUNT(*) FROM league_members WHERE league_id = l.id) AS member_count
		FROM leagues l
		JOIN league_members m ON m.league_id = l.id AND m.user_id = ?
		ORDER BY l.created_at DESC
	`).bind(session.user.id).all();
	return Response.json({
		leagues: (results || []).map((row) => serializeLeague(row, row)),
	});
}

export async function onRequestPost(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const body = await context.request.json().catch(() => null);
	const name = String(body?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
	if (!name) return badRequest('league_name_required');
	const settings = normalizeLeagueSettings(body?.settings);
	// Slice 1 is private leagues only; public discovery is a later phase.
	settings.visibility = 'private';

	// Default season needs no network: Sep+ is the current season, otherwise
	// the season whose playoffs are running (January pool = last year's).
	let season = Number(body?.season);
	if (!Number.isInteger(season)) season = nflverseSeason();

	const db = context.env.USER_DB;
	const now = Date.now();
	const displayName = cleanDisplayName(body?.displayName);
	if (!displayName) return badRequest('display_name_required');
	for (let attempt = 0; attempt < 5; attempt += 1) {
		const id = crypto.randomUUID();
		const inviteCode = makeInviteCode();
		try {
			await db.batch([
				db.prepare(`
					INSERT INTO leagues (id, name, commissioner_id, sport, settings, invite_code, season, created_at)
					VALUES (?, ?, ?, 'nfl', ?, ?, ?, ?)
				`).bind(id, name, session.user.id, JSON.stringify(settings), inviteCode, season, now),
				db.prepare(`
					INSERT INTO league_members (league_id, user_id, display_name, role, joined_at)
					VALUES (?, ?, ?, 'commissioner', ?)
				`).bind(id, session.user.id, displayName, now),
			]);
			return Response.json({
				league: serializeLeague({
					id, name, commissioner_id: session.user.id, sport: 'nfl',
					settings: JSON.stringify(settings), invite_code: inviteCode,
					season, created_at: now, member_count: 1,
				}, { role: 'commissioner', display_name: displayName }),
			}, { status: 201 });
		} catch (error) {
			if (!/unique|constraint/i.test(String(error?.message || error)) || attempt === 4) throw error;
		}
	}
	return Response.json({ error: 'invite_code_collision' }, { status: 503 });
}
