const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const jobsOf = yml => {
    const out = {};
    let cur = null;
    for (const line of yml.slice(yml.indexOf('\njobs:')).split('\n')) {
        const m = /^  ([a-z-]+):\s*$/.exec(line);
        if (m) { cur = m[1]; out[cur] = ''; continue; }
        if (cur) out[cur] += line + '\n';
    }
    return out;
};
const steward = () => fs.readFileSync('.github/workflows/merge-steward.yml', 'utf8');

test('planted fault: PR code runs only in a read-only job without persisted credentials', () => {
    const j = jobsOf(steward());
    assert.match(j.test, /contents: read/);
    assert.doesNotMatch(j.test, /contents: write/);
    assert.match(j.test, /persist-credentials: false/);
    assert.match(j.test, /node --test tests\/\*\.test\.js/);
    for (const name of ['decide', 'housekeep', 'stamp', 'land']) {
        assert.doesNotMatch(j[name], /node --test/, `${name} must not run PR code`);
    }
    assert.match(j.land, /node main\/tools\/merge\//, 'land runs tools from main');
});

test('planted fault: the steward has no pull_request trigger (it would run the PR\'s copy of this file)', () => {
    const on = steward().split('\njobs:')[0];
    assert.doesNotMatch(on, /^\s+pull_request(_target)?:/m);
});

test('the steward never cancels a pass in progress', () => {
    assert.match(steward(), /group: merge-steward\n\s+cancel-in-progress: false/);
});

test('planted fault: the preview walk fails closed without the Access token', () => {
    const land = jobsOf(steward()).land;
    assert.match(land, /secrets\.CF_ACCESS_CLIENT_ID/);
    assert.match(land, /secrets\.CF_ACCESS_CLIENT_SECRET/);
    assert.match(land, /-z "\$CF_ACCESS_CLIENT_ID"/);
    assert.match(land, /-z "\$CF_ACCESS_CLIENT_SECRET"/);
    const start = land.indexOf('name: Preview walk');
    const step = land.slice(start, land.indexOf('- name:', start + 1));
    assert.match(step, /exit 1/);
    assert.doesNotMatch(step, /route-crawl/);
});

test('planted fault: post-deploy reverts at most once and escalates on a second failure', () => {
    const yml = fs.readFileSync('.github/workflows/post-deploy.yml', 'utf8');
    assert.equal((yml.match(/git revert /g) || []).length, 1, 'exactly one revert command');
    assert.match(yml, /compare\.cjs confirm/);
    assert.match(yml, /escalate/);
    assert.match(yml, /asset-version\.cjs --bump/, 'the revert bumps the version so the edge drops the bad files');
    assert.match(yml, /git rebase --abort/);
    assert.match(yml, /git ls-remote origin refs\/heads\/main/);
    assert.match(yml, /could not be pushed/);
});
