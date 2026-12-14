// PUT /api/leagues/:id/picks — submit/update the signed-in member's picks.
// Logic lives in submitPicks (functions/_pickemApi.js); this file is the
// session wrapper. POST is an alias for clients that cannot PUT.
import { getMembership, submitPicks, unauthorized } from '../../../_pickemApi.js'
import { requireSession } from '../../../_pickemSession.js';

export async function onRequestPut(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const db = context.env.USER_DB;
	const league = await getMembership(db, context.params.id, session.user.id);
	if (!league) return Response.json({ error: 'league_not_found' }, { status: 404 });
	const body = await context.request.json().catch(() => null);
	const result = await submitPicks(db, league, session.user.id, body);
	return Response.json(result.body, { status: result.status });
}

export const onRequestPost = onRequestPut;
