#!/usr/bin/env node
// Decides whether a merge broke production (spec §3). A check that was already
// failing before the merge is never blamed on it: ESPN flakes and the D-176
// proxy block would otherwise revert good work.
'use strict';
const fs = require('node:fs');

function regressions(baseline, after) {
    return Object.keys(after).filter(k => baseline[k] === true && after[k] === false).sort();
}

function revertVerdict(baseline, after) {
    const r = regressions(baseline, after);
    return { revert: r.length > 0, regressions: r };
}

function confirmVerdict(baseline, afterRevert) {
    return regressions(baseline, afterRevert).length ? 'escalate' : 'confirmed';
}

module.exports = { regressions, revertVerdict, confirmVerdict };

if (require.main === module) {
    const [mode, b, a] = process.argv.slice(2);
    const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
    if (mode === 'revert') console.log(JSON.stringify(revertVerdict(read(b), read(a))));
    else if (mode === 'confirm') console.log(confirmVerdict(read(b), read(a)));
    else { console.error('usage: node tools/merge/compare.cjs revert|confirm <baseline.json> <after.json>'); process.exitCode = 2; }
}
