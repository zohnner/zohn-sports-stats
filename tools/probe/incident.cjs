#!/usr/bin/env node
// Turns a site-probe report into at most one GitHub issue action (D-257).
// An open `site-probe` issue is the incident: opened with an @-mention when
// the probe starts failing, commented at most every 6 hours while it lasts,
// closed by the first healthy run. A healthy run with no open issue does nothing.
//
//   node tools/probe/incident.cjs report.json      (needs gh and GH_TOKEN)
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { markdown } = require('./site-probe.cjs');

const LABEL = 'site-probe';
const OWNER = 'zohnner';
const REMIND_MS = 6 * 60 * 60 * 1000;

// open: { number, lastActivityAt } of the open incident issue, or null.
function decide(report, open, now = Date.now()) {
	if (!report.failing) return open ? { action: 'close', number: open.number } : { action: 'none' };
	if (!open) return { action: 'open' };
	if (now - Date.parse(open.lastActivityAt) >= REMIND_MS) return { action: 'comment', number: open.number };
	return { action: 'none' };
}

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input });

function openIncident() {
	const list = JSON.parse(gh(['issue', 'list', '--label', LABEL, '--state', 'open', '--json', 'number,updatedAt', '--limit', '1']));
	return list[0] ? { number: list[0].number, lastActivityAt: list[0].updatedAt } : null;
}

function main(file) {
	const report = JSON.parse(fs.readFileSync(file, 'utf8'));
	const step = decide(report, openIncident());
	const n = String(step.number || '');
	if (step.action === 'open') {
		try { gh(['label', 'create', LABEL, '--color', 'B60205', '--description', 'Production requests failing (tools/probe)']); } catch { /* exists */ }
		gh(['issue', 'create', '--label', LABEL, '--title', `Site probe: ${report.failed} of ${report.asked} production requests failing`, '--body-file', '-'], markdown(report, OWNER));
	} else if (step.action === 'comment') {
		gh(['issue', 'comment', n, '--body-file', '-'], markdown(report, OWNER));
	} else if (step.action === 'close') {
		gh(['issue', 'close', n, '--comment', markdown(report, null)]);
	}
	console.log(`::notice::site probe: ${step.action}${n ? ' #' + n : ''}`);
}

module.exports = { decide, REMIND_MS };

if (require.main === module) main(process.argv[2]);
