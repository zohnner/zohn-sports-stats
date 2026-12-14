// ============================================================
// Stories auto-publish gate (D-187): tools/stories/automerge-check.cjs, plus
// the D-187 additions to story-core (new sports, the news hook).
// Run: node --test tests/storyAutomerge.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeProblems } = require('../tools/stories/automerge-check.cjs');
const core = require('../tools/stories/story-core.cjs');

const story = date => `---\ntitle: T\ndek: D\ndate: ${date}\nseason: 2027\nteams: [BOS]\nhero_stat: H\n---\nBody.`;
const reader = date => () => story(date);
const add = p => ({ filename: p, status: 'added' });

test('a fresh story PR passes and returns its new slugs', () => {
    const files = [add('content/nba/stories/2026-10-27-celtics-x.md'), add('content/nba/stories/2026-10-27-celtics-x.facts.json'),
        add('content/nba/stories/2026-10-27-celtics-x.social.md'), { filename: 'content/nba/stories/index.json', status: 'modified' }];
    assert.deepEqual(mergeProblems(files, reader('2026-10-27'), '2026-10-27'), { problems: [], slugs: ['2026-10-27-celtics-x'], scripts: 0 });
});

test('anything outside content/<sport>/stories/ blocks the merge', () => {
    for (const p of ['tools/stories/story-core.cjs', '.github/workflows/story-automerge.yml', 'content/nfl/fields/x.json', 'content/nhl/stories/x.md']) {
        const { problems } = mergeProblems([add(p)], reader('2026-10-27'), '2026-10-27');
        assert.ok(problems.some(x => x.includes('outside the story fence')), p);
    }
});

test('a rename out of the fence is caught by its old path too', () => {
    const files = [{ filename: 'content/nfl/stories/x.md', previous_filename: 'js/app.js', status: 'renamed' }];
    assert.equal(mergeProblems(files, reader('2026-10-27'), '2026-10-27').problems.length, 1);
});

test('stale stories wait for the owner; deletions (unpublish) pass', () => {
    const stale = mergeProblems([add('content/mlb/stories/2026-10-20-x.md')], reader('2026-10-20'), '2026-10-27');
    assert.match(stale.problems[0], /more than 3 days/);
    const fresh = mergeProblems([add('content/mlb/stories/2026-10-24-x.md')], reader('2026-10-24'), '2026-10-27');
    assert.deepEqual(fresh.problems, []);
    const removed = mergeProblems([{ filename: 'content/nfl/stories/2026-09-30-x.md', status: 'removed' }], () => { throw new Error('unread'); }, '2026-10-27');
    assert.deepEqual(removed, { problems: [], slugs: [], scripts: 0 });
});

test('an empty PR does not merge', () => {
    assert.deepEqual(mergeProblems([], reader('2026-10-27'), '2026-10-27').problems, ['PR changes no files']);
});

const FACTS = { facts: [{ key: 'pts', value: 112, source: 'https://x' }, { key: 'g', value: 4, source: 'https://x' }] };

test('news words are allowed in the hook only, and hook numbers still need facts', () => {
    const meta = { title: 'T', dek: 'D', hero_stat: 'H', season: 2027, hook: 'Celtics place star on IR after injury', hook_url: 'https://www.espn.com/x' };
    assert.deepEqual(core.checkStory({ meta, body: 'Boston scored 112 in 4 games without him.' }, FACTS, '', 'nba'), []);
    const inBody = core.checkStory({ meta, body: 'He is on IR and expected to miss time.' }, FACTS, '', 'nba').map(p => p.token);
    assert.ok(inBody.includes('IR') && inBody.includes('expected to'), JSON.stringify(inBody));
    const hookNum = core.checkStory({ meta: { ...meta, hook: 'Out 6 weeks' }, body: 'x' }, FACTS, '', 'nba');
    assert.ok(hookNum.some(p => p.where === 'hook' && p.token === '6'));
});

test('hook and hook_url go together and the URL must be https', () => {
    const base = { title: 'T', dek: 'D', date: '2026-10-27', season: 2027, teams: [], hero_stat: 'H' };
    assert.ok(core.validateMeta({ ...base, hook: 'x' }, 'nba').includes('hook and hook_url go together'));
    assert.ok(core.validateMeta({ ...base, hook: 'x', hook_url: 'javascript:alert(1)' }, 'nba').includes('hook_url must be an https URL'));
    assert.deepEqual(core.validateMeta({ ...base, hook: 'x', hook_url: 'https://www.espn.com/a' }, 'nba'), []);
});

test('new sports: NCAAF needs a week; basketball eyebrows show the season span', () => {
    const base = { title: 'T', dek: 'D', date: '2026-10-27', season: 2026, teams: [], hero_stat: 'H' };
    assert.ok(core.validateMeta(base, 'ncaaf').includes('missing week'));
    assert.equal(core.storyEyebrow({ season: 2027 }, 'nba'), 'NBA · 2026-27 Season');
    assert.equal(core.storyEyebrow({ season: 2027 }, 'ncaab'), 'NCAAB · 2026-27 Season');
    assert.equal(core.storyEyebrow({ week: 9 }, 'ncaaf'), 'NCAAF Week 9');
});

test('basketball phrases exempt structure, not stats', () => {
    const meta = { title: 'T', dek: 'D', hero_stat: 'H', season: 2027 };
    const body = 'In the 4th quarter of Game 3 the 76ers hit a 3-pointer to open the 2026-27 season. They scored 112.';
    assert.deepEqual(core.checkStory({ meta, body }, FACTS, '', 'nba'), []);
    assert.ok(core.checkStory({ meta, body: 'They scored 113.' }, FACTS, '', 'nba').some(p => p.token === '113'));
});

