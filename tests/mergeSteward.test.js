const test = require('node:test');
const assert = require('node:assert/strict');
const { isAgentPr, prFromApi, completeFiles, hasOpenIssue } = require('../tools/merge/steward.cjs');
const { loadPolicy, classify } = require('../tools/merge/tiers.cjs');
const { previewUrl } = require('../tools/merge/wait-deploy.cjs');

test('a GitHub PR becomes the steward shape; CI green means the "checks" run succeeded', () => {
    const api = { number: 7, draft: false, body: 'Refs #116', head: { ref: 'parity/116-x', sha: 'abc' }, labels: [{ name: 'x' }] };
    const commit = { commit: { committer: { date: '2026-12-04T10:00:00Z' } } };
    assert.deepEqual(prFromApi(api, [{ filename: 'js/a.js' }], [{ name: 'checks', conclusion: 'success' }], 0, commit), {
        number: 7, branch: 'parity/116-x', draft: false, headSha: 'abc', headDate: Date.parse('2026-12-04T10:00:00Z'),
        ciGreen: true, labels: ['x'], files: [{ filename: 'js/a.js' }], body: 'Refs #116', current: true });
    assert.equal(prFromApi(api, [], [{ name: 'checks', conclusion: 'failure' }], 3, commit).ciGreen, false);
    assert.equal(prFromApi(api, [], [], 3, commit).current, false);
});

test('a stamped head counts as green when the steward posted merge-steward/tested on it', () => {
    const api = { number: 7, draft: false, body: '', head: { ref: 'parity/116-x', sha: 'abc' }, labels: [] };
    const commit = { commit: { committer: { date: '2026-12-04T10:00:00Z' } } };
    const ok = [{ context: 'merge-steward/tested', state: 'success' }];
    assert.equal(prFromApi(api, [], [], 0, commit, ok).ciGreen, true);
    assert.equal(prFromApi(api, [], [], 0, commit, [{ context: 'merge-steward/tested', state: 'pending' }]).ciGreen, false);
    assert.equal(prFromApi(api, [], [], 0, commit, [{ context: 'other', state: 'success' }]).ciGreen, false);
    assert.equal(prFromApi(api, [], [], 0, commit).ciGreen, false);
});

test('the deploy URL is read from the Cloudflare Pages summary', () => {
    const s = "<strong>Preview URL:</strong></td><td>\n<a href='https://81161e05.zohn-sports-stats.pages.dev'>https://81161e05.zohn-sports-stats.pages.dev</a>";
    assert.equal(previewUrl(s), 'https://81161e05.zohn-sports-stats.pages.dev');
    assert.equal(previewUrl('no url here'), null);
});

test('with a commit URL and a branch alias in the summary, the commit URL wins', () => {
    const s = "<a href='https://81161e05.zohn-sports-stats.pages.dev'>x</a> <a href='https://feat-x.zohn-sports-stats.pages.dev'>y</a>";
    assert.equal(previewUrl(s), 'https://81161e05.zohn-sports-stats.pages.dev');
});

test('completeFiles adds a sentinel only when GitHub returned fewer files than changed', () => {
    const two = [{ filename: 'a' }, { filename: 'b' }];
    const out = completeFiles(two, 3);
    assert.equal(out.length, 3);
    assert.equal(out[2].filename, '<incomplete file list>');
    assert.equal(completeFiles([...two, { filename: 'c' }], 3).length, 3);
});

test('planted fault: a PR with more files than GitHub returned is classified protected', () => {
    const files = completeFiles([{ filename: 'js/a.js', status: 'modified', additions: 1, deletions: 0, patch: '+x' }], 2);
    assert.equal(classify(files, loadPolicy(), { branch: 'parity/1-x' }).tier, 'protected');
});

test('hasOpenIssue matches an exact title only', () => {
    const issues = [{ title: 'merge steward failed twice on #7' }];
    assert.equal(hasOpenIssue(issues, 'merge steward failed twice on #7'), true);
    assert.equal(hasOpenIssue(issues, 'merge steward failed twice on #8'), false);
    assert.equal(hasOpenIssue([], 'merge steward failed twice on #7'), false);
});

test('planted fault: a stacked agent PR is not the steward\'s until its base is main', () => {
    const p = (base, ref = 'parity/1-x', full_name = 'o/r') => ({ base: { ref: base }, head: { ref, repo: { full_name } } });
    const policy = loadPolicy();
    assert.equal(isAgentPr(p('main'), policy, 'o/r'), true);
    assert.equal(isAgentPr(p('parity/2-y'), policy, 'o/r'), false);
    assert.equal(isAgentPr(p('main', 'feat/x'), policy, 'o/r'), false);
    assert.equal(isAgentPr(p('main', 'parity/1-x', 'fork/r'), policy, 'o/r'), false);
    assert.equal(isAgentPr({ base: { ref: 'main' }, head: { ref: 'parity/1-x', repo: null } }, policy, 'o/r'), false);
});
