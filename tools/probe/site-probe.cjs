#!/usr/bin/env node
// Site probe (D-257): asks a handful of production routes for an answer and
// counts the ones that fail the way readers saw on 2026-12-14: Cloudflare
// error 1102 (a Function over its CPU limit), any other 5xx, or a timeout.
// Nothing else on the site measured this, which is how 1 request in 5
// failing went unnoticed.
//
//   node tools/probe/site-probe.cjs [https://sportstrata.cc]   JSON report on stdout
//
// Each route is asked REPEAT times, a second apart: about 30 Functions
// requests a run, roughly 1,400 a day at the 30-minute cadence, against the
// free plan's 100,000. The workflow (.github/workflows/site-probe.yml) turns
// the report into one open issue per incident.

// expect: the status a healthy answer has. 401/403 here are the route working
// (signed-out, or ESPN refusing the server), not the site failing.
const ROUTES = [
	{ path: '/', expect: 200 },
	{ path: '/stories', expect: 200 },
	{ path: '/nba/standings', expect: 200 },
	{ path: '/nfl/leaders', expect: 200 },
	{ path: '/api/auth/get-session', expect: 200 },
	{ path: '/api/me', expect: 401 },
	{ path: '/api/leagues', expect: 401 },
	{ path: '/api/sourcehealth', expect: 200 },
];
const REPEAT = 4;
const TIMEOUT_MS = 15000;
// Alert when more than this share of requests fail. One failure in 32 can be
// a passing blip; 3 or more is a pattern.
const FAIL_SHARE = 0.08;

// One answer -> null (fine) or a short reason.
function classify({ status, body, error }, expect) {
	if (error) return error;
	if (/\b1102\b/.test(body || '')) return '1102 CPU limit';
	if (status >= 500) return `HTTP ${status}`;
	if (status !== expect) return `HTTP ${status}, expected ${expect}`;
	return null;
}

function summarize(results) {
	const failures = results.filter((r) => r.reason);
	const byRoute = {};
	for (const r of results) {
		const row = (byRoute[r.path] ??= { asked: 0, failed: 0, reasons: {} });
		row.asked++;
		if (r.reason) { row.failed++; row.reasons[r.reason] = (row.reasons[r.reason] || 0) + 1; }
	}
	const share = results.length ? failures.length / results.length : 0;
	return { asked: results.length, failed: failures.length, share, failing: share > FAIL_SHARE, byRoute };
}

async function ask(base, route, fetchImpl) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
	try {
		const res = await fetchImpl(base + route.path, {
			signal: ctl.signal,
			headers: { 'User-Agent': 'sportstrata-site-probe' },
		});
		const body = res.status >= 400 ? await res.text() : '';
		return { status: res.status, body };
	} catch (e) {
		return { error: ctl.signal.aborted ? 'timeout' : `network: ${String(e.message || e).slice(0, 80)}` };
	} finally {
		clearTimeout(timer);
	}
}

async function probe(base, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	const results = [];
	for (let i = 0; i < REPEAT; i++) {
		for (const route of ROUTES) {
			const answer = await ask(base, route, fetchImpl);
			results.push({ path: route.path, status: answer.status ?? null, reason: classify(answer, route.expect) });
		}
		if (i < REPEAT - 1) await sleep(1000);
	}
	return { base, checkedAt: new Date().toISOString(), ...summarize(results) };
}

// The issue text for a report: a table of the routes that failed.
function markdown(report, mention) {
	const rows = Object.entries(report.byRoute)
		.filter(([, r]) => r.failed)
		.map(([p, r]) => `| \`${p}\` | ${r.failed} of ${r.asked} | ${Object.entries(r.reasons).map(([k, n]) => `${k} ×${n}`).join(', ')} |`);
	const head = report.failing
		? `${mention ? `@${mention} ` : ''}**${report.failed} of ${report.asked}** production requests failed (${Math.round(report.share * 100)}%).`
		: `Recovered: ${report.failed} of ${report.asked} requests failed.`;
	return [head, '', rows.length ? '| Route | Failed | Why |\n|---|---|---|\n' + rows.join('\n') : '', '',
		`Checked ${report.checkedAt} against ${report.base}. Error 1102 means a Function went over its CPU limit; Pages → Functions → Real-time logs shows which.`].join('\n');
}

module.exports = { ROUTES, REPEAT, FAIL_SHARE, classify, summarize, probe, markdown };

if (require.main === module) {
	const base = (process.argv[2] || 'https://sportstrata.cc').replace(/\/$/, '');
	probe(base).then((report) => {
		process.stdout.write(JSON.stringify(report, null, 2) + '\n');
		for (const [p, r] of Object.entries(report.byRoute)) {
			if (r.failed) console.error(`::warning::${p}: ${r.failed} of ${r.asked} failed (${Object.keys(r.reasons).join(', ')})`);
		}
		console.error(`::notice::${report.failed} of ${report.asked} requests failed; ${report.failing ? 'FAILING' : 'healthy'}`);
	}, (e) => { console.error(`::error::probe crashed: ${e.message}`); process.exitCode = 1; });
}
