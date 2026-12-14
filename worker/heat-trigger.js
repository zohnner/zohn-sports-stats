// Workflow trigger (D-222, extended D-248). A Cloudflare cron that starts
// GitHub workflows every 10 minutes through the workflow_dispatch API:
// the Heat Monitor (heat-monitor.yml) and the pick'em sync
// (pickem-sync.yml, which parses nflverse in Actions because Cloudflare's
// free-tier 10ms CPU cannot; the pick'em Worker it replaces would have
// held the account's fifth and last cron trigger).
//
// Why not the workflows' own `schedule:`: on this repo GitHub starts
// scheduled runs about 8 hours late (every daily job on 2026-11-28 and
// 11-29 started 7.9-8h after its cron time, and the heat monitor's first
// three 10-minute slots after it merged never ran at all). The heat monitor
// exists to beat a 7-hour miss, so an 8-hour-late start defeats it.
// Dispatched runs are not queued behind schedules, and Cloudflare cron
// triggers fire on time.
//
// This Worker only asks GitHub to start runs; all state and publishing stay
// in the workflows. The two dispatches are independent: a pick'em failure
// must not affect the heat monitor, and the reverse.

const WORKFLOWS = [
	{ name: 'heat', file: 'heat-monitor.yml' },
	{ name: 'pickem', file: 'pickem-sync.yml' },
];
const dispatchUrl = (file) =>
	`https://api.github.com/repos/zohnner/zohn-sports-stats/actions/workflows/${file}/dispatches`;

export default {
	async scheduled(event, env, ctx) {
		ctx.waitUntil(dispatch(env).then(_logAll, e => { console.error(`heat-trigger threw: ${String(e).slice(0, 300)}`); }));
	},

	// Manual test after deploy: POST /__run with X-Heat-Secret (add ?dry=1 for
	// dry runs, ?only=heat|pickem to dispatch just one). Same shared-secret
	// gate as push-game-alerts.js.
	async fetch(request, env) {
		const url = new URL(request.url);
		if (url.pathname !== '/__run') return new Response('not found', { status: 404 });
		if (request.method !== 'POST') return new Response('POST only', { status: 405 });
		if (!env.HEAT_RUN_SECRET) return new Response('HEAT_RUN_SECRET not configured', { status: 503 });
		if (!_timingSafeEqual(request.headers.get('X-Heat-Secret') || '', env.HEAT_RUN_SECRET)) {
			return new Response('unauthorized', { status: 401 });
		}
		const only = url.searchParams.get('only');
		const result = await dispatch(env, {
			dryRun: url.searchParams.get('dry') === '1',
			only: WORKFLOWS.some((w) => w.name === only) ? only : null,
		});
		return Response.json(result, { status: result.ok ? 200 : 502 });
	},
};

// Asks GitHub to start one run of each workflow on main. GitHub answers 204
// with no body on success. Never throws; the token never appears in results.
export async function dispatch(env, { dryRun = false, only = null, fetchImpl = fetch } = {}) {
	const ranAt = new Date().toISOString();
	const targets = WORKFLOWS.filter((w) => !only || w.name === only);
	const entries = await Promise.all(
		targets.map(async (w) => [w.name, await dispatchOne(env, w, { dryRun, fetchImpl })]),
	);
	const results = Object.fromEntries(entries);
	return { ok: entries.every(([, r]) => r.ok), ranAt, dryRun, ...results };
}

async function dispatchOne(env, workflow, { dryRun, fetchImpl }) {
	if (!env.GITHUB_DISPATCH_TOKEN) return { ok: false, status: 0, error: 'GITHUB_DISPATCH_TOKEN not configured' };
	try {
		const res = await fetchImpl(dispatchUrl(workflow.file), {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
				Accept: 'application/vnd.github+json',
				'X-GitHub-Api-Version': '2022-11-28',
				// GitHub rejects API calls without a User-Agent.
				'User-Agent': 'sportstrata-heat-trigger',
				'Content-Type': 'application/json',
			},
			// Workflow-dispatch inputs are sent as strings; the workflows'
			// boolean inputs read "true" as true.
			body: JSON.stringify({ ref: 'main', ...(dryRun ? { inputs: { dry_run: 'true' } } : {}) }),
		});
		if (res.status === 204) return { ok: true, status: 204 };
		const text = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
		return { ok: false, status: res.status, error: _hint(res.status, text, workflow.file) };
	} catch (e) {
		return { ok: false, status: 0, error: `fetch failed: ${String(e && e.message || e).slice(0, 200)}` };
	}
}

// The failures an owner can fix, named.
function _hint(status, text, file) {
	if (status === 401) return `401: token rejected (expired or revoked). ${text}`;
	if (status === 403 || status === 404) return `${status}: token lacks Actions read/write on zohnner/zohn-sports-stats, or ${file} moved. ${text}`;
	if (status === 422) return `422: ${file} has no workflow_dispatch trigger or ref main is missing. ${text}`;
	return `${status}: ${text}`;
}

export function _logAll(result) {
	for (const { name } of WORKFLOWS) {
		if (!result[name]) continue;
		const r = result[name];
		const line = `heat-trigger ${name} ${r.ok ? 'dispatched' : 'FAILED'} status=${r.status}${result.dryRun ? ' dry' : ''}`;
		if (r.ok) console.log(line);
		else console.error(`${line} ${r.error}`);
	}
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
