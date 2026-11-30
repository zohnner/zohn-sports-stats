// ============================================================
// Heat-monitor trigger Worker (D-222): starts the Heat Monitor workflow through
// GitHub's workflow_dispatch API, because GitHub's own schedule runs ~8h late on
// this repo. Runs the real worker/heat-trigger.js against a fake fetch.
// Run: node --test tests/heatTrigger.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'worker', 'heat-trigger.js'), 'utf8');
const TOKEN = 'github_pat_FAKE_TOKEN_FOR_TESTS';

function load(fetchImpl) {
    const logs = [];
    const ctx = {
        URL, Response, TextEncoder, JSON, Date, String,
        fetch: fetchImpl,
        console: { log: m => logs.push(['log', m]), error: m => logs.push(['error', m]) },
    };
    vm.createContext(ctx);
    vm.runInContext(SRC.replace(/^export default /m, 'globalThis.__worker = ').replace(/^export /gm, '') +
        '\n;globalThis.__dispatch = dispatch;', ctx);
    return { worker: ctx.__worker, dispatch: ctx.__dispatch, logs };
}

// A fake GitHub that records each call and answers with `status`.
function github(status = 204, body = '') {
    const calls = [];
    const fn = async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return new Response(status === 204 ? null : body, { status });
    };
    return { fn, calls };
}

test('dispatches the Heat Monitor workflow on main with GitHub\'s required headers', async () => {
    const gh = github(204);
    const { dispatch } = load(gh.fn);
    const r = await dispatch({ GITHUB_DISPATCH_TOKEN: TOKEN });
    assert.equal(r.ok, true);
    assert.equal(r.status, 204);
    assert.equal(gh.calls.length, 1);
    const c = gh.calls[0];
    assert.equal(c.url, 'https://api.github.com/repos/zohnner/zohn-sports-stats/actions/workflows/heat-monitor.yml/dispatches');
    assert.equal(c.init.method, 'POST');
    assert.equal(c.init.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(c.init.headers['X-GitHub-Api-Version'], '2022-11-28');
    assert.ok(c.init.headers['User-Agent'], 'GitHub rejects calls with no User-Agent');
    assert.deepEqual(JSON.parse(JSON.stringify(c.body)), { ref: 'main' });
});

test('dry run sends the workflow\'s dry_run input', async () => {
    const gh = github(204);
    const { dispatch } = load(gh.fn);
    await dispatch({ GITHUB_DISPATCH_TOKEN: TOKEN }, { dryRun: true });
    assert.deepEqual(JSON.parse(JSON.stringify(gh.calls[0].body)), { ref: 'main', inputs: { dry_run: 'true' } });
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'heat-monitor.yml'), 'utf8');
    assert.match(wf, /workflow_dispatch:\s*\n\s*inputs:\s*\n\s*dry_run:/, 'the input the Worker sends must exist in the workflow');
});

test('no token: no call, a clear reason', async () => {
    const gh = github(204);
    const { dispatch } = load(gh.fn);
    const r = await dispatch({});
    assert.equal(gh.calls.length, 0);
    assert.equal(r.ok, false);
    assert.match(r.error, /GITHUB_DISPATCH_TOKEN not configured/);
});

test('GitHub errors are named for the owner and never echo the token', async () => {
    for (const [status, re] of [[401, /token rejected/], [403, /lacks Actions read\/write/], [404, /lacks Actions read\/write/], [422, /workflow_dispatch/], [500, /^500:/]]) {
        const { dispatch } = load(github(status, '{"message":"nope"}').fn);
        const r = await dispatch({ GITHUB_DISPATCH_TOKEN: TOKEN });
        assert.equal(r.ok, false, String(status));
        assert.match(r.error, re, String(status));
        assert.doesNotMatch(JSON.stringify(r), /FAKE_TOKEN/, String(status));
    }
    const { dispatch } = load(async () => { throw new Error('network down'); });
    const r = await dispatch({ GITHUB_DISPATCH_TOKEN: TOKEN });
    assert.equal(r.ok, false);
    assert.match(r.error, /fetch failed: network down/);
});

test('the cron handler dispatches once and logs the outcome', async () => {
    const gh = github(204);
    const { worker, logs } = load(gh.fn);
    let pending;
    await worker.scheduled({}, { GITHUB_DISPATCH_TOKEN: TOKEN }, { waitUntil: p => { pending = p; } });
    await pending;
    assert.equal(gh.calls.length, 1);
    assert.deepEqual(logs[0], ['log', 'heat-trigger dispatched status=204']);

    const bad = load(github(401, 'Bad credentials').fn);
    let p2;
    await bad.worker.scheduled({}, { GITHUB_DISPATCH_TOKEN: TOKEN }, { waitUntil: p => { p2 = p; } });
    await p2;
    assert.equal(bad.logs[0][0], 'error');
    assert.match(bad.logs[0][1], /FAILED status=401 401: token rejected/);
});

test('/__run is POST-only and secret-gated; ?dry=1 dispatches a dry run', async () => {
    const gh = github(204);
    const { worker } = load(gh.fn);
    const env = { GITHUB_DISPATCH_TOKEN: TOKEN, HEAT_RUN_SECRET: 's3cret' };
    const req = (p, init) => new Request(`https://heat.example.workers.dev${p}`, init);
    assert.equal((await worker.fetch(req('/'), env)).status, 404);
    assert.equal((await worker.fetch(req('/__run'), env)).status, 405);
    assert.equal((await worker.fetch(req('/__run', { method: 'POST' }), { GITHUB_DISPATCH_TOKEN: TOKEN })).status, 503);
    assert.equal((await worker.fetch(req('/__run', { method: 'POST', headers: { 'X-Heat-Secret': 'wrong' } }), env)).status, 401);
    assert.equal(gh.calls.length, 0, 'nothing dispatched until the secret matches');
    const ok = await worker.fetch(req('/__run?dry=1', { method: 'POST', headers: { 'X-Heat-Secret': 's3cret' } }), env);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).dryRun, true);
    assert.deepEqual(JSON.parse(JSON.stringify(gh.calls[0].body)), { ref: 'main', inputs: { dry_run: 'true' } });
});

test('wrangler config: every 10 minutes, the two secrets documented, no bindings needed', () => {
    const toml = fs.readFileSync(path.join(ROOT, 'worker', 'wrangler-heat-trigger.toml'), 'utf8');
    assert.match(toml, /^main\s*=\s*"heat-trigger\.js"/m);
    assert.match(toml, /crons = \["\*\/10 \* \* \* \*"\]/);
    assert.match(toml, /wrangler secret put GITHUB_DISPATCH_TOKEN/);
    assert.match(toml, /wrangler secret put HEAT_RUN_SECRET/);
    assert.match(toml, /Actions: Read and write/);
    assert.doesNotMatch(toml, /github_pat_|ghp_/, 'no token committed');
});
