// ============================================================
// Video post queue (D-234): tools/videos/post-queue.cjs builds one batch
// comment per render run for the week's "🎬 Video post queue" issue, and
// tools/stories/share-queue.sh files it under the video-queue label.
// Run: node --test tests/videoPostQueue.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Q = require('../tools/videos/post-queue.cjs');

const ROOT = path.join(__dirname, '..');
const V = {
    id: 'nba-2026-12-02-bucks-132-most-spurs-allowed', kind: 'data', visibility: 'public', status: 'ready',
    title: 'The Bucks put up 132, the most the Spurs have allowed', sport: 'nba', date: '2026-12-02',
    story: 'nba/2026-12-02-bucks-132-most-spurs-allowed', durationSec: 18.4,
    caption: 'The Bucks put up 132 on the Spurs.\n\n#nba #sportsstats #sportstrata',
};

test('a batch carries the download link, poster, caption with hashtags, story and the mark-posted step', () => {
    const md = Q.batch([V]);
    assert.match(md, /^\*\*1 video ready to post\*\*/);
    assert.ok(md.includes(`[⬇️ Download the video](https://sportstrata.cc/media/${V.id}.mp4?download=1)`));
    assert.ok(md.includes(`src="https://sportstrata.cc/media/${V.id}.jpg"`));
    assert.ok(md.includes('```text\nThe Bucks put up 132 on the Spurs.\n\n#nba #sportsstats #sportstrata\n```'));
    assert.ok(md.includes('Story: https://sportstrata.cc/nba/stories/2026-12-02-bucks-132-most-spurs-allowed'));
    assert.match(md, /Mark posted/);
    assert.match(md, /18s/);
});

test('a re-render is marked as a new cut that replaces the earlier one', () => {
    const md = Q.batch([{ ...V, rerender: true }]);
    assert.match(md, /### 🔁 New cut: /);
    assert.match(md, /replaces the earlier cut/);
});

test('planted fault: a private, posted, archived or invalid video is never queued', () => {
    assert.equal(Q.batch([{ ...V, visibility: 'private' }]), '');
    assert.equal(Q.batch([{ ...V, status: 'posted' }]), '');
    assert.equal(Q.batch([{ ...V, status: 'archived' }]), '');
    assert.equal(Q.batch([{ ...V, kind: 'footage' }]), '');
    assert.equal(Q.batch([]), '');
    assert.equal(Q.batch(null), '');
    assert.match(Q.batch([V, { ...V, id: 'nba-x-private', visibility: 'private' }]), /^\*\*1 video ready/);
});

test('a caption with backticks cannot break out of its copy block', () => {
    const f = Q.fence('a ``` b');
    assert.ok(f.startsWith('````text\n') && f.endsWith('\n````'));
});

test('the title is escaped; no caption falls back to the title', () => {
    const md = Q.batch([{ ...V, title: 'A <b>bold</b> claim', caption: undefined }]);
    assert.match(md, /^### A &lt;b&gt;bold&lt;\/b&gt; claim$/m, 'the heading is escaped');
    assert.match(md, /```text\nA <b>bold<\/b> claim\n```/, 'inside a code block GitHub shows text as is');
});

test('the CLI turns a missing or empty queue file into nothing to post', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vq-'));
    const run = f => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'videos', 'post-queue.cjs'), f], { encoding: 'utf8' });
    assert.equal(run(path.join(dir, 'none.json')).stdout, '');
    fs.writeFileSync(path.join(dir, 'q.json'), JSON.stringify([V]));
    assert.match(run(path.join(dir, 'q.json')).stdout, /1 video ready to post/);
});

test('Video Render queues what it uploaded on the weekly video-queue issue', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'video-render.yml'), 'utf8');
    const job = wf.slice(wf.indexOf('\n  render:'));
    assert.match(job, /issues: write/);
    assert.match(job, /render-missing\.cjs .*--queue "\$RUNNER_TEMP\/queue\.json"/);
    assert.match(job, /QUEUE_LABEL: video-queue/);
    assert.match(job, /QUEUE_NAME: 🎬 Video post queue/);
    assert.match(job, /post-queue\.cjs "\$RUNNER_TEMP\/queue\.json" > post\.md/);
    assert.match(job, /bash tools\/stories\/share-queue\.sh post\.md/);
    assert.match(fs.readFileSync(path.join(ROOT, 'tools', 'videos', 'render-missing.cjs'), 'utf8'), /rerender: true/);
});

const bashOk = spawnSync('bash', ['-c', 'date -u -d 2026-11-12 +%u'], { encoding: 'utf8' }).stdout.trim() === '4';

test('share-queue.sh files the batch under the video label and title when told to', { skip: bashOk ? false : 'needs bash with GNU date' }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vq-'));
    const log = path.join(dir, 'calls.log');
    fs.writeFileSync(path.join(dir, 'gh'), [
        '#!/usr/bin/env bash',
        `echo "$*" >> "${log}"`,
        'case "$1 $2" in',
        '  "issue list") printf "12\\t🎬 Video post queue — week of 2026-11-23\\n" ;;',
        '  "issue create") echo "https://github.com/o/r/issues/901" ;;',
        'esac',
    ].join('\n'), { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'post.md'), 'batch');
    const r = spawnSync('bash', [path.join(ROOT, 'tools', 'stories', 'share-queue.sh'), path.join(dir, 'post.md')], {
        encoding: 'utf8',
        env: { ...process.env, TODAY: '2026-12-02', PATH: `${dir}${path.delimiter}${process.env.PATH}`, QUEUE_LABEL: 'video-queue', QUEUE_NAME: '🎬 Video post queue', QUEUE_INTRO: 'Videos.' },
    });
    assert.equal(r.status, 0, r.stderr);
    const calls = fs.readFileSync(log, 'utf8');
    assert.match(calls, /label create video-queue/);
    assert.match(calls, /issue list --label video-queue/);
    assert.match(calls, /issue close 12/);
    assert.match(calls, /issue create --title 🎬 Video post queue — week of 2026-11-30 --label video-queue/);
    assert.match(calls, /issue comment 901/);
});

