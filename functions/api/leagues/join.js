// POST /api/leagues/join — join a private league by invite code.
// Logic lives in joinLeague (functions/_pickemApi.js).
import { joinLeague, requireSession, unauthorized } from '../../_pickemApi.js';

export async function onRequestPost(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const body = await context.request.json().catch(() => null);
	const result = await joinLeague(context.env.USER_DB, session.user.id, body);
	return Response.json(result.body, { status: result.status });
}
