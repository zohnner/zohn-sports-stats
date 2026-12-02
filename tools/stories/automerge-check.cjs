#!/usr/bin/env node
// ============================================================
// Auto-publish gate for Muse's story PRs (D-187). Run by
// .github/workflows/story-automerge.yml after CI passes on a stories/* PR.
// CI already proved every story valid and every number sourced; this checks
// what CI can't: the PR touches nothing but story files, and every new story
// is fresh. Anything else stays open for the owner.
//
// D-229: a PR may also carry video scripts, content/videos/<sport>/<slug>.json.
// Each must belong to a story added, changed or (unpublish) removed in the same
// PR, or (D-230, the story desk's scripts-only PRs) to a story already
// published on main (in its index.json at the PR head) and dated within
// SCRIPT_MAX_AGE_DAYS. CI's check-scripts step already proved every number in
// them is in that story's facts file. Anything else stays open for the owner.
//
//   node tools/stories/automerge-check.cjs <files.json> <head-sha> [today]
//       files.json = GitHub's PR files list ([{filename, status, previous_filename}])
//       → exit 0 and prints targets=<slug ...> (new stories) and scripts=<n> to $GITHUB_OUTPUT
//       → exit 1 with the reasons on stderr
// ============================================================
'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const core = require('./story-core.cjs');

// .md and .json only (D-195): the number checker can't read an image, so media
// never auto-publishes.
const FENCE_RE = /^content\/([a-z]+)\/stories\/[^/]+\.(?:md|json)$/;
const STORY_RE = /^content\/([a-z]+)\/stories\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)\.md$/;
const SCRIPT_RE = /^content\/videos\/([a-z]+)\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)\.json$/;
const MAX_AGE_DAYS = 3;
const SCRIPT_MAX_AGE_DAYS = 7;

function daysBetween(a, b) {
    return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

// files: GitHub PR files; readStory(path) → file text at the PR head.
function publishedDate(readStory, sport, slug) {
    try {
        const idx = JSON.parse(readStory(`content/${sport}/stories/index.json`));
        const hit = (idx.stories || []).find(x => x.slug === slug);
        return hit ? String(hit.date) : null;
    } catch (_) { return null; }
}

function mergeProblems(files, readStory, today) {
    const problems = [];
    let scripts = 0;
    const added = [];
    if (!files.length) problems.push('PR changes no files');
    const storiesInPr = new Set(files.map(f => STORY_RE.exec(f.filename)).filter(Boolean)
        .filter(m => core.STORY_SPORTS[m[1]]).map(m => `${m[1]}/${m[2]}`));
    for (const f of files) {
        for (const p of [f.filename, f.previous_filename].filter(Boolean)) {
            const sc = SCRIPT_RE.exec(p);
            if (sc && core.STORY_SPORTS[sc[1]]) {
                scripts++;
                if (p !== f.filename) { problems.push(`video script renamed or moved: ${p}`); continue; }
                if (storiesInPr.has(`${sc[1]}/${sc[2]}`)) continue;
                if (f.status === 'removed') { problems.push(`video script deleted without its story: ${p}`); continue; }
                const date = publishedDate(readStory, sc[1], sc[2]);
                if (!date) problems.push(`video script for a story that is neither in this PR nor published: ${p}`);
                else {
                    const age = daysBetween(date, today);
                    if (!(age >= -1 && age <= SCRIPT_MAX_AGE_DAYS)) problems.push(`video script for a story dated ${date}, more than ${SCRIPT_MAX_AGE_DAYS} days from ${today}: ${p}`);
                }
                continue;
            }
            const m = FENCE_RE.exec(p);
            if (!m || !core.STORY_SPORTS[m[1]]) problems.push(`outside the story fence: ${p}`);
        }
        const s = STORY_RE.exec(f.filename);
        if (s && f.status === 'added' && core.STORY_SPORTS[s[1]]) added.push({ path: f.filename, slug: s[2] });
    }
    for (const { path, slug } of added) {
        let meta;
        try { meta = core.parseStory(readStory(path)).meta; } catch (e) { problems.push(`${slug}: ${e.message}`); continue; }
        const age = daysBetween(String(meta.date), today);
        if (!(age >= -1 && age <= MAX_AGE_DAYS)) problems.push(`${slug}: dated ${meta.date}, more than ${MAX_AGE_DAYS} days from ${today}`);
    }
    return { problems, slugs: added.map(a => a.slug), scripts };
}

if (require.main === module) {
    const [filesPath, sha, today = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
    if (!filesPath || !/^[0-9a-f]{40}$/.test(sha || '')) {
        console.error('usage: automerge-check.cjs <files.json> <head-sha> [YYYY-MM-DD]');
        process.exit(2);
    }
    const files = JSON.parse(fs.readFileSync(filesPath, 'utf8'));
    const readStory = p => execFileSync('git', ['show', `${sha}:${p}`], { encoding: 'utf8' });
    const { problems, slugs, scripts } = mergeProblems(files, readStory, today);
    if (problems.length) {
        for (const p of problems) console.error(`✗ ${p}`);
        process.exit(1);
    }
    const lines = `targets=${slugs.join(' ')}\nscripts=${scripts}`;
    console.log(lines);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines + '\n');
}

module.exports = { mergeProblems, daysBetween, SCRIPT_MAX_AGE_DAYS };
