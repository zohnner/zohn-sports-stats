// POST /api/leagues/grade — manual sync/grade trigger for operators.
// The scheduled Worker (worker/pickem-grade.js) is the normal path. This
// endpoint exists for local smoke tests and incident recovery, so it is
// secret-gated rather than session-gated: set PICKEM_GRADE_SECRET in the
// Pages environment and send it as X-Pickem-Secret. Without the secret
// configured it refuses to run.
import { gradeFinalGames, syncAndGrade } from '../../_pickemSync.js';

function timingSafeEqual(a, b) {
	const left = new TextEncoder().encode(String(a || ''));
	const right = new TextEncoder().encode(String(b || ''));
	const length = Math.max(left.length, right.length, 1);
	let diff = left.length ^ right.length;
	for (let i = 0; i < length; i += 1) diff |= (left[i] || 0) ^ (right[i] || 0);
	return diff === 0;
}

export async function onRequestPost(context) {
	if (!context.env.PICKEM_GRADE_SECRET) {
		return Response.json({ error: 'grade_secret_not_configured' }, { status: 503 });
	}
	if (!timingSafeEqual(context.request.headers.get('X-Pickem-Secret'), context.env.PICKEM_GRADE_SECRET)) {
		return Response.json({ error: 'unauthorized' }, { status: 401 });
	}
	const body = await context.request.json().catch(() => ({}));
	try {
		const result = await syncAndGrade(context.env.USER_DB, {
			season: Number.isInteger(body?.season) ? body.season : undefined,
			seasonType: Number.isInteger(body?.seasonType) ? body.seasonType : undefined,
			week: Number.isInteger(body?.week) ? body.week : undefined,
		});
		return Response.json(result);
	} catch (error) {
		// ESPN down must not block grading finals already stored: grade what
		// we have and name the sync failure in the response.
		const grading = await gradeFinalGames(context.env.USER_DB);
		return Response.json({ syncError: String(error?.message || error), grading });
	}
}