test('a manual run can rebuild the queue: every video from the last 7 days, newest first, this run\'s cut winning', () => {
    const { queueAll } = require('../tools/videos/render-missing.cjs');
    const all = [
        { id: 'old', date: '2026-11-24', status: 'ready', visibility: 'public' },
        { id: 'a', date: '2026-11-26', status: 'ready', visibility: 'public', caption: 'old cut' },
        { id: 'b', date: '2026-12-02', status: 'posted', visibility: 'public' },
    ];
    const uploaded = [{ id: 'a', date: '2026-11-26', status: 'ready', visibility: 'public', caption: 'new cut', rerender: true },
        { id: 'c', date: '2026-12-02', status: 'ready', visibility: 'public' }];
    const q = queueAll(all, uploaded, '2026-12-02');
    assert.deepEqual(q.map(m => m.id), ['b', 'c', 'a']);
    assert.equal(q.find(m => m.id === 'a').caption, 'new cut');
    assert.doesNotMatch(Q.batch(q), /### .*\bb\b/, 'a posted video is still never queued');
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'video-render.yml'), 'utf8');
    assert.match(wf, /queue_all:/);
    assert.match(wf, /QALL: \$\{\{ inputs\.queue_all && '--queue-all' \|\| '' \}\}/);
});

test('a manual run can queue named videos: any date, ready ones only, junk ids dropped', () => {
    const { queueIds, parseIds } = require('../tools/videos/render-missing.cjs');
    assert.deepEqual(parseIds('nba-x, ncaab-y\n$(boom), NBA-Z, ../etc'), ['nba-x', 'ncaab-y'], 'only id-shaped tokens');
    const all = [
        { id: 'nba-x', kind: 'data', date: '2026-11-01', status: 'ready', visibility: 'public', sport: 'nba', title: 'Old X', slug: 'x', caption: 'c' },
        { id: 'ncaab-y', kind: 'data', date: '2026-11-25', status: 'posted', visibility: 'public', sport: 'ncaab', title: 'Posted Y', slug: 'y', caption: 'c' },
        { id: 'nfl-z', kind: 'data', date: '2026-12-02', status: 'ready', visibility: 'public', sport: 'nfl', title: 'Unnamed Z', slug: 'z', caption: 'c' },
    ];
    const q = queueIds(all, [], ['nba-x', 'ncaab-y', 'missing']);
    assert.deepEqual(q.map(m => m.id), ['nba-x', 'ncaab-y'], 'only the named ones, outside the 7-day window too');
    const md = Q.batch(q);
    assert.match(md, /Old X/);
    assert.doesNotMatch(md, /Posted Y/, 'a posted video is still never queued');
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'video-render.yml'), 'utf8');
    assert.match(wf, /queue_ids:/);
    assert.match(wf, /QIDS: \$\{\{ inputs\.queue_ids \}\}/, 'the input reaches the script through env, never spliced into the command');
    assert.doesNotMatch(wf, /run:[^\n]*inputs\.queue_ids/);
});

test('planted fault: a named video that isn\'t queued says why in a public annotation', () => {
    const { explainIds, queueIds } = require('../tools/videos/render-missing.cjs');
    const all = [
        { id: 'nba-x', kind: 'data', date: '2026-11-01', status: 'ready', visibility: 'public', sport: 'nba', title: 'X', slug: 'x', caption: 'c' },
        { id: 'ncaab-y', kind: 'data', date: '2026-11-25', status: 'posted', visibility: 'public', sport: 'ncaab', title: 'Y', slug: 'y', caption: 'c' },
    ];
    const ids = ['nba-x', 'ncaab-y', 'nfl-gone'];
    const lines = explainIds(ids, queueIds(all, [], ids), ids.join(','));
    assert.match(lines[0], /^::notice title=queue_ids::nba-x: queued$/);
    assert.match(lines[1], /^::warning title=queue_ids::ncaab-y: not queued, status posted/);
    assert.match(lines[2], /^::warning title=queue_ids::nfl-gone: no such video/);
    assert.match(explainIds([], [], 'Blazers!')[0], /none of "Blazers!" looks like a video id/);
});

test('planted fault: the queue label color is a quoted hex string, never a YAML number', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'video-render.yml'), 'utf8');
    const m = /QUEUE_COLOR:\s*(\S+)/.exec(wf);
    assert.ok(m, 'QUEUE_COLOR is set');
    assert.match(m[1], /^(['"])[0-9A-Fa-f]{6}\1$/, `QUEUE_COLOR ${m[1]} must be quoted: unquoted 5319E7 parses as 5319e7`);
    const sh = fs.readFileSync(path.join(ROOT, 'tools', 'stories', 'share-queue.sh'), 'utf8');
    assert.match(sh, /\^\[0-9A-Fa-f\]\{6\}\$/, 'share-queue.sh refuses a color that is not 6 hex digits');
});
