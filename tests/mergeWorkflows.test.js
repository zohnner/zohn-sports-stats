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
const postDeploy = () => fs.readFileSync('.github/workflows/post-deploy.yml', 'utf8');
const NON_PROTECTED_TOOLS = /checks\.cjs|boot-check\.cjs|route-crawl|contract-check|asset-version\.cjs/;

test('planted fault: PR code runs only in a read-only job without persisted credentials', () => {
    const j = jobsOf(steward());
    assert.match(j.test, /contents: read/);
    assert.doesNotMatch(j.test, /contents: write/);
    assert.match(j.test, /persist-credentials: false/);
    assert.match(j.test, /node --test tests\/\*\.test\.js/);
    for (const [name, body] of Object.entries(j)) {
        if (name !== 'test') assert.doesNotMatch(body, /node --test/, `${name} must not run PR code`);
    }
    assert.match(j.merge, /node tools\/merge\/steward\.cjs ok/, 'merge runs the steward from main');
});

test('planted fault: no write-token job runs non-protected tools', () => {
    const writers = [];
    for (const yml of [steward(), postDeploy()]) {
        for (const [name, body] of Object.entries(jobsOf(yml))) {
            if (/contents: write/.test(body)) { writers.push(name); assert.doesNotMatch(body, NON_PROTECTED_TOOLS, `${name} holds a write token`); }
        }
    }
    assert.deepEqual(writers.sort(), ['merge', 'push', 'revert']);
});

// Code in a job can read that job's token (runners have passwordless sudo), so a
// job that runs anytime-tier or PR code holds no write permission of any kind:
// an issues: write token there could add revert-confirmed and lift the pause.
test('planted fault: a job that runs contract or PR code holds no write permission at all', () => {
    const runners = [];
    for (const yml of [steward(), postDeploy()]) {
        for (const [name, raw] of Object.entries(jobsOf(yml))) {
            const body = raw.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
            if (!NON_PROTECTED_TOOLS.test(body) && !/node --test/.test(body)) continue;
            runners.push(name);
            assert.doesNotMatch(body, /:\s*write/, `${name} runs repo code with a write token`);
        }
    }
    for (const name of ['test', 'preview', 'baseline', 'verify', 'confirm']) assert.ok(runners.includes(name), name);
    const p = jobsOf(postDeploy());
    assert.match(p['confirm-report'], /labels\[\]=revert-confirmed/);
    assert.doesNotMatch(p['confirm-report'], /actions\/checkout|node /, 'the report job runs no repo code');
    assert.doesNotMatch(p['deploy-missing'], /actions\/checkout|node /, 'the report job runs no repo code');
});

test('the read-only checking jobs never persist git credentials', () => {
    const s = jobsOf(steward()), p = jobsOf(postDeploy());
    for (const [name, body] of [['preview', s.preview], ['baseline', s.baseline], ['verify', p.verify], ['confirm', p.confirm]]) {
        assert.match(body, /persist-credentials: false/, name);
        assert.doesNotMatch(body, /contents: write/, name);
    }
});

test('every steward and post-deploy job has a timeout', () => {
    for (const yml of [steward(), postDeploy()]) {
        for (const [name, body] of Object.entries(jobsOf(yml))) assert.match(body, /timeout-minutes: \d+/, name);
    }
});

test('the push job marks the stamped head tested; batch mode stops in push', () => {
    const push = jobsOf(steward()).push;
    assert.match(push, /statuses\/\$STAMPED" -f state=success -f context=merge-steward\/tested/);
    assert.match(push, /ready-to-merge/);
});

test('a stamp that pulls in a workflow change goes back for a rebase', () => {
    const j = jobsOf(steward());
    assert.match(j.stamp, /git diff --name-only "\$HEAD_SHA" HEAD \| grep -q '\^\\.github\/workflows\/'/);
    assert.match(j.conflict, /main changed a workflow file since this branch was cut/);
});

test('planted fault: the steward has no pull_request trigger (it would run the PR\'s copy of this file)', () => {
    const on = steward().split('\njobs:')[0];
    assert.doesNotMatch(on, /^\s+pull_request(_target)?:/m);
});

test('the steward never cancels a pass in progress', () => {
    assert.match(steward(), /group: merge-steward\n\s+cancel-in-progress: false/);
});

test('planted fault: the preview walk fails closed without the Access token', () => {
    const land = jobsOf(steward()).preview;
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
    const yml = postDeploy();
    assert.equal((yml.match(/git revert /g) || []).length, 1, 'exactly one revert command');
    assert.match(yml, /compare\.cjs confirm/);
    assert.match(yml, /escalate/);
    assert.match(jobsOf(yml).revert, /node tools\/merge\/revert-version\.cjs "\$SHA"/, 'the revert goes past the bad merge\'s version');
    assert.doesNotMatch(yml, /asset-version\.cjs --bump/);
    assert.match(yml, /git rebase --abort/);
    assert.match(yml, /git ls-remote origin refs\/heads\/main/);
    assert.match(yml, /could not be pushed/);
});

test('planted fault: a failed post-deploy pauses site merges', () => {
    const yml = postDeploy();
    const esc = jobsOf(yml).escalate;
    assert.match(esc, /if: failure\(\)/);
    assert.match(esc, /labels\[\]=auto-revert/);
    assert.match(esc, /@\$GITHUB_REPOSITORY_OWNER/);
    assert.match(jobsOf(yml)['deploy-missing'], /not live in 20 minutes[\s\S]*labels\[\]=auto-revert/);
    assert.match(jobsOf(yml).revert, /could not be pushed[\s\S]*labels\[\]=auto-revert/);
});
