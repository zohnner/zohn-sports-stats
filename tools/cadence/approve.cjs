#!/usr/bin/env node
// Owner approval stamp: node tools/cadence/approve.cjs <slug>   (e.g. patrick-mahomes)
// Run only after opening each high/medium sighting's source and hearing or
// reading the call yourself. Then rebuild the index.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const core = require('./cadence-core.cjs');

const DEFAULT_DIR = path.join(__dirname, '..', '..', 'content', 'nfl', 'cadence');

function localToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function approve(dir, slug, today = localToday()) {
    const file = path.join(dir, `${slug}.json`);
    if (!fs.existsSync(file)) { console.error(`✗ no ${file}`); return 2; }
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const problems = core.validateFile({ ...data, approved: null }, `${slug}.json`);
    if (!problems.length && !core.buildCalls(data).length) problems.push('nothing to approve: no high or medium sighting');
    if (problems.length) { problems.forEach(p => console.error(`✗ ${slug}: ${p}`)); return 2; }
    data.approved = { date: today };
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    console.log(`approved ${slug} (${today}); now run node tools/cadence/build-index.cjs`);
    return 0;
}

module.exports = { approve };
if (require.main === module) {
    const args = process.argv.slice(2);
    const i = args.indexOf('--dir');
    const dir = i >= 0 ? args[i + 1] : DEFAULT_DIR;
    const slug = args.find((a, j) => !a.startsWith('--') && (i < 0 || j !== i + 1));
    if (!slug) { console.error('usage: node tools/cadence/approve.cjs <slug>'); process.exit(2); }
    process.exit(approve(dir, slug));
}
