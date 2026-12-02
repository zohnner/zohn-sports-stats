#!/usr/bin/env node
// Render and upload a data video for every recent published story that has
// none yet (D-225). Run by .github/workflows/video-render.yml.
//
//   ADMIN_KEY=... node tools/videos/render-missing.cjs [--days 10] [--max 6] [--dry-run] [--site URL]
//
// A story is "published" when it is in its sport's index.json (the record the
// site itself trusts, functions/_storyLinks.js). Ids already in the studio are
// skipped. A deleted video comes back on the next run while its story is under
// --days old; archive it instead to keep it out for good.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./video-core.cjs');
const storyCore = require('../stories/story-core.cjs');
const { client, uploadDir, siteArg } = require('./upload.cjs');

const ROOT = path.join(__dirname, '..', '..');

function publishedStories(root = ROOT) {
    const out = [];
    for (const sport of Object.keys(storyCore.STORY_SPORTS)) {
        let idx;
        try { idx = JSON.parse(fs.readFileSync(path.join(root, 'content', sport, 'stories', 'index.json'), 'utf8')); } catch (_) { continue; }
        for (const s of idx.stories || []) {
            const file = path.join(root, 'content', sport, 'stories', `${s.slug}.md`);
            if (fs.existsSync(file)) out.push({ sport, slug: s.slug, date: s.date, file, id: `${sport}-${s.slug}`.slice(0, 97) });
        }
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

function pickMissing(stories, existingIds, { days, max, today }) {
    const cutoff = new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10);
    const have = new Set(existingIds);
    return stories.filter(s => s.date >= cutoff && !have.has(s.id)).slice(0, max);
}

function num(args, flag, dflt) {
    const i = args.indexOf(flag);
    const n = i >= 0 ? Number(args[i + 1]) : NaN;
    return Number.isFinite(n) && n > 0 ? n : dflt;
}

async function main() {
    const args = process.argv.slice(2);
    const dry = args.includes('--dry-run');
    const key = process.env.ADMIN_KEY;
    if (!key) { console.error('ADMIN_KEY is not set'); process.exitCode = 2; return; }
    const api = client(siteArg(args), key);
    const today = new Date().toISOString().slice(0, 10);
    const all = await api.list();
    // Keep the free 1 GB from filling: posted videos go after RETAIN_POSTED_DAYS.
    for (const v of core.expired(all, today)) {
        if (dry) { console.log(`would delete ${v.id} (posted, ${v.date})`); continue; }
        await api.remove(v.id);
        console.log(`deleted ${v.id} (posted, ${v.date}, past ${core.RETAIN_POSTED_DAYS} days)`);
    }
    const existing = all.map(v => v.id);
    const todo = pickMissing(publishedStories(), existing, {
        days: Math.min(num(args, '--days', 10), core.RETAIN_POSTED_DAYS - 1), max: num(args, '--max', 6), today,
    });
    console.log(`${existing.length} videos in the studio; ${todo.length} to render`);
    if (dry) { todo.forEach(s => console.log(`would render ${s.id}`)); return; }
    const { render } = require('./render-story.cjs');
    const outRoot = path.join(__dirname, 'out');
    let failed = 0;
    for (const s of todo) {
        try {
            const { dir } = await render(s.file, outRoot);
            await uploadDir(dir, api);
        } catch (e) {
            failed++;
            console.error(`::error::${s.id}: ${e.message}`);
        }
    }
    if (failed) process.exitCode = 1;
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { publishedStories, pickMissing };
