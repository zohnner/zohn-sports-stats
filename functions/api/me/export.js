// D-031 Phase 1 — GET /api/me/export. Relay's data-rights spec: "authenticated endpoint
// returns a JSON bundle of all rows for the user (users, auth_accounts, follows,
// preferences; sessions summarized, tokens never included)."
import { buildAuth } from '../auth/_instance.js';

export async function onRequestGet(context) {
	const auth = buildAuth(context.env);
	const session = await auth.api.getSession({ headers: context.request.headers });
	if (!session) {
		return Response.json({ error: 'not_signed_in' }, { status: 401 });
	}

	const db = context.env.USER_DB;
	const uid = session.user.id;

	const [accounts, sessions, follows, prefs, passkeys] = await Promise.all([
		db.prepare('SELECT providerId, accountId, createdAt FROM account WHERE userId = ?').bind(uid).all(),
		// Summarized per Relay's spec — no token column in the export, ever.
		db.prepare('SELECT id, createdAt, expiresAt, ipAddress, userAgent FROM session WHERE userId = ?').bind(uid).all(),
		db.prepare('SELECT sport, entity_type, entity_id, created_at FROM follows WHERE user_id = ?').bind(uid).all(),
		db.prepare('SELECT data, updated_at FROM preferences WHERE user_id = ?').bind(uid).first(),
		db.prepare('SELECT name, deviceType, createdAt FROM passkey WHERE userId = ?').bind(uid).all(),
	]);

	// Pick'em leagues (migration 0012): the user's leagues, memberships,
	// picks and pick-audit entries. Guarded so export still works before
	// 0012 is applied to USER_DB.
	let pickem = { leagues: [], memberships: [], picks: [], pickAudit: [] };
	try {
		const [leagues, memberships, picks, pickAudit] = await Promise.all([
			db.prepare(`
				SELECT l.id, l.name, l.sport, l.settings, l.season, l.created_at,
				       CASE WHEN l.commissioner_id = ? THEN l.invite_code END AS invite_code,
				       l.commissioner_id = ? AS is_commissioner
				FROM leagues l
				JOIN league_members m ON m.league_id = l.id AND m.user_id = ?
				ORDER BY l.created_at ASC
			`).bind(uid, uid, uid).all(),
			db.prepare(`
				SELECT league_id, display_name, role, tiebreaker_total, joined_at, removed_at
				FROM league_members WHERE user_id = ? ORDER BY joined_at ASC
			`).bind(uid).all(),
			db.prepare(`
				SELECT league_id, game_id, selection, confidence, result, points,
				       created_at, updated_at
				FROM picks WHERE user_id = ? ORDER BY league_id ASC, game_id ASC
			`).bind(uid).all(),
			db.prepare(`
				SELECT league_id, game_id, action, old_value, new_value, at
				FROM pick_audit WHERE user_id = ? ORDER BY at ASC, id ASC
			`).bind(uid).all(),
		]);
		pickem = {
			leagues: leagues.results,
			memberships: memberships.results,
			picks: picks.results,
			pickAudit: pickAudit.results,
		};
	} catch (error) {
		if (!/no such table/i.test(String(error?.message || error))) throw error;
	}

	const bundle = {
		exportedAt: new Date().toISOString(),
		user: {
			id: session.user.id,
			email: session.user.email,
			name: session.user.name,
			emailVerified: !!session.user.emailVerified,
			createdAt: session.user.createdAt,
		},
		linkedAccounts: accounts.results,
		passkeys: passkeys.results,
		sessions: sessions.results,
		follows: follows.results,
		preferences: prefs ? JSON.parse(prefs.data || '{}') : {},
		pickemLeagues: pickem,
	};

	return new Response(JSON.stringify(bundle, null, 2), {
		headers: {
			'Content-Type': 'application/json',
			'Content-Disposition': 'attachment; filename="sportstrata-data-export.json"',
		},
	});
}
