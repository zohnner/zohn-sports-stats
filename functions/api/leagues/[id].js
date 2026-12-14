// GET /api/leagues/:id — league, members, current week, standings.
import { parseLeagueSettings } from '../../_pickemCore.js';
import {
	getMembers, getMembership, getStandings, getWeekPayload,
	serializeLeague, unauthorized,
} from '../../_pickemApi.js'
import { requireSession } from '../../_pickemSession.js';

export async function onRequestGet(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const db = context.env.USER_DB;
	const league = await getMembership(db, context.params.id, session.user.id);
	if (!league) return Response.json({ error: 'league_not_found' }, { status: 404 });
	const [members, week, seasonStandings] = await Promise.all([
		getMembers(db, league.id),
		getWeekPayload(db, league, session.user.id),
		getStandings(db, league.id, {
			season: league.season,
			seasonType: parseLeagueSettings(league.settings).scope === 'playoffs' ? 3 : undefined,
		}),
	]);
	return Response.json({
		league: serializeLeague(league, league),
		members,
		week,
		seasonStandings,
	});
}
