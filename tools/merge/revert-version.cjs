#!/usr/bin/env node
// The asset version for an auto-revert commit. `--bump` on main after
// `git revert` would land on the version the bad merge already shipped, and the
// edge would keep serving the bad files under that ?v=. The revert goes one past
// the higher of the merged version and main's current one.
//   node tools/merge/revert-version.cjs <merge-sha>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { swVersion, setVersion } = require('../asset-version.cjs');

const ROOT = path.join(__dirname, '..', '..');

function revertVersion(mergedSw, currentSw) {
    const a = swVersion(mergedSw), b = swVersion(currentSw);
    if (!a || !b) throw new Error('sw.js has no CACHE_NAME of the form sportstrata-v<N>');
    return Math.max(Number(a), Number(b)) + 1;
}

module.exports = { revertVersion };

if (require.main === module) {
    const sha = process.argv[2];
    if (!sha) { console.error('usage: node tools/merge/revert-version.cjs <merge-sha>'); process.exitCode = 2; }
    else {
        const swPath = path.join(ROOT, 'sw.js'), htmlPath = path.join(ROOT, 'index.html');
        const merged = execFileSync('git', ['show', `${sha}:sw.js`], { cwd: ROOT, encoding: 'utf8' });
        const sw = fs.readFileSync(swPath, 'utf8');
        const out = setVersion(fs.readFileSync(htmlPath, 'utf8'), sw, revertVersion(merged, sw));
        fs.writeFileSync(swPath, out.sw);
        fs.writeFileSync(htmlPath, out.html);
        console.log(`asset version → v${out.version}`);
    }
}
