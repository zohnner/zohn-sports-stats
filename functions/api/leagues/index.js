// GET /api/leagues — leagues the signed-in user belongs to.
// POST /api/leagues — create a private NFL pick'em league.
import { createLeague, serializeLeague, unauthorized } from '../../_pickemApi.js'
import { requireSession } from '../../_pickemSession.js';

export async function onRequestGet(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const { results } = await context.env.USER_DB.prepare(`
		SELECT l.*, m.display_name, m.role, m.joined_at,
		       (SELECT COUNT(*) FROM league_members WHERE league_id = l.id AND removed_at IS NULL) AS member_count
		FROM leagues l
		JOIN league_members m ON m.league_id = l.id AND m.user_id = ? AND m.removed_at IS NULL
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
	const result = await createLeague(context.env.USER_DB, session.user.id, body);
	return Response.json(result.body, { status: result.status });
}