// D-229: Muse may ship a story's video script in the same PR.
test('a video script for a story in the same PR auto-merges', () => {
    const files = [add('content/nba/stories/2026-10-27-celtics-x.md'), add('content/nba/stories/2026-10-27-celtics-x.facts.json'),
        { filename: 'content/nba/stories/index.json', status: 'modified' }, add('content/videos/nba/2026-10-27-celtics-x.json')];
    assert.deepEqual(mergeProblems(files, reader('2026-10-27'), '2026-10-27'), { problems: [], slugs: ['2026-10-27-celtics-x'], scripts: 1 });
});

test('planted fault: a script for an unpublished story, renamed, or outside a story sport waits for the owner', () => {
    const NOT = /neither in this PR nor published/;
    const alone = mergeProblems([add('content/videos/nba/2026-10-27-celtics-x.json')], reader('2026-10-27'), '2026-10-27');
    assert.ok(alone.problems.some(p => NOT.test(p)), alone.problems.join());
    const other = mergeProblems([add('content/nba/stories/2026-10-27-celtics-x.md'), add('content/videos/nba/2026-10-27-knicks-y.json')], reader('2026-10-27'), '2026-10-27');
    assert.ok(other.problems.some(p => NOT.test(p)));
    const wrongSport = mergeProblems([add('content/nba/stories/2026-10-27-celtics-x.md'), add('content/videos/nfl/2026-10-27-celtics-x.json')], reader('2026-10-27'), '2026-10-27');
    assert.ok(wrongSport.problems.some(p => NOT.test(p)));
    const renamed = mergeProblems([add('content/nba/stories/2026-10-27-celtics-x.md'),
        { filename: 'content/videos/nba/2026-10-27-celtics-x.json', previous_filename: 'content/videos/nba/2026-10-20-old.json', status: 'renamed' }], reader('2026-10-27'), '2026-10-27');
    assert.ok(renamed.problems.some(p => /renamed or moved/.test(p)));
    for (const p of ['content/videos/nhl/2026-10-27-x.json', 'content/videos/nba/x.mp4', 'content/videos/nba/sub/2026-10-27-x.json']) {
        const r = mergeProblems([add('content/nba/stories/2026-10-27-x.md'), add(p)], reader('2026-10-27'), '2026-10-27');
        assert.ok(r.problems.some(x => /outside the story fence/.test(x)), p);
    }
});

test('unpublishing a story may delete its script in the same PR', () => {
    const files = [{ filename: 'content/nfl/stories/2026-09-30-x.md', status: 'removed' }, { filename: 'content/videos/nfl/2026-09-30-x.json', status: 'removed' }];
    assert.deepEqual(mergeProblems(files, () => { throw new Error('unread'); }, '2026-10-27'), { problems: [], slugs: [], scripts: 1 });
});

test('CI checks every video script, so a bad number blocks the merge', () => {
    const ci = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');
    assert.match(ci, /run: node tools\/videos\/check-scripts\.cjs/);
});

test('CI runs on stacked PRs, and auto-publish only merges a PR aimed at main', () => {
    const read = f => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', f), 'utf8');
    assert.match(read('ci.yml'), /^  pull_request:\n\n/m);
    assert.match(read('story-automerge.yml'), /gh pr list --base main --head/);
});

// D-230: the story desk's scripts-only PRs, for stories already published.
const publishedReader = stories => p => {
    if (p === 'content/nba/stories/index.json') return JSON.stringify({ stories });
    throw new Error(`unexpected read ${p}`);
};

test('a scripts-only PR merges when each story is published and recent, and reports its scripts', () => {
    const files = [add('content/videos/nba/2026-11-26-lebron-x.json'), { filename: 'content/videos/nba/2026-11-25-spurs-y.json', status: 'modified' }];
    const r = mergeProblems(files, publishedReader([{ slug: '2026-11-26-lebron-x', date: '2026-11-26' }, { slug: '2026-11-25-spurs-y', date: '2026-11-25' }]), '2026-12-02');
    assert.deepEqual(r, { problems: [], slugs: [], scripts: 2 });
});

test('planted fault: a scripts-only PR for an old or unpublished story, or deleting a script alone, waits', () => {
    const idx = publishedReader([{ slug: '2026-11-20-old', date: '2026-11-20' }]);
    const old = mergeProblems([add('content/videos/nba/2026-11-20-old.json')], idx, '2026-12-02');
    assert.ok(old.problems.some(p => /more than 7 days/.test(p)), old.problems.join());
    const missing = mergeProblems([add('content/videos/nba/2026-12-01-not-in-index.json')], idx, '2026-12-02');
    assert.ok(missing.problems.some(p => /neither in this PR nor published/.test(p)));
    const del = mergeProblems([{ filename: 'content/videos/nba/2026-11-20-old.json', status: 'removed' }], idx, '2026-12-02');
    assert.ok(del.problems.some(p => /deleted without its story/.test(p)));
});

test('the auto-merge workflow starts the render itself after a story or scripts merge', () => {
    const wf = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '.github', 'workflows', 'story-automerge.yml'), 'utf8');
    const step = wf.slice(wf.indexOf('- name: Render videos for the merged stories and scripts'));
    assert.match(step, /steps\.check\.outputs\.targets != ''/, 'new stories render without waiting for Share Links (a GITHUB_TOKEN dispatch fires no workflow_run)');
    assert.match(step, /steps\.check\.outputs\.scripts/);
    assert.match(step, /gh workflow run video-render\.yml --ref main/);
});
