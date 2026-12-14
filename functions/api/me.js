// D-031 Phase 1 — GET current user + linked sign-in methods; DELETE hard-deletes the
// account. Session-scoped only, per Cipher's spec: "no endpoint accepts a user id from
// the client. Server authorizes from the session only."
import { buildAuth } from './auth/_instance.js';

export async function onRequestGet(context) {
	const auth = buildAuth(context.env);
	const session = await auth.api.getSession({ headers: context.request.headers });
	if (!session) {
		return Response.json({ error: 'not_signed_in' }, { status: 401 });
	}

	const db = context.env.USER_DB;
	const { results: linkedMethods } = await db
		.prepare('SELECT providerId, createdAt FROM account WHERE userId = ?')
		.bind(session.user.id)
		.all();

	return Response.json({
		user: {
			id: session.user.id,
			email: session.user.email,
			name: session.user.name,
			image: session.user.image,
			emailVerified: !!session.user.emailVerified,
			createdAt: session.user.createdAt,
		},
		linkedMethods,
	});
}

// Hard delete. Cipher/Relay spec calls for "requires re-auth; irreversible; confirms
// twice" — the double-confirm is a front-end UX step (js/auth.js); this endpoint's own
// server-side guard is a match against the account's own email in the request body,
// which prevents a stray/CSRF'd DELETE from succeeding silently even with a valid
// session cookie. This is a simplification of "requires re-auth," not the full
// better-auth session-freshness flow (freshSessionMiddleware) — disclosed as a
// fast-follow to tighten once the spike-acceptance pass confirms that API's exact
// behavior against a live session.
export async function onRequestDelete(context) {
	const auth = buildAuth(context.env);
	const session = await auth.api.getSession({ headers: context.request.headers });
	if (!session) {
		return Response.json({ error: 'not_signed_in' }, { status: 401 });
	}

	let body;
	try {
		body = await context.request.json();
	} catch {
		body = {};
	}
	if (!body?.confirmEmail || body.confirmEmail.trim().toLowerCase() !== session.user.email.toLowerCase()) {
		return Response.json({ error: 'confirmation_mismatch' }, { status: 400 });
	}

	const db = context.env.USER_DB;
	// Pick'em leagues (migration 0012): deleting a commissioner must not wipe
	// the league or other members' picks. Transfer commissionership to the
	// earliest-joined remaining member; a league where the departing user is
	// the sole member is deleted with them. Their own membership/picks/audit
	// rows cascade with the user row below; nobody else's do. Guarded so
	// account deletion still works before 0012 is applied.
	try {
		const { results: commissioned } = await db.prepare(
			'SELECT id FROM leagues WHERE commissioner_id = ?',
		).bind(session.user.id).all();
		for (const league of commissioned || []) {
			const successor = await db.prepare(`
				SELECT user_id FROM league_members
				WHERE league_id = ? AND user_id != ?
				ORDER BY joined_at ASC, user_id ASC LIMIT 1
			`).bind(league.id, session.user.id).first();
			if (successor) {
				await db.batch([
					db.prepare('UPDATE leagues SET commissioner_id = ? WHERE id = ?')
						.bind(successor.user_id, league.id),
					db.prepare(`UPDATE league_members SET role = 'commissioner'
						WHERE league_id = ? AND user_id = ?`)
						.bind(league.id, successor.user_id),
				]);
			} else {
				await db.prepare('DELETE FROM leagues WHERE id = ?').bind(league.id).run();
			}
		}
	} catch (error) {
		if (!/no such table/i.test(String(error?.message || error))) throw error;
	}
	// ON DELETE CASCADE off user(id) takes account/session/passkey/follows/preferences/
	// audit_log with it in one statement (migrations/0002_better_auth_canonical_schema.sql).
	// leagues.commissioner_id is SET NULL (0012) as a backstop, never CASCADE.
	await db.prepare('DELETE FROM user WHERE id = ?').bind(session.user.id).run();

	return new Response(null, { status: 204 });
}
