#!/usr/bin/env node
// ============================================================
// NFL QB cadence — index builder + gate.
//   node tools/cadence/build-index.cjs           write content/nfl/cadence/index.json
//   node tools/cadence/build-index.cjs --check   every file valid and sourced,
//                                                committed index current
//   node tools/cadence/build-index.cjs --report  per-QB status: approved, calls
//                                                shown, leads still to check
// Exit 0 / 2. Optional --dir <path> and --today YYYY-MM-DD for tests.
// The index holds approved QBs and their high/medium calls only; low rows stay
// in each file as leads. "live" turns the QB-page card on site-wide once
// LIVE_MIN_QBS approved QBs have a high-confidence call this season.
// ============================================================
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const core = require('./cadence-core.cjs');

const DEFAULT_DIR = path.join(__dirname, '..', '..', 'content', 'nfl', 'cadence');

function localToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function loadCadence(dir = DEFAULT_DIR) {
    const problems = [];
    const files = [];
    if (!fs.existsSync(dir)) return { files, problems };
    const seen = new Map();
    for (const f of fs.readdirSync(dir).sort()) {
        if (!f.endsWith('.json') || f === 'index.json') continue;
        try {
            const data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
            core.validateFile(data, f).forEach(p => problems.push(`${f}: ${p}`));
            const key = core.playerKey(data.name);
            if (seen.has(key)) problems.push(`${f}: same player as ${seen.get(key)}`);
            seen.set(key, f);
            files.push({ ...data, _file: f });
        } catch (e) {
            problems.push(`${f}: ${e.message}`);
        }
    }
    return { files, problems };
}

const serialize = (idx) => JSON.stringify(idx, null, 2) + '\n';

function main(argv) {
    const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
    const dir = flag('--dir') || DEFAULT_DIR;
    const season = core.seasonOf(flag('--today') || localToday());
    const { files, problems } = loadCadence(dir);
    const indexFile = path.join(dir, 'index.json');
    if (argv.includes('--report')) {
        for (const f of files) {
            const shown = core.buildCalls(f).length;
            const leads = f.sightings.filter(s => s.confidence === 'low').length;
            console.log(`${f.approved ? 'approved' : 'pending '} ${f.name}: ${shown} call(s) showable, ${leads} lead(s) to check`);
        }
        const idx = core.buildIndex(files, season);
        console.log(`${idx.ready}/${idx.liveMin} QBs ready for ${season}; card ${idx.live ? 'LIVE' : 'hidden'}`);
        return problems.length ? 2 : 0;
    }
    if (argv.includes('--check')) {
        const committed = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : null;
        if (!problems.length && committed !== serialize(core.buildIndex(files, season))) problems.push('index.json is missing or stale: run node tools/cadence/build-index.cjs');
        problems.forEach(p => console.error(`✗ ${p}`));
        if (!problems.length) console.log(`cadence: ${files.length} QB file(s), all valid and sourced; index current`);
        return problems.length ? 2 : 0;
    }
    if (problems.length) { problems.forEach(p => console.error(`✗ ${p}`)); return 2; }
    fs.writeFileSync(indexFile, serialize(core.buildIndex(files, season)));
    console.log(`wrote ${indexFile}`);
    return 0;
}

module.exports = { loadCadence, main };
if (require.main === module) process.exit(main(process.argv.slice(2)));
