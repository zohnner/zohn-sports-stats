// Session lookup for /api/leagues/* routes, split from _pickemApi.js so
// the league logic loads without better-auth: CI installs no packages, and
// tests/pickemRoutes.test.js imports the logic directly (round-3 item 5).
// Authorization always comes from the signed session cookie, read by
// functions/_session.js (D-257); no route accepts a user id from the client.
import { getSession } from './_session.js';

export async function requireSession(context) {
	return getSession(context);
}
