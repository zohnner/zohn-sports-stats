// Heat-monitor trigger (D-222). A Cloudflare cron that starts the Heat Monitor
// GitHub workflow every 10 minutes through the workflow_dispatch API.
//
// Why not the workflow's own `schedule:`: on this repo GitHub starts scheduled
// runs about 8 hours late (every daily job on 2026-11-28 and 11-29 started
// 7.9-8h after its cron time, and the heat monitor's first three 10-minute
// slots after it merged never ran at all). The heat monitor exists to beat a
// 7-hour miss, so an 8-hour-late start defeats it. Dispatched runs are not
// queued behind schedules, and Cloudflare cron triggers fire on time.
//
// This Worker only asks GitHub to start a run; all the monitoring, state and
// publishing stay in .github/workflows/heat-monitor.yml (D-221).

const DISPATCH_URL = 'https://api.github.com/repos/zohnner/zohn-sports-stats/actions/workflows/heat-monitor.yml/dispatches';

export default {
	async scheduled(event, env, ctx) {
		ctx.waitUntil(dispatch(env).then(_log, e => { console.error(`heat-trigger threw: ${String(e).slice(0, 300)}`); }));
	},

	// Manual test after deploy: POST /__run with X-Heat-Secret (add ?dry=1 for a
	// dry run). Same shared-secret gate as push-game-alerts.js.
	async fetch(request, env) {
		const url = new URL(request.url);
		if (url.pathname !== '/__run') return new Response('not found', { status: 404 });
		if (request.method !== 'POST') return new Response('POST only', { status: 405 });
		if (!env.HEAT_RUN_SECRET) return new Response('HEAT_RUN_SECRET not configured', { status: 503 });
		if (!_timingSafeEqual(request.headers.get('X-Heat-Secret') || '', env.HEAT_RUN_SECRET)) {
			return new Response('unauthorized', { status: 401 });
		}
		const result = await dispatch(env, { dryRun: url.searchParams.get('dry') === '1' });
		return Response.json(result, { status: result.ok ? 200 : 502 });
	},
};

// Asks GitHub to start one run of the workflow on main. GitHub answers 204 with
// no body on success. Never throws; the token never appears in the result.
export async function dispatch(env, { dryRun = false, fetchImpl = fetch } = {}) {
	const ranAt = new Date().toISOString();
	if (!env.GITHUB_DISPATCH_TOKEN) return { ok: false, ranAt, status: 0, error: 'GITHUB_DISPATCH_TOKEN not configured', dryRun };
	try {
		const res = await fetchImpl(DISPATCH_URL, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
				Accept: 'application/vnd.github+json',
				'X-GitHub-Api-Version': '2022-11-28',
				// GitHub rejects API calls without a User-Agent.
				'User-Agent': 'sportstrata-heat-trigger',
				'Content-Type': 'application/json',
			},
			// Workflow-dispatch inputs are sent as strings; the workflow's boolean
			// input reads "true" as true.
			body: JSON.stringify({ ref: 'main', ...(dryRun ? { inputs: { dry_run: 'true' } } : {}) }),
		});
		if (res.status === 204) return { ok: true, ranAt, status: 204, dryRun };
		const text = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
		return { ok: false, ranAt, status: res.status, error: _hint(res.status, text), dryRun };
	} catch (e) {
		return { ok: false, ranAt, status: 0, error: `fetch failed: ${String(e && e.message || e).slice(0, 200)}`, dryRun };
	}
}

// The three failures an owner can fix, named.
function _hint(status, text) {
	if (status === 401) return `401: token rejected (expired or revoked). ${text}`;
	if (status === 403 || status === 404) return `${status}: token lacks Actions read/write on zohnner/zohn-sports-stats, or the workflow file moved. ${text}`;
	if (status === 422) return `422: workflow has no workflow_dispatch trigger or ref main is missing. ${text}`;
	return `${status}: ${text}`;
}

export function _log(result) {
	const line = `heat-trigger ${result.ok ? 'dispatched' : 'FAILED'} status=${result.status}${result.dryRun ? ' dry' : ''}`;
	if (result.ok) console.log(line);
	else console.error(`${line} ${result.error}`);
	return result;
}

function _timingSafeEqual(a, b) {
	const bufA = new TextEncoder().encode(a);
	const bufB = new TextEncoder().encode(b);
	const len = Math.max(bufA.length, bufB.length, 1);
	let diff = bufA.length ^ bufB.length;
	for (let i = 0; i < len; i++) diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
	return diff === 0;
}
