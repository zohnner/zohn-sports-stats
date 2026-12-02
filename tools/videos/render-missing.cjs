#!/usr/bin/env node
// Render and upload a data video for every recent published story that has
// none yet (D-225). Run by .github/workflows/video-render.yml.
//
//   ADMIN_KEY=... node tools/videos/render-missing.cjs [--days 10] [--max 6] [--dry-run] [--site URL] [--queue FILE]
//
// --queue FILE writes the metas uploaded this run (with --queue-all, every
// video from the last 7 days instead; post-queue.cjs keeps only unposted public ones) (a re-render marked
// `rerender: true`) for the video post queue (D-234, post-queue.cjs).
//
// A story is "published" when it is in its sport's index.json (the record the
// site itself trusts, functions/_storyLinks.js). Ids already in the studio are
// skipped. A deleted video comes back on the next run while its story is under
// --days old; archive it instead to keep it out for good.
//
// Re-render (D-229): a video whose script (content/videos/<sport>/<slug>.json)
// was committed after the video was uploaded is made again, so a script that
// lands after the first render still counts. Only a video still "ready" is
// redone: a posted one is already on TikTok and an archived one was dropped on
// purpose. The owner's visibility and notes carry over to the new upload.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./video-core.cjs');
const storyCore = require('../stories/story-core.cjs');
const { execFileSync } = require('node:child_process');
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

// When the script for a story was last committed, or null (no script, or no
// git history). The render job checks out full history for this.
function scriptCommittedAt(s, root = ROOT) {
    const rel = path.join('content', 'videos', s.sport, `${s.slug}.json`);
    if (!fs.existsSync(path.join(root, rel))) return null;
    try {
        const out = execFileSync('git', ['log', '-1', '--format=%cI', '--', rel], { cwd: root, encoding: 'utf8' }).trim();
        return out || null;
    } catch (_) { return null; }
}

// Before D-233 the caption and end card carried the story URL. TikTok holds
// back posts with links, so a still-unposted video like that is made again.
const carriesUrl = v => /sportstrata\.cc\/|https?:\/\//i.test(String(v.caption || ''));

// Stories whose video is still "ready" but older than their script, or still
// carrying a URL. Posted videos are never redone: TikTok already has them.
function pickStale(stories, videos, scriptTime, { max }) {
    const byId = new Map(videos.map(v => [v.id, v]));
    return stories.filter(s => {
        const v = byId.get(s.id);
        if (!v || v.status !== 'ready') return false;
        if (carriesUrl(v)) return true;
        if (!v.uploadedAt) return false;
        const t = scriptTime(s);
        return !!t && Date.parse(t) > Date.parse(v.uploadedAt);
    }).slice(0, max);
}

// The owner's choices on the old upload survive a re-render.
function keepOwnerFields(meta, existing) {
    if (!existing) return meta;
    const out = { ...meta, visibility: existing.visibility };
    if (existing.notes) out.notes = existing.notes;
    return out;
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
    const max = num(args, '--max', 6);
    const stories = publishedStories();
    const missing = pickMissing(stories, existing, {
        days: Math.min(num(args, '--days', 10), core.RETAIN_POSTED_DAYS - 1), max, today,
    });
    const stale = pickStale(stories, all, s => scriptCommittedAt(s), { max: Math.max(0, max - missing.length) });
    const todo = [...missing, ...stale];
    const byId = new Map(all.map(v => [v.id, v]));
    console.log(`${existing.length} videos in the studio; ${missing.length} to render, ${stale.length} to re-render (script changed or a URL to remove)`);
    if (dry) { missing.forEach(s => console.log(`would render ${s.id}`)); stale.forEach(s => console.log(`would re-render ${s.id}`)); return; }
    const { render } = require('./render-story.cjs');
    const outRoot = path.join(__dirname, 'out');
    let failed = 0;
    const uploaded = [];
    const qi = args.indexOf('--queue');
    for (const s of todo) {
        try {
            const { dir } = await render(s.file, outRoot);
            const meta = await uploadDir(dir, api, { adjust: m => keepOwnerFields(m, byId.get(s.id)) });
            uploaded.push(byId.has(s.id) ? { ...meta, rerender: true } : meta);
        } catch (e) {
            failed++;
            console.error(`::error::${s.id}: ${e.message}`);
        }
    }
    if (qi >= 0 && args[qi + 1]) {
        const queue = args.includes('--queue-all') ? queueAll(all, uploaded, today) : uploaded;
        fs.writeFileSync(args[qi + 1], JSON.stringify(queue, null, 2));
    }
    if (failed) process.exitCode = 1;
}

// --queue-all (a manual run): every video still waiting to be posted, not
// only this run's uploads, so a queue that failed to file can be rebuilt.
// Videos older than a week stay out, as an old queue's do (D-200).
function queueAll(all, uploaded, today) {
    const fresh = new Map(uploaded.map(m => [m.id, m]));
    const cutoff = new Date(Date.parse(today) - 7 * 864e5).toISOString().slice(0, 10);
    const list = all.map(v => fresh.get(v.id) || v);
    for (const m of uploaded) if (!all.some(v => v.id === m.id)) list.push(m);
    return list.filter(m => String(m.date || '') >= cutoff).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { publishedStories, pickMissing, pickStale, keepOwnerFields, scriptCommittedAt, queueAll };
