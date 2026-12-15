// D-031 Phase 1 — better-auth catch-all mount. Everything under /api/auth/* (sign-in,
// sign-up, sign-out, social callback, passkey ceremony, magic-link request+verify,
// session) is handled by the library; every other route on the site is untouched.
//
// See docs/auth-*.md for the six reviewed gates this implements against, and
// DECISIONS.md D-031's 2026-08-04 update for the amendments made after installing and
// reading better-auth's actual source (session tokens not hashed at rest — accepted;
// canonical user/session/account/verification/passkey schema — adopted over hand-mapping
// Relay's original naming).
//
// D-257: get-session answers from functions/_session.js when it safely can (no cookie,
// or a valid session that isn't due for its rolling refresh), because building
// better-auth on every page load exceeded the free plan's 10ms CPU (error 1102).
// Every other case still goes to better-auth. Each response keeps the readable
// `ss_signed_in` hint in step with the session cookie.
import { buildAuth } from './_instance.js';
import { fastGetSession, withHint } from '../../_session.js';

export async function onRequest(context) {
	const { request } = context;
	const isGetSession = request.method === 'GET' && new URL(request.url).pathname.endsWith('/get-session');
	if (isGetSession) {
		const fast = await fastGetSession(context);
		if (fast) return fast;
	}
	const auth = buildAuth(context.env);
	return withHint(await auth.handler(request), isGetSession);
}
