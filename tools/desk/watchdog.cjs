#!/usr/bin/env node
// ============================================================
// Automation watchdog for the daily desk brief (D-232). The story desk, the
// story auto-merge and Video Render all run unattended, and each can stop
// without telling anyone (Video Render never fired for auto-merged stories
// until #301). Three questions, answered every morning:
//
//   1. Did the story desk run yesterday (ET)? Read from its run-log heartbeat
//      (tools/stories/DESK.md), or a PR it signed that day.
//   2. Does every story published in the last 2 days have a public video?
//   3. Is any stories/* PR stuck open with green CI?
//   4. Is every public video from the last week on a post queue (or already
//      on TikTok)? A video can be public and never queued (D-234 addendum 2).
//
//   node tools/desk/watchdog.cjs [--today YYYY-MM-DD] [--now ISO] [--json]
//
// Reads only: the checkout (story indexes, git merge times), the public video
// list, and GitHub REST through `gh api` (or unauthenticated, the repo is
// public). Writes nothing. A check that can't read its source says so; it is
// never reported as passing.
// ============================================================
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { publishedStories } = require('../videos/render-missing.cjs');

const ROOT = path.join(__dirname, '..', '..');
const REPO = process.env.GITHUB_REPOSITORY || 'zohnner/zohn-sports-stats';
const SITE = 'https://sportstrata.cc';
const CI_WORKFLOW = 'SportStrata CI';
const REFUSED = 'Not auto-published';
const DESK_SIGN = '**Story desk**';
const RUN_LOG_LABEL = 'story-desk';
const VIDEO_WINDOW_H = 48;
// Share Links waits for the story page to go live before Video Render starts.
const VIDEO_GRACE_H = 3;
const STUCK_AFTER_MIN = 60;
const HOUR = 3600000;

const etDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const etTime = d => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const runLogTitle = day => `[story-desk] Run log — ${day.slice(0, 7)}`;
const signedOn = (body, day) => String(body || '').trimStart().startsWith(`${DESK_SIGN} · ${day}`);

// ---------- 1. Story desk ----------

// comments: the run-log issue's comments; prs: recent PRs (any state);
// logExists: whether any run-log issue exists at all (false before the
// heartbeat was introduced, so silence then is "unknown", not a miss).
function deskRun(day, { comments = [], prs = [], logExists = true }) {
    const beat = comments.find(c => signedOn(c.body, day));
    const pr = prs.find(p => signedOn(p.body, day));
    if (beat) return { ok: true, line: `Story desk ran ${day} (run log)`, url: beat.html_url };
    if (pr) return { ok: true, line: `Story desk ran ${day} (PR #${pr.number}; no run-log entry)`, url: pr.html_url };
    if (!logExists) return { ok: null, line: `Story desk ${day}: no signed PR, and its run log doesn't exist yet, so a quiet run can't be told from a missed one` };
    return { ok: false, line: `Story desk did not run ${day}: no run-log entry and no PR signed that day` };
}

// ---------- 2. Videos ----------

// stories: publishedStories(); publicIds: ids in /media/videos.json;
// mergedAt(story): ISO time its .md reached main, or null if unknown.
function videoGaps(stories, publicIds, { now, today, mergedAt = () => null }) {
    const have = new Set(publicIds);
    const recent = [];
    for (const s of stories) {
        const t = mergedAt(s);
        const age = t ? (now - Date.parse(t)) / HOUR : null;
        // Without git history (a shallow clone), fall back to the story's date.
        if (age == null ? s.date >= addDays(today, -1) : age <= VIDEO_WINDOW_H) recent.push({ s, age });
    }
    const gaps = recent.filter(r => !have.has(r.s.id));
    return {
        checked: recent.length,
        missing: gaps.filter(r => r.age == null || r.age >= VIDEO_GRACE_H).map(r => r.s),
        pending: gaps.filter(r => r.age != null && r.age < VIDEO_GRACE_H).map(r => r.s),
    };
}

