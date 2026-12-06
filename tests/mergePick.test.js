const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, linkedIssue } = require('../tools/merge/pick.cjs');
const { loadPolicy } = require('../tools/merge/tiers.cjs');
const { parseQueue } = require('../tools/merge/queue.cjs');

const NOW = Date.parse('2026-12-05T15:00:00Z');
const DAY = 86400e3;
const file = (filename, extra = {}) => ({ filename, status: 'modified', additions: 5, deletions: 1, patch: '@@\n-a\n+b', ...extra });
const pr = (n, o = {}) => ({ number: n, branch: `parity/${n}-x`, draft: false, headSha: `sha${n}`, headDate: NOW - DAY,
    ciGreen: true, labels: [], files: [file('tests/a.test.js')], body: '', current: false, ...o });
const autoPolicy = (tiers = ['anytime', 'site']) => ({ ...loadPolicy(), mode: 'auto', autoTiers: tiers });
const ctx = (o = {}) => ({ policy: autoPolicy(), now: NOW, today: '2026-12-05',
    queueItems: parseQueue('<!-- queue:start -->\n1. #116 build\n2. #167 build deadline:2026-12-06\n<!-- queue:end -->').items,
    paused: null, window: { blocked: false, reason: 'clear' }, ...o });
const types = acts => acts.map(a => `${a.type}:${a.pr}`).sort();

test('linkedIssue reads Refs/Closes/Fixes', () => {
    assert.equal(linkedIssue('Refs #167. Something'), 167);
    assert.equal(linkedIssue('closes #9'), 9);
    assert.equal(linkedIssue('mentions #5 only'), null);
});

test('non-agent branches, story branches, drafts and red CI are ignored', () => {
    const acts = decide([pr(1, { branch: 'feature/x' }), pr(2, { draft: true }), pr(3, { ciGreen: false }), pr(4, { branch: 'stories/2026-12-05-nfl' })], ctx());
    assert.deepEqual(acts, []);
});

test('the deadline-linked PR lands first, ahead of an older one; only one land per pass', () => {
    const acts = decide([pr(1, { headDate: NOW - 3 * DAY, body: 'Refs #116' }), pr(2, { body: 'Refs #167' })], ctx());
    assert.deepEqual(acts.filter(a => a.type === 'land').map(a => a.pr), [2]);
});

test('protected PRs go to the owner once', () => {
    assert.deepEqual(types(decide([pr(1, { files: [file('_headers')] })], ctx())), ['owner:1']);
    assert.deepEqual(decide([pr(1, { files: [file('_headers')], labels: ['needs-owner'] })], ctx()), []);
});

test('site PRs wait during a game window or an open revert; anytime PRs do not', () => {
    const site = pr(1, { files: [file('js/nba.js')] });
    assert.deepEqual(types(decide([site, pr(2)], ctx({ window: { blocked: true, reason: 'NBA game live' } }))), ['land:2', 'wait:1']);
    assert.deepEqual(types(decide([site], ctx({ paused: 412 }))), ['wait:1']);
});

test('needs-rebase holds until the branch contains main, then the label comes off', () => {
    assert.deepEqual(decide([pr(1, { labels: ['needs-rebase'] })], ctx()), []);
    assert.deepEqual(types(decide([pr(1, { labels: ['needs-rebase'], current: true })], ctx())), ['land:1', 'unlabel:1']);
});

test('stale PRs close; batch mode lands without auto; ready-and-current PRs are left alone', () => {
    assert.deepEqual(types(decide([pr(1, { headDate: NOW - 6 * DAY })], ctx())), ['stale:1']);
    const batch = ctx({ policy: { ...loadPolicy(), mode: 'batch', autoTiers: [] } });
    assert.equal(decide([pr(1)], batch)[0].auto, false);
    assert.deepEqual(decide([pr(1, { labels: ['ready-to-merge'], current: true })], batch), []);
    assert.equal(decide([pr(1)], ctx({ policy: autoPolicy(['anytime']) }))[0].auto, true);
    assert.equal(decide([pr(1, { files: [file('js/nba.js')] })], ctx({ policy: autoPolicy(['anytime']) }))[0].auto, false);
});

test('a ready-to-merge PR that fell behind main loses the label and is re-stamped', () => {
    const batch = ctx({ policy: { ...loadPolicy(), mode: 'batch', autoTiers: [] } });
    const acts = decide([pr(1, { labels: ['ready-to-merge'], current: false })], batch);
    assert.deepEqual(acts.map(a => a.type), ['unlabel', 'land']);
    assert.equal(acts[0].label, 'ready-to-merge');
});

test('planted fault: batch mode never holds two stamped PRs at once (they would share a version)', () => {
    const batch = ctx({ policy: { ...loadPolicy(), mode: 'batch', autoTiers: [] } });
    const acts = decide([pr(1, { labels: ['ready-to-merge'], current: true }), pr(2)], batch);
    assert.deepEqual(types(acts), ['wait:2']);
    assert.match(acts[0].reason, /#1/);
    const mixed = ctx({ policy: autoPolicy(['anytime']) });
    const held = pr(1, { labels: ['ready-to-merge'], current: true, files: [file('js/nba.js')] });
    assert.deepEqual(types(decide([held, pr(2)], mixed)), ['land:2'], 'an auto merge still lands; the held PR is re-stamped after');
    assert.deepEqual(types(decide([held, pr(3, { files: [file('js/mlb.js')] })], mixed)), ['wait:3']);
});

test('while post-deploy is still checking the last merge, nothing lands; the candidate waits', () => {
    const acts = decide([pr(1), pr(2, { body: 'Refs #167' })], ctx({ deployCheckRunning: true }));
    assert.deepEqual(acts, [{ type: 'wait', pr: 2, reason: 'previous merge still being checked' }]);
});
