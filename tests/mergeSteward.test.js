const test = require('node:test');
const assert = require('node:assert/strict');
const { prFromApi } = require('../tools/merge/steward.cjs');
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

test('the deploy URL is read from the Cloudflare Pages summary', () => {
    const s = "<strong>Preview URL:</strong></td><td>\n<a href='https://81161e05.zohn-sports-stats.pages.dev'>https://81161e05.zohn-sports-stats.pages.dev</a>";
    assert.equal(previewUrl(s), 'https://81161e05.zohn-sports-stats.pages.dev');
    assert.equal(previewUrl('no url here'), null);
});

test('with a commit URL and a branch alias in the summary, the commit URL wins', () => {
    const s = "<a href='https://81161e05.zohn-sports-stats.pages.dev'>x</a> <a href='https://feat-x.zohn-sports-stats.pages.dev'>y</a>";
    assert.equal(previewUrl(s), 'https://81161e05.zohn-sports-stats.pages.dev');
});
