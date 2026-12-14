// GET /api/leagues/:id/week?season=&seasonType=&week=
import {
	getMembership, getWeekPayload, serializeLeague, unauthorized,
} from '../../../_pickemApi.js'
import { requireSession } from '../../../_pickemSession.js';

function optionalInt(value) {
	if (value == null || value === '') return undefined;
	const n = Number(value);
	return Number.isInteger(n) ? n : undefined;
}

export async function onRequestGet(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const db = context.env.USER_DB;
	const league = await getMembership(db, context.params.id, session.user.id);
	if (!league) return Response.json({ error: 'league_not_found' }, { status: 404 });
	const url = new URL(context.request.url);
	const week = await getWeekPayload(db, league, session.user.id, {
		season: optionalInt(url.searchParams.get('season')),
		seasonType: optionalInt(url.searchParams.get('seasonType')),
		week: optionalInt(url.searchParams.get('week')),
	});
	return Response.json({ league: serializeLeague(league, league), week });
}
