// Pick'em grading cron. Pages has no scheduled() handler, so this follows
// the sibling-Worker pattern of worker/auth-purge.js: a standalone Worker
// bound to the same USER_DB, syncing the current NFL scoreboard and grading
// final games idempotently. Standings are computed from picks at read time,
// so grading picks is the whole job — there is no standings table to drift.
import { syncAndGrade } from '../functions/_pickemSync.js';

export default {
	async scheduled(event, env, ctx) {
		ctx.waitUntil(syncAndGrade(env.USER_DB));
	},

	// Manual trigger for local testing / incident recovery, secret-gated the
	// same way auth-purge gates its /__run endpoint.
	async fetch(request, env) {
		if (new URL(request.url).pathname !== '/__run') {
			return new Response('not found', { status: 404 });
		}
		if (!env.PICKEM_GRADE_SECRET) {
			return new Response('PICKEM_GRADE_SECRET not configured', { status: 503 });
		}
		if (!_timingSafeEqual(request.headers.get('X-Pickem-Secret') || '', env.PICKEM_GRADE_SECRET)) {
			return new Response('unauthorized', { status: 401 });
		}
		return Response.json(await syncAndGrade(env.USER_DB));
	},
};

function _timingSafeEqual(a, b) {
	const bufA = new TextEncoder().encode(a);
	const bufB = new TextEncoder().encode(b);
	const len = Math.max(bufA.length, bufB.length, 1);
	let diff = bufA.length ^ bufB.length;
	for (let i = 0; i < len; i += 1) {
		diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
	}
	return diff === 0;
}
