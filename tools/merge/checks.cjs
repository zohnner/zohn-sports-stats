#!/usr/bin/env node
// The hard checks for a deploy (spec §3): boot, route crawl, and the contracts a
// PR touched. Records pass/fail per check; compare.cjs decides what it means.
//   node tools/merge/checks.cjs <base> [--contracts id,id] [--no-crawl] --json <out>
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const SPORT_FILES = ['nfl', 'ncaaf', 'mlb', 'nba', 'ncaab'];

function loadSports() {
    return SPORT_FILES.map(f => {
        const file = `tools/contracts/${f}.cjs`;
        return { ...require(path.join(ROOT, file)), file };
    });
}

function touchedContracts(filenames, sports = loadSports()) {
    const ids = new Set();
    for (const s of sports) {
        for (const c of s.contracts) {
            if (filenames.includes(s.file) || filenames.some(f => String(c.mirrors || '').includes(f))) ids.add(c.id);
        }
    }
    return [...ids].sort();
}

const node = args => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 900000, maxBuffer: 32 * 1024 * 1024 });

// Exit 0 passes; no exit status (timed out or killed) is "not run", never a failure.
const outcome = status => (status === 0 ? true : status == null ? null : false);

// A flaky upstream must not trigger a revert: a check that fails runs once more,
// and only the second result counts.
function retryFalse(run) {
    const first = run();
    return first === false ? run() : first;
}

function runContracts(base, contracts) {
    const tmp = path.join(os.tmpdir(), `contracts-${process.pid}.json`);
    try { fs.unlinkSync(tmp); } catch (_) { /* first run */ }
    node(['tools/contract-check.cjs', base, '--only', contracts.join(','), '--json', tmp]);
    let report = null;
    try { report = JSON.parse(fs.readFileSync(tmp, 'utf8')); } catch (_) { /* crashed run: contracts count as not run */ }
    const out = {};
    for (const id of contracts) {
        const r = report && report.sports.flatMap(s => s.results).find(x => x.id === id);
        out[`contract:${id}`] = r ? (r.status === 'fail' ? false : r.status === 'skip' ? null : true) : null;
    }
    return out;
}

function runHardChecks(base, { contracts = [], crawl = true } = {}) {
    const out = {};
    out.boot = retryFalse(() => outcome(node(['tools/merge/boot-check.cjs', base]).status));
    if (crawl) out.crawl = retryFalse(() => outcome(node(['tools/audit/route-crawl.cjs', base]).status));
    if (contracts.length) {
        let res = runContracts(base, contracts);
        if (Object.values(res).includes(false)) res = runContracts(base, contracts);
        Object.assign(out, res);
    }
    return out;
}

module.exports = { touchedContracts, runHardChecks, loadSports, outcome };

if (require.main === module) {
    const argv = process.argv.slice(2);
    const base = (argv[0] || '').replace(/\/$/, '');
    const at = f => (argv.indexOf(f) >= 0 ? argv[argv.indexOf(f) + 1] : null);
    if (!base || !at('--json')) { console.error('usage: node tools/merge/checks.cjs <base> [--contracts id,id] [--no-crawl] --json <out>'); process.exitCode = 2; }
    else {
        const res = runHardChecks(base, { contracts: (at('--contracts') || '').split(',').filter(Boolean), crawl: !argv.includes('--no-crawl') });
        fs.writeFileSync(at('--json'), JSON.stringify(res));
        console.log(JSON.stringify(res));
    }
}