function videoLine(r) {
    if (!r.missing.length) {
        const extra = r.pending.length ? ` (${r.pending.length} merged under ${VIDEO_GRACE_H}h ago, still rendering)` : '';
        return { ok: true, line: `All ${r.checked} stories published in the last 2 days have a public video${extra}` };
    }
    return {
        ok: false,
        line: `${r.missing.length} of ${r.checked} stories published in the last 2 days have no public video (missing or hidden): ${r.missing.map(s => `${s.sport}/${s.slug}`).join(', ')}`,
    };
}

// ---------- 3. Stuck story PRs ----------

// prs: [{ number, html_url, draft, head: { ref }, ci: { conclusion, updated_at } | null,
//         refusedAt: ISO of the latest "Not auto-published" comment | null }]
// A PR is green when its latest CI run on the head commit succeeded. The gate
// comments only after CI finishes, so a refusal older than that green run was
// about an earlier commit: the gate never answered the current one.
function stuckPRs(prs, { now }) {
    const stuck = [];
    const refused = [];
    for (const p of prs) {
        if (p.draft || !String(p.head && p.head.ref).startsWith('stories/')) continue;
        if (!p.ci || p.ci.conclusion !== 'success') continue;
        const greenAt = Date.parse(p.ci.updated_at);
        if (p.refusedAt && Date.parse(p.refusedAt) >= greenAt) { refused.push(p); continue; }
        if ((now - greenAt) / 60000 >= STUCK_AFTER_MIN) stuck.push({ ...p, greenAt });
    }
    return { stuck, refused };
}

function stuckLines(r) {
    const out = r.stuck.map(p => ({ ok: false, line: `PR #${p.number} (${p.head.ref}) stuck open: CI green since ${etTime(new Date(p.greenAt))} ET ${etDate(new Date(p.greenAt))} and the auto-merge never answered`, url: p.html_url }));
    for (const p of r.refused) out.push({ ok: null, line: `PR #${p.number} (${p.head.ref}) waiting for you: the auto-merge gate refused it`, url: p.html_url });
    if (!out.length) out.push({ ok: true, line: 'No stories/* PR stuck open' });
    return out;
}

// ---------- 4. Post queue ----------

// videos: /media/videos.json entries; queueText: every comment and body of the
// recent video-queue issues, joined. A video counts as queued when its download
// link appears there; one with a TikTok link is already posted.
const QUEUE_LABEL = 'video-queue';
const QUEUE_WINDOW_D = 7;

function queueGaps(videos, queueText, { today }) {
    const cutoff = addDays(today, -QUEUE_WINDOW_D);
    const recent = videos.filter(v => String(v.date || '') >= cutoff && !v.tiktokUrl);
    return { checked: recent.length, missing: recent.filter(v => !queueText.includes(`/media/${v.id}.mp4`)) };
}

function queueLine(r) {
    if (!r.missing.length) return { ok: true, line: `All ${r.checked} unposted public videos from the last ${QUEUE_WINDOW_D} days are on a post queue` };
    return {
        ok: false,
        line: `${r.missing.length} public video${r.missing.length === 1 ? '' : 's'} from the last ${QUEUE_WINDOW_D} days on no post queue and with no TikTok link: ${r.missing.map(v => v.id).join(', ')}. Queue them (Video Render, queue_ids) or, if already posted, add the link in /admin/videos`,
    };
}

// ---------- I/O ----------

function ghGetSync(p) {
    return JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30000 }));
}

