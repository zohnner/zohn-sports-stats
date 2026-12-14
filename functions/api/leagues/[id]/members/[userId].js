// DELETE /api/leagues/:id/members/:userId — commissioner removes a member.
// Logic lives in removeMember (functions/_pickemApi.js): picks/audit are
// kept, the invite code is regenerated in the same batch.
import { getMembership, removeMember, unauthorized } from '../../../../_pickemApi.js'
import { requireSession } from '../../../../_pickemSession.js';

export async function onRequestDelete(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const db = context.env.USER_DB;
	const league = await getMembership(db, context.params.id, session.user.id);
	if (!league) return Response.json({ error: 'league_not_found' }, { status: 404 });
	const result = await removeMember(db, league, session.user.id, context.params.userId);
	return Response.json(result.body, { status: result.status });
}
