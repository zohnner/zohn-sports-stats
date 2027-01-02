#!/usr/bin/env node
// Render and upload a data video for every recent published story that has
// none yet (D-225). Run by .github/workflows/video-render.yml.
//
//   ADMIN_KEY=... node tools/videos/render-missing.cjs [--days 10] [--max 6] [--max-recaptions 30] [--dry-run] [--site URL] [--queue FILE] [--queue-all | --queue-ids a,b]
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
const Q = require('./post-queue.cjs');
const storyCore = require('../stories/story-core.cjs');
const { execFileSync } = require('node:child_process');
const { client, uploadDir, siteArg } = require('./upload.cjs');
const captions = require('./captions.cjs');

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
// When the script last changed what the video shows. A commit that touched
// only the caption or hashtags doesn't count: those are metadata, updated in
// place by pickRecaption, so they never cost a re-render (D-236).
const CAPTION_FIELDS = ['caption', 'cta', 'pinned', 'hashtags'];
const cutOf = text => { try { const j = JSON.parse(text); CAPTION_FIELDS.forEach(k => delete j[k]); return JSON.stringify(j); } catch (_) { return text; } };

function scriptCommittedAt(s, root = ROOT) {
    const rel = path.join('content', 'videos', s.sport, `${s.slug}.json`);
    if (!fs.existsSync(path.join(root, rel))) return null;
    const git = a => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
    try {
        const commits = git(['log', '--format=%H %cI', '--', rel]).trim().split('\n').filter(Boolean).map(l => l.split(' '));
        for (let i = 0; i < commits.length; i++) {
            const at = sha => { try { return cutOf(git(['show', `${sha}:${rel.split(path.sep).join('/')}`])); } catch (_) { return null; } };
            // The first version: a caption-only script changed nothing on screen.
            if (i === commits.length - 1) return /"beats"/.test(at(commits[i][0]) || '') ? commits[i][1] : null;
            if (at(commits[i][0]) !== at(commits[i + 1][0])) return commits[i][1];
        }
        return null;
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

// An unposted video whose caption is out of date (new caption rules, or the
// script's caption fields changed) gets the current one in place: the
// caption is metadata, so nothing is re-rendered (D-236). Posted videos are
// never touched, and one about to be re-rendered gets its caption that way.
// postFor returns { caption, pinned } (or, as before D-NEXT, a caption string).
const asPost = p => (typeof p === 'string' ? { caption: p } : p || {});
const changed = (v, post) => !!post.caption && (post.caption !== v.caption || (post.pinned !== undefined && post.pinned !== v.pinned));

function pickRecaption(stories, videos, postFor, skipIds = new Set()) {
    const byId = new Map(videos.map(v => [v.id, v]));
    const out = [];
    for (const s of stories) {
        const v = byId.get(s.id);
        if (!v || v.status !== 'ready' || skipIds.has(s.id)) continue;
        let post;
        try { post = asPost(postFor(s)); } catch (_) { continue; }
        if (changed(v, post)) out.push({ video: v, caption: post.caption, ...(post.pinned !== undefined && { pinned: post.pinned }) });
    }
    return out;
}

// The same for interview clips (D-NEXT): their packet is pruned after upload,
// so the new caption is rebuilt from the stored title and caption
// (captions.clipCaption). Only clips still waiting to be posted.
function pickClipRecaption(videos, postFor) {
    const out = [];
    for (const v of videos) {
        if (v.kind !== 'clip' || v.status !== 'ready') continue;
        let post;
        try { post = asPost(postFor(v)); } catch (_) { continue; }
        if (changed(v, post)) out.push({ video: v, caption: post.caption, pinned: post.pinned });
    }
    return out;
}

const weekAgo = today => new Date(Date.parse(today) - 7 * 864e5).toISOString().slice(0, 10);

// What --dry-run prints for a recaption: the caption and pinned line before and after.
function recaptionPreview(r) {
    const indent = t => String(t || '(none)').split('\n').map(l => `    ${l}`).join('\n');
    return [`would recaption ${r.video.id} (${r.video.kind || 'data'}, ${r.video.date || 'no date'})`,
        '  before:', indent(r.video.caption), `  pinned before: ${r.video.pinned || '(none)'}`,
        '  after:', indent(r.caption), `  pinned after: ${r.pinned || '(none)'}`, ''].join('\n');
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
    // Keep the free 1 GB from filling: see core.expired.
    for (const v of core.expired(all, today)) {
        if (dry) { console.log(`would delete ${v.id} (${v.kind}, posted ${v.postedAt || v.date})`); continue; }
        await api.remove(v.id);
        console.log(`deleted ${v.id} (${v.kind}, posted ${v.postedAt || v.date}, past ${v.kind === 'clip' ? core.RETAIN_POSTED_CLIP_DAYS : core.RETAIN_POSTED_DAYS} days)`);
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
    const { planForStory, planMeta } = require('./video-plan.cjs');
    const recapAll = [
        ...pickRecaption(stories, all, s => planMeta(planForStory(s.sport, s.slug)), new Set(todo.map(s => s.id))),
        ...pickClipRecaption(all, v => captions.clipCaption({ ...v, caption: v.caption })),
    ];
    // Each PATCH rewrites the whole index, and a KV read can lag a write (D-272),
    // so a big backlog goes a batch a run; what's left is picked up next run.
    const recap = recapAll.slice(0, num(args, '--max-recaptions', 30));
    if (recapAll.length) console.log(`${recapAll.length} caption${recapAll.length === 1 ? '' : 's'} to update in place${recapAll.length > recap.length ? `, ${recap.length} this run` : ''}`);
    console.log(`${existing.length} videos in the studio; ${missing.length} to render, ${stale.length} to re-render (script changed or a URL to remove)`);
    if (dry) { recapAll.forEach(r => console.log(recaptionPreview(r))); missing.forEach(s => console.log(`would render ${s.id}`)); stale.forEach(s => console.log(`would re-render ${s.id}`)); return; }
    const { render } = require('./render-story.cjs');
    const outRoot = path.join(__dirname, 'out');
    let failed = 0;
    const uploaded = [];
    const qi = args.indexOf('--queue');
    for (const r of recap) {
        try {
            const fields = { caption: r.caption, ...(r.pinned !== undefined && { pinned: r.pinned }) };
            const res = await api.patchMeta(r.video.id, fields);
            // Only a recent one goes on the post queue: a one-time backlog
            // recaption would otherwise fill one comment with every old video.
            if (String(r.video.date || '') >= weekAgo(today)) uploaded.push({ ...((res && res.video) || { ...r.video, ...fields }), recaption: true });
            console.log(`recaptioned ${r.video.id}`);
        } catch (e) {
            failed++;
            console.error(`::error::${r.video.id} (caption): ${e.message}`);
        }
    }
    for (const s of todo) {
        try {
            const { dir } = await render(s.file, outRoot);
            const meta = await uploadDir(dir, api, { adjust: m => keepOwnerFields(m, byId.get(s.id)) });
            uploaded.push(byId.has(s.id) ? { ...meta, rerender: true } : meta);
        } catch (e) {
            // A pregame preview whose game has started is not made (matchup.cjs SkipError).
            if (e && e.skip) { console.log(`::notice::${s.id}: ${e.message}`); continue; }
            failed++;
            console.error(`::error::${s.id}: ${e.message}`);
        }
    }
    if (qi >= 0 && args[qi + 1]) {
        const ii = args.indexOf('--queue-ids');
        const ids = ii >= 0 ? parseIds(args[ii + 1]) : [];
        const queue = ids.length ? queueIds(all, uploaded, ids)
            : args.includes('--queue-all') ? queueAll(all, uploaded, today) : uploaded;
        if (ii >= 0) explainIds(ids, queue, args[ii + 1]).forEach(l => console.log(l));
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

// --queue-ids a,b (a manual run): exactly these videos, whatever their date,
// for one a batch missed (e.g. marked posted by mistake, then set back).
// post-queue.cjs still drops any that aren't public and ready.
const parseIds = v => String(v || '').split(/[\s,]+/).filter(id => /^[a-z0-9][a-z0-9-]{0,96}$/.test(id));

function queueIds(all, uploaded, ids) {
    const fresh = new Map(uploaded.map(m => [m.id, m]));
    const byId = new Map(all.map(v => [v.id, v]));
    return ids.map(id => fresh.get(id) || byId.get(id)).filter(Boolean);
}

// One public annotation per named id, so a run that queues nothing says why
// (the step log needs a sign-in to read).
function explainIds(ids, found, raw) {
    if (!ids.length) return [`::warning title=queue_ids::none of "${String(raw || '').slice(0, 200)}" looks like a video id`];
    return ids.map(id => {
        const m = found.find(v => v.id === id);
        if (!m) return `::warning title=queue_ids::${id}: no such video in the studio`;
        if (Q.queueable(m)) return `::notice title=queue_ids::${id}: queued`;
        return `::warning title=queue_ids::${id}: not queued, status ${m.status}, visibility ${m.visibility}${core.isPublic(m) ? '' : ' (not public)'}`;
    });
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { publishedStories, pickMissing, pickStale, pickRecaption, pickClipRecaption, recaptionPreview, keepOwnerFields, scriptCommittedAt, queueAll, queueIds, parseIds, explainIds };
