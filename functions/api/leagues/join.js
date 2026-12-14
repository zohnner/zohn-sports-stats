// POST /api/leagues/join — join a private league by invite code.
import { parseLeagueSettings } from '../../_pickemCore.js';
import {
	badRequest, cleanDisplayName, requireSession, serializeLeague, unauthorized,
} from '../../_pickemApi.js';

export async function onRequestPost(context) {
	const session = await requireSession(context);
	if (!session) return unauthorized();
	const body = await context.request.json().catch(() => null);
	const inviteCode = String(body?.inviteCode || '').trim().toUpperCase();
	if (!/^[A-Z0-9]{8}$/.test(inviteCode)) return badRequest('invalid_invite_code');

	const db = context.env.USER_DB;
	const league = await db.prepare(`
		SELECT l.*, (SELECT COUNT(*) FROM league_members WHERE league_id = l.id) AS member_count
		FROM leagues l WHERE l.invite_code = ?
	`).bind(inviteCode).first();
	if (!league) return Response.json({ error: 'league_not_found' }, { status: 404 });

	const existing = await db.prepare(`
		SELECT display_name, role FROM league_members WHERE league_id = ? AND user_id = ?
	`).bind(league.id, session.user.id).first();
	if (existing) {
		return Response.json({ league: serializeLeague(league, existing), alreadyMember: true });
	}

	const settings = parseLeagueSettings(league.settings);
	if (Number(league.member_count) >= settings.maxMembers) {
		return Response.json({ error: 'league_full' }, { status: 409 });
	}
	const displayName = cleanDisplayName(body?.displayName);
	if (!displayName) return badRequest('display_name_required');
	await db.prepare(`
		INSERT INTO league_members (league_id, user_id, display_name, role, joined_at)
		VALUES (?, ?, ?, 'member', ?)
	`).bind(league.id, session.user.id, displayName, Date.now()).run();
	league.member_count = Number(league.member_count) + 1;
	return Response.json({
		league: serializeLeague(league, { role: 'member', display_name: displayName }),
	}, { status: 201 });
}
