// Session lookup for /api/leagues/* routes, split from _pickemApi.js so
// the league logic loads without better-auth: CI installs no packages, and
// tests/pickemRoutes.test.js imports the logic directly (round-3 item 5).
// Authorization always comes from the better-auth session; no route
// accepts a user id from the client.
import { buildAuth } from './api/auth/_instance.js';

export async function requireSession(context) {
	const auth = buildAuth(context.env);
	return auth.api.getSession({ headers: context.request.headers });
}