async function ghGet(p) {
    try { return ghGetSync(p); } catch (_) { /* fall through to public REST */ }
    const r = await fetch(`https://api.github.com/${p}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'sportstrata-desk-watchdog' } });
    if (!r.ok) throw new Error(`GitHub ${r.status} on ${p.split('?')[0]}`);
    return r.json();
}

function gitMergedAt(s, root = ROOT) {
    const rel = path.relative(root, s.file);
    try {
        const out = execFileSync('git', ['log', '--first-parent', '--diff-filter=A', '-1', '--format=%cI', '--', rel], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        return out || null;
    } catch (_) { return null; }
}

async function checkDesk(yesterday) {
    const issues = await ghGet(`repos/${REPO}/issues?labels=${RUN_LOG_LABEL}&state=all&per_page=30`);
    const log = issues.find(i => i.title === runLogTitle(yesterday));
    const since = `${addDays(yesterday, -1)}T00:00:00Z`;
    const comments = log ? await ghGet(`repos/${REPO}/issues/${log.number}/comments?since=${since}&per_page=100`) : [];
    const prs = await ghGet(`repos/${REPO}/pulls?state=all&sort=created&direction=desc&per_page=50`);
    return deskRun(yesterday, { comments, prs, logExists: issues.length > 0 });
}

async function checkVideos(now, today) {
    const r = await fetch(`${SITE}/media/videos.json`, { headers: { 'User-Agent': 'sportstrata-desk-watchdog' } });
    if (!r.ok) throw new Error(`video list answered ${r.status}`);
    const ids = ((await r.json()).videos || []).map(v => v.id);
    return videoLine(videoGaps(publishedStories(ROOT), ids, { now, today, mergedAt: s => gitMergedAt(s) }));
}

async function checkStuck(now) {
    const open = (await ghGet(`repos/${REPO}/pulls?state=open&per_page=100`)).filter(p => !p.draft && String(p.head.ref).startsWith('stories/'));
    const prs = [];
    for (const p of open) {
        const runs = await ghGet(`repos/${REPO}/actions/runs?head_sha=${p.head.sha}&per_page=20`);
        const ci = (runs.workflow_runs || []).filter(w => w.name === CI_WORKFLOW).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] || null;
        const comments = await ghGet(`repos/${REPO}/issues/${p.number}/comments?per_page=100`);
        const refusals = comments.filter(c => String(c.body || '').startsWith(REFUSED));
        prs.push({ ...p, ci, refusedAt: refusals.length ? refusals[refusals.length - 1].created_at : null });
    }
    return stuckLines(stuckPRs(prs, { now }));
}

async function checkQueue(today) {
    const r = await fetch(`${SITE}/media/videos.json`, { headers: { 'User-Agent': 'sportstrata-desk-watchdog' } });
    if (!r.ok) throw new Error(`video list answered ${r.status}`);
    const videos = (await r.json()).videos || [];
    const issues = await ghGet(`repos/${REPO}/issues?labels=${QUEUE_LABEL}&state=all&sort=created&direction=desc&per_page=3`);
    const parts = [];
    for (const i of issues) {
        parts.push(i.body || '');
        for (const c of await ghGet(`repos/${REPO}/issues/${i.number}/comments?per_page=100`)) parts.push(c.body || '');
    }
    return queueLine(queueGaps(videos, parts.join('\n'), { today }));
}

async function attempt(name, fn) {
    try { return [].concat(await fn()); } catch (e) { return [{ ok: null, line: `${name}: could not check (${e.message})` }]; }
}

const MARK = { true: '✅', false: '❌', null: '⚠️' };
const render = items => items.map(i => `- ${MARK[i.ok]} ${i.line}${i.url ? ` (${i.url})` : ''}`).join('\n');

async function main() {
    const args = process.argv.slice(2);
    const val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
    const now = val('--now') ? Date.parse(val('--now')) : Date.now();
    const today = val('--today') || etDate(new Date(now));
    const yesterday = addDays(today, -1);
    const items = [
        ...await attempt('Story desk', () => checkDesk(yesterday)),
        ...await attempt('Videos', () => checkVideos(now, today)),
        ...await attempt('Stuck story PRs', () => checkStuck(now)),
        ...await attempt('Post queue', () => checkQueue(today)),
    ];
    if (args.includes('--json')) console.log(JSON.stringify({ today, items }, null, 2));
    else console.log(render(items));
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });

module.exports = { queueGaps, queueLine, deskRun, videoGaps, videoLine, stuckPRs, stuckLines, render, runLogTitle, etDate, addDays, signedOn };
