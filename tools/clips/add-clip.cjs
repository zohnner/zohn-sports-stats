#!/usr/bin/env node
// Adds one posted TikTok to content/clips.json (D-220), for the clip pipeline or
// by hand after posting:
//   node tools/clips/add-clip.cjs --url https://www.tiktok.com/@sportstrata/video/7581... \
//     --title "Rodgers on McCarthy: the data says" --sport nfl --teams PIT,BAL \
//     [--story nfl/2026-11-26-some-slug] [--date 2026-11-30] [--dry-run]
//   node tools/clips/add-clip.cjs --check      (validate the file; exit 2 on errors)
// Refuses an invalid clip or a duplicate URL. Never touches TikTok.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./clips-core.cjs');

const FILE = path.join(__dirname, '..', '..', 'content', 'clips.json');

function args(argv) {
    const o = {};
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i];
        if (!k.startsWith('--')) continue;
        const key = k.slice(2);
        if (['check', 'dry-run'].includes(key)) o[key] = true;
        else o[key] = argv[++i];
    }
    return o;
}

function addClip(reg, o, today) {
    const m = core.URL_RE.exec(String(o.url || ''));
    const clip = {
        url: o.url, date: o.date || today, title: String(o.title || '').trim(), sport: o.sport,
        account: m ? m[1] : '',
        ...(o.teams ? { teams: String(o.teams).split(',').map(t => t.trim().toUpperCase()).filter(Boolean) } : {}),
        ...(o.story ? { story: o.story } : {}),
    };
    const errs = core.validateClip(clip);
    if (reg.clips.some(c => c.url === clip.url)) errs.push('already in content/clips.json');
    if (errs.length) return { errs };
    return { reg: { ...reg, clips: [clip, ...reg.clips] }, clip };
}

function main() {
    const o = args(process.argv.slice(2));
    const reg = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (o.check) {
        const errs = core.validateRegistry(reg);
        errs.forEach(e => console.error(e));
        console.log(errs.length ? `${errs.length} problem(s)` : `ok: ${reg.clips.length} clip(s)`);
        process.exitCode = errs.length ? 2 : 0;
        return;
    }
    const today = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
    const r = addClip(reg, o, today);
    if (r.errs) { r.errs.forEach(e => console.error(e)); process.exitCode = 2; return; }
    if (o['dry-run']) { console.log(JSON.stringify(r.clip, null, 2)); return; }
    fs.writeFileSync(FILE, JSON.stringify(r.reg, null, 2) + '\n');
    console.log(`added ${r.clip.url}`);
}

if (require.main === module) main();
module.exports = { addClip };
