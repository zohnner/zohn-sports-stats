#!/usr/bin/env node
// Pick'em sync monitor (D-265). Reads the grade endpoint's ?health=1 view
// and keeps at most one open `pickem-sync` issue, with the same
// open / remind every 6h / close-on-recovery rule as the site probe
// (incident.cjs decide). The endpoint does the judging (functions/_pickemSync.js
// healthProblems); this file only asks, reports and files.
//
//   PICKEM_GRADE_SECRET=... node tools/probe/pickem-health.cjs [base]   (needs gh + GH_TOKEN to file)
//   ... --dry  prints the report and the action without touching issues
const { execFileSync } = require('node:child_process');
const { decide } = require('./incident.cjs');

const LABEL = 'pickem-sync';
const OWNER = 'zohnner';
const TIMEOUT_MS = 20000;

// Never throws: an endpoint that cannot answer is itself the problem.
async function check(base, secret, fetchImpl = fetch) {
	const ctl = new AbortController();
	const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
	try {
		const res = await fetchImpl(`${base}/api/leagues/grade?health=1`, {
			headers: { 'X-Pickem-Secret': secret, 'User-Agent': 'sportstrata-pickem-health' },
			signal: ctl.signal,
		});
		const text = await res.text();
		let body = null;
		try { body = JSON.parse(text); } catch { /* not JSON */ }
		if (!res.ok || !body || !Array.isArray(body.problems)) {
			const why = body?.error || `HTTP ${res.status}`;
			return endpointProblem(base, why === 'unauthorized'
				? 'The endpoint refused the secret: the Actions and Pages PICKEM_GRADE_SECRET values differ.'
				: `The health endpoint did not answer (${why}).`);
		}
		return { base, failing: body.problems.length > 0, ...body };
	} catch (e) {
		return endpointProblem(base, ctl.signal.aborted ? 'The health endpoint timed out.' : `Network error: ${String(e.message || e).slice(0, 120)}`);
	} finally {
		clearTimeout(timer);
	}
}

function endpointProblem(base, detail) {
	return { base, failing: true, checkedAt: Date.now(), problems: [{ code: 'endpoint_down', detail }] };
}

const WHAT_TO_DO = {
	endpoint_down: 'Pages → Functions → Real-time logs for /api/leagues/grade.',
	sync_silent: 'Actions → Pick\'em Sync: are runs starting every 10 minutes? If not, the heat trigger Worker stopped dispatching.',
	sync_error: 'Actions → Pick\'em Sync: the newest run\'s log has the full error.',
	freeze_late: 'Clock maintenance is not running: the sync POSTs may be failing before they reach maintainClockState.',
	no_line: 'nflverse games.csv has no spread_line for these games. Nothing to fix here; spread leagues can pick once a line arrives.',
	scores_late: 'Check whether nflverse games.csv has these scores; if it does, the sync is not applying them.',
	grading_late: 'Grading is not keeping up with finals: check the newest Pick\'em Sync run for a grading error.',
	next_week_missing: 'nflverse usually adds the next round within a day of the last game. Lines freeze Wednesday noon ET.',
};

function title(report) {
	return `Pick'em sync: ${report.problems.map((p) => p.code).join(', ')}`;
}

function markdown(report, mention) {
	if (!report.failing) {
		return `Recovered: the pick'em sync is healthy again (season ${report.season}, checked ${new Date(report.checkedAt).toISOString()}).`;
	}
	const rows = report.problems.map((p) => `| \`${p.code}\` | ${p.detail} | ${WHAT_TO_DO[p.code] || ''} |`);
	return [
		`${mention ? `@${mention} ` : ''}**The pick'em sync has ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'}.**`,
		'',
		'| Problem | Detail | Where to look |\n|---|---|---|\n' + rows.join('\n'),
		'',
		`Checked ${new Date(report.checkedAt).toISOString()} against ${report.base}. Picks still lock at kickoff from stored times whatever the sync does; what stalls is freezes, scores and grading.`,
	].join('\n');
}

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input });

function openIncident() {
	const list = JSON.parse(gh(['issue', 'list', '--label', LABEL, '--state', 'open', '--json', 'number,updatedAt', '--limit', '1']));
	return list[0] ? { number: list[0].number, lastActivityAt: list[0].updatedAt } : null;
}

async function main() {
	const args = process.argv.slice(2);
	const dry = args.includes('--dry');
	const base = (args.find((a) => !a.startsWith('--')) || 'https://sportstrata.cc').replace(/\/$/, '');
	const secret = process.env.PICKEM_GRADE_SECRET;
	if (!secret) {
		console.error('::error::PICKEM_GRADE_SECRET is not set; the monitor cannot ask.');
		process.exitCode = 1;
		return;
	}
	const report = await check(base, secret);
	for (const p of report.problems) console.error(`::warning::${p.code}: ${p.detail}`);
	if (dry) {
		console.log(JSON.stringify({ report, action: decide(report, null).action }, null, 2));
		return;
	}
	const step = decide(report, openIncident());
	const n = String(step.number || '');
	if (step.action === 'open') {
		try { gh(['label', 'create', LABEL, '--color', 'B60205', '--description', 'Pick\'em sync stalled (tools/probe/pickem-health.cjs)']); } catch { /* exists */ }
		gh(['issue', 'create', '--label', LABEL, '--title', title(report), '--body-file', '-'], markdown(report, OWNER));
	} else if (step.action === 'comment') {
		gh(['issue', 'comment', n, '--body-file', '-'], markdown(report, OWNER));
	} else if (step.action === 'close') {
		gh(['issue', 'close', n, '--comment', markdown(report, null)]);
	}
	console.log(`::notice::pickem health: ${report.failing ? report.problems.map((p) => p.code).join(', ') : 'healthy'}; ${step.action}${n ? ' #' + n : ''}`);
}

module.exports = { check, markdown, title, WHAT_TO_DO, LABEL };

if (require.main === module) main().catch((e) => { console.error(`::error::pickem health crashed: ${e.message}`); process.exitCode = 1; });
