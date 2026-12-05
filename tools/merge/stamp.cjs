#!/usr/bin/env node
// Stamps an agent PR right before it merges (agent automation spec §2). Agents
// never write version or decision numbers, because every parallel PR conflicted
// on them (#219 sat 17 days).
//   node tools/merge/stamp.cjs <pr-dir> <main-dir>
// Run by merge-steward.yml after `git merge origin/main` in <pr-dir>. Reads and
// writes text only; runs no PR code.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setVersion, swVersion } = require('../asset-version.cjs');

const VERSION_TOKEN = /(\?v=|sportstrata-v)\d+/g;
const CONFLICT = /<<<<<<< [^\n]*\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>> [^\n]*\n/g;
const DNEXT = /\bD-NEXT(?:-[a-z])?\b/g;
const HEADING = /^## D-(\d+)\b/gm;
// Only shipped files need a new asset version; a tests-only merge shouldn't
// make every reader's service worker re-download the site.
const SHIPPED_RE = /^(js\/|css\/|assets\/|index\.html$|sw\.js$)/;
const TEXT_RE = /\.(md|js|cjs|json|html|css|yml)$/;

const norm = s => s.replace(VERSION_TOKEN, '$1N');

function resolveVersionConflicts(text) {
    let unresolved = 0;
    const out = text.replace(CONFLICT, (all, ours, theirs) => {
        if (norm(ours) === norm(theirs)) return ours;
        unresolved++;
        return all;
    });
    return { text: out, unresolved };
}

function maxDecision(md) {
    let max = 0;
    for (const m of md.matchAll(HEADING)) max = Math.max(max, Number(m[1]));
    return max;
}

function duplicateDecisions(md) {
    const seen = new Set(), dup = new Set();
    for (const m of md.matchAll(HEADING)) (seen.has(m[1]) ? dup : seen).add(m[1]);
    return [...dup].map(Number).sort((a, b) => a - b);
}

function stampDecisions(texts, decisionsMd) {
    const keys = new Set();
    for (const t of Object.values(texts)) for (const m of t.matchAll(DNEXT)) keys.add(m[0]);
    let n = maxDecision(decisionsMd);
    const assigned = {};
    for (const k of [...keys].sort()) assigned[k] = `D-${++n}`;
    const out = {};
    for (const [p, t] of Object.entries(texts)) out[p] = t.replace(DNEXT, m => assigned[m]);
    return { texts: out, assigned };
}

function main(argv) {
    const [prDir, mainDir] = argv;
    if (!prDir || !mainDir) { console.error('usage: node tools/merge/stamp.cjs <pr-dir> <main-dir>'); return 2; }
    const git = (...a) => execFileSync('git', ['-C', prDir, ...a], { encoding: 'utf8' });
    const read = p => fs.readFileSync(path.join(prDir, p), 'utf8');
    const write = (p, t) => fs.writeFileSync(path.join(prDir, p), t);

    for (const p of git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean)) {
        if (p !== 'sw.js' && p !== 'index.html') { console.error(`real conflict: ${p}`); return 3; }
        const r = resolveVersionConflicts(read(p));
        if (r.unresolved) { console.error(`real conflict: ${p}`); return 3; }
        write(p, r.text);
    }
    const changed = git('diff', '--name-only', 'origin/main').split('\n').filter(Boolean);

    let version = null;
    if (changed.some(p => SHIPPED_RE.test(p))) {
        const mainV = Number(swVersion(fs.readFileSync(path.join(mainDir, 'sw.js'), 'utf8')));
        const r = setVersion(read('index.html'), read('sw.js'), mainV + 1);
        write('index.html', r.html);
        write('sw.js', r.sw);
        version = r.version;
    }

    const texts = {};
    for (const p of changed) if (TEXT_RE.test(p) && fs.existsSync(path.join(prDir, p))) texts[p] = read(p);
    const { texts: stamped, assigned } = stampDecisions(texts, fs.readFileSync(path.join(mainDir, 'DECISIONS.md'), 'utf8'));
    for (const [p, t] of Object.entries(stamped)) if (t !== texts[p]) write(p, t);
    const dup = duplicateDecisions(read('DECISIONS.md'));
    if (dup.length) { console.error(`duplicate decision numbers: ${dup.map(n => 'D-' + n).join(', ')}`); return 4; }

    console.log(JSON.stringify({ version, assigned }));
    return 0;
}

module.exports = { resolveVersionConflicts, maxDecision, duplicateDecisions, stampDecisions, SHIPPED_RE };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
