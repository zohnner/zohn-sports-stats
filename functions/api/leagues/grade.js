// /api/leagues/grade — secret-gated sync ingest for pick'em leagues.
//
// Parsing happens in GitHub Actions (free-tier CPU: unzip+parse of
// games.csv.gz exceeds the 10ms Cloudflare budget; D-248). The workflow
// (.github/workflows/pickem-sync.yml, dispatched every 10 minutes by
// worker/heat-trigger.js) uses this endpoint two ways, both gated by
// PICKEM_GRADE_SECRET in the X-Pickem-Secret header (never a URL — this
// repo's Actions logs are public):
//
//   GET  -> sync status: season, stored ETag/Last-Modified validators, and
//           whether clock work (freeze/final/retry/stale check) is due even
//           if the source file is unchanged.
//   GET ?health=1 -> the monitor's view (D-265): which pipeline step is
//           late, if any. Read by tools/probe/pickem-health.cjs.
//   POST -> ingest a validated payload { season, games, etag, lastModified,
//           unchanged } or an error report { season, error }. Freeze, final
//           status and grading are decided server-side from stored rows on
//           every POST, games or no games.
//
// Without the secret configured it refuses to run.
import { getSyncHealth, getSyncStatus, ingestSyncPayload, validateSyncPayload } from '../../_pickemSync.js';

const MAX_BODY_BYTES = 256 * 1024;

function timingSafeEqual(a, b) {
	const left = new TextEncoder().encode(String(a || ''));
	const right = new TextEncoder().encode(String(b || ''));
	const length = Math.max(left.length, right.length, 1);
	let diff = left.length ^ right.length;
	for (let i = 0; i < length; i += 1) diff |= (left[i] || 0) ^ (right[i] || 0);
	return diff === 0;
}

function gate(context) {
	if (!context.env.PICKEM_GRADE_SECRET) {
		return Response.json({ error: 'grade_secret_not_configured' }, { status: 503 });
	}
	if (!timingSafeEqual(context.request.headers.get('X-Pickem-Secret'), context.env.PICKEM_GRADE_SECRET)) {
		return Response.json({ error: 'unauthorized' }, { status: 401 });
	}
	return null;
}

export async function onRequestGet(context) {
	const refused = gate(context);
	if (refused) return refused;
	const db = context.env.USER_DB;
	if (new URL(context.request.url).searchParams.get('health') === '1') {
		return Response.json(await getSyncHealth(db));
	}
	return Response.json(await getSyncStatus(db));
}

export async function onRequestPost(context) {
	const refused = gate(context);
	if (refused) return refused;
	const declared = Number(context.request.headers.get('content-length') || 0);
	if (declared > MAX_BODY_BYTES) {
		return Response.json({ error: 'payload_too_large' }, { status: 413 });
	}
	const text = await context.request.text();
	if (text.length > MAX_BODY_BYTES) {
		return Response.json({ error: 'payload_too_large' }, { status: 413 });
	}
	let body;
	try {
		body = JSON.parse(text || '{}');
	} catch {
		return Response.json({ error: 'invalid_json' }, { status: 400 });
	}
	const payload = validateSyncPayload(body);
	if (!payload.ok) {
		return Response.json({ error: payload.error }, { status: 400 });
	}
	return Response.json(await ingestSyncPayload(context.env.USER_DB, payload));
}
