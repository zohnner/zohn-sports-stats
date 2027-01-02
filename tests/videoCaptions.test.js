// ============================================================
// Video captions and hashtags (D-236): the league tag plus the script's own
// (teams, players, a topic), 5 at most, no filler; caption-only scripts; an
// out-of-date caption is updated in place, never by a re-render.
// Run: node --test tests/videoCaptions.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const V = require('../tools/videos/video-plan.cjs');
const R = require('../tools/videos/render-missing.cjs');
const Q = require('../tools/videos/post-queue.cjs');
const C = require('../tools/videos/captions.cjs');

const plan = o => ({ sport: 'nba', teamName: 'Milwaukee Bucks', hashtags: null, ...o });

test('tags: league first, then the script\'s, at most 5, no case-insensitive duplicates', () => {
    assert.deepEqual(V.captionTags(plan({ hashtags: ['#MilwaukeeBucks', '#SanAntonioSpurs', '#nba', '#NBAStats'] })),
        ['#NBA', '#MilwaukeeBucks', '#SanAntonioSpurs', '#NBAStats']);
    assert.equal(V.captionTags(plan({ hashtags: ['#AaaA', '#BbbB', '#CccC', '#DddD', '#EeeE'] })).length, V.MAX_TAGS);
});

test('tags without a script: the team by name and #SportsStats; no brand tag', () => {
    assert.deepEqual(V.captionTags(plan()), ['#NBA', '#MilwaukeeBucks', '#SportsStats']);
    assert.deepEqual(V.captionTags(plan({ sport: 'ncaab', teamName: '' })), ['#CollegeBasketball', '#SportsStats']);
    assert.ok(!V.captionTags(plan()).some(t => /sportstrata/i.test(t)));
});

test('planted fault: filler, malformed, number-only or too many hashtags are refused', () => {
    assert.match(V.hashtagProblems(['#fyp']).join(), /says nothing about the video/);
    assert.match(V.hashtagProblems(['#Viral']).join(), /says nothing/);
    assert.match(V.hashtagProblems(['Bucks']).join(), /must be # then letters/);
    assert.match(V.hashtagProblems(['#132']).join(), /must be # then letters/);
    assert.match(V.hashtagProblems(['#san-antonio']).join(), /must be # then letters/);
    assert.match(V.hashtagProblems(['#AaaA', '#BbbB', '#CccC', '#DddD', '#EeeE']).join(), /at most 4/);
    assert.deepEqual(V.hashtagProblems(['#Philadelphia76ers', '#49ers', '#LeBronJames']), []);
});

test('a caption-only script: caption and hashtags, nothing on screen', () => {
    assert.deepEqual(V.scriptShapeProblems({ story: 'nba/x', caption: 'c', hashtags: ['#DetroitPistons'] }), []);
    assert.match(V.scriptShapeProblems({ story: 'nba/x', caption: 'c', teamName: 'Detroit Pistons' }).join(), /holds only story, caption, cta, pinned, hashtags/);
    assert.match(V.scriptShapeProblems({ story: 'nba/x' }).join(), /needs one of caption, cta, pinned, hashtags/);
    const p = V.planForStory('nba', '2026-11-25-pistons-hold-magic-86-fewest-allowed');
    assert.equal(p.scripted, false, 'the beats still come from the story');
    assert.match(V.planMeta(p).caption, /^The Detroit Pistons held Orlando to 86[\s\S]*\nvia [^\n]+\n#NBA #DetroitPistons #OrlandoMagic #NBAStats$/);
});

test('every committed script: at most 5 tags on the caption, no filler, no link', () => {
    const root = path.join(__dirname, '..', 'content', 'videos');
    for (const sport of fs.readdirSync(root)) for (const f of fs.readdirSync(path.join(root, sport))) {
        const meta = V.planMeta(V.planForStory(sport, f.replace(/\.json$/, '')));
        const tags = meta.caption.split('\n').pop().split(' ');
        assert.ok(tags.length >= 3 && tags.length <= 5, `${f}: ${tags.length} tags`);
        assert.deepEqual(C.captionProblems(meta.caption), [], f);
        assert.ok(meta.pinned && meta.pinned.length <= 150, `${f}: pinned line`);
        assert.ok(tags.every(t => /^#\w+$/.test(t)), f);
        assert.ok(meta.caption.length <= 2200, f);
    }
});

test('pickRecaption: unposted videos with a stale caption, never posted ones or ones being re-rendered', () => {
    const stories = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }));
    const videos = [
        { id: 'a', status: 'ready', caption: 'old', pinned: 'p' },
        { id: 'b', status: 'ready', caption: 'new b', pinned: 'p' },
        { id: 'c', status: 'posted', caption: 'old', pinned: 'p' },
        { id: 'd', status: 'ready', caption: 'old', pinned: 'p' },
    ];
    const out = R.pickRecaption(stories, videos, s => `new ${s.id}`, new Set(['d']));
    assert.deepEqual(out.map(r => [r.video.id, r.caption]), [['a', 'new a']]);
    assert.deepEqual(R.pickRecaption(stories, videos, () => { throw new Error('bad story'); }), [], 'a story that fails to plan is skipped');
});

test('the queue marks a new caption', () => {
    const body = Q.batch([{ id: 'nba-2026-12-02-x', kind: 'data', sport: 'nba', date: '2026-12-02', title: 'T', caption: 'C', visibility: 'public', status: 'ready', story: 'nba/2026-12-02-x', recaption: true }]);
    assert.match(body, /### ✏️ New caption: T/);
    assert.match(body, /same video, better caption/);
});

test('planted fault: a caption-only edit never counts as a script change that re-renders', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-'));
    const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q');
    const rel = path.join('content', 'videos', 'nba');
    fs.mkdirSync(path.join(root, rel), { recursive: true });
    const file = path.join(root, rel, 's.json');
    const commit = (obj, date) => { fs.writeFileSync(file, JSON.stringify(obj)); git('add', '-A'); execFileSync('git', ['commit', '-qm', 'x'], { cwd: root, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } }); };
    const s = { sport: 'nba', slug: 's' };
    commit({ story: 'nba/s', caption: 'a' }, '2026-12-01T10:00:00Z');
    assert.equal(R.scriptCommittedAt(s, root), null, 'a caption-only script changes nothing on screen');
    commit({ story: 'nba/s', caption: 'a', beats: [{ type: 'hook', text: 'x' }] }, '2026-12-01T11:00:00Z');
    assert.equal(Date.parse(R.scriptCommittedAt(s, root)), Date.parse('2026-12-01T11:00:00Z'));
    commit({ story: 'nba/s', caption: 'b', hashtags: ['#NBAStats'], beats: [{ type: 'hook', text: 'x' }] }, '2026-12-01T12:00:00Z');
    assert.equal(Date.parse(R.scriptCommittedAt(s, root)), Date.parse('2026-12-01T11:00:00Z'), 'caption and hashtags alone: still the 11:00 cut');
    commit({ story: 'nba/s', caption: 'b', hashtags: ['#NBAStats'], beats: [{ type: 'hook', text: 'y' }] }, '2026-12-01T13:00:00Z');
    assert.equal(Date.parse(R.scriptCommittedAt(s, root)), Date.parse('2026-12-01T13:00:00Z'));
    fs.rmSync(root, { recursive: true, force: true });
});
