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
// These files talk about D-NEXT as a token; stamping them would rewrite the
// mentions themselves.
const NEVER_STAMP = /^(tests\/|tools\/merge\/)/;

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

// added: { [path]: Set<lineNo> } from addedLines(). When given, only the lines
// the PR added are stamped; a file absent from it is left alone, so a note that
// mentions the token (a run book, a test) is never burned as a decision.
function stampDecisions(texts, decisionsMd, added) {
    const picked = (p, lineNo) => !added || (added[p] && added[p].has(lineNo));
    const keys = new Set();
    for (const [p, t] of Object.entries(texts)) {
        t.split('\n').forEach((line, i) => {
            if (picked(p, i + 1)) for (const m of line.matchAll(DNEXT)) keys.add(m[0]);
        });
    }
    let n = maxDecision(decisionsMd);
    const assigned = {};
    for (const k of [...keys].sort()) assigned[k] = `D-${++n}`;
    const out = {};
    for (const [p, t] of Object.entries(texts)) {
        out[p] = t.split('\n').map((line, i) => picked(p, i + 1) ? line.replace(DNEXT, m => assigned[m]) : line).join('\n');
    }
    return { texts: out, assigned };
}

// Parses `git diff -U0` output into the new-file line numbers each file added.
function addedLines(diff) {
    const out = {};
    let path = null, next = 0, prev = '';
    for (const line of diff.split('\n')) {
        if (line.startsWith('+++ ') && prev.startsWith('--- ')) {
            path = line.slice(4) === '/dev/null' ? null : line.slice(4).replace(/^b\//, '');
            if (path && !out[path]) out[path] = new Set();
        } else if (line.startsWith('@@')) {
            const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
            if (h) next = Number(h[1]);
        } else if (path && line.startsWith('+')) {
            out[path].add(next++);
        } else if (path && line.startsWith(' ')) {
            next++;
        }
        prev = line;
    }
    return out;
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
    const added = addedLines(git('diff', '-U0', '--no-color', 'origin/main'));

    let version = null;
    if (changed.some(p => SHIPPED_RE.test(p))) {
        const mainV = Number(swVersion(fs.readFileSync(path.join(mainDir, 'sw.js'), 'utf8')));
        const r = setVersion(read('index.html'), read('sw.js'), mainV + 1);
        write('index.html', r.html);
        write('sw.js', r.sw);
        version = r.version;
    }

    const texts = {};
    for (const p of changed) {
        if (NEVER_STAMP.test(p) || !TEXT_RE.test(p) || !fs.existsSync(path.join(prDir, p))) continue;
        texts[p] = read(p);
    }
    const mainMd = fs.readFileSync(path.join(mainDir, 'DECISIONS.md'), 'utf8');
    const { texts: stamped, assigned } = stampDecisions(texts, mainMd, added);
    for (const [p, t] of Object.entries(stamped)) if (t !== texts[p]) write(p, t);
    if (fs.existsSync(path.join(prDir, 'DECISIONS.md'))) {
        const onMain = new Set(duplicateDecisions(mainMd));
        const dup = duplicateDecisions(read('DECISIONS.md')).filter(n => !onMain.has(n));
        if (dup.length) { console.error(`duplicate decision numbers: ${dup.map(n => 'D-' + n).join(', ')}`); return 4; }
    }

    console.log(JSON.stringify({ version, assigned }));
    return 0;
}

module.exports = { resolveVersionConflicts, maxDecision, duplicateDecisions, stampDecisions, addedLines, SHIPPED_RE };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
