const test = require('node:test');
const assert = require('node:assert/strict');
const { judgeBoot, LANDINGS, accessHeaders, headersFor } = require('../tools/merge/boot-check.cjs');
const { touchedContracts } = require('../tools/merge/checks.cjs');

test('every landing that renders without errors passes', () => {
    assert.equal(LANDINGS.length, 7);
    assert.deepEqual(judgeBoot(LANDINGS.map(path => ({ path, errors: [], textLength: 900 }))), { ok: true, problems: [] });
});

test('planted fault: a page error or an empty content area fails the boot check', () => {
    const r = judgeBoot([{ path: '/', errors: ['TypeError: x is undefined'], textLength: 900 }, { path: '/nba', errors: [], textLength: 12 }]);
    assert.equal(r.ok, false);
    assert.deepEqual(r.problems, ['/: page error: TypeError: x is undefined', '/nba: content area nearly empty (12 chars)']);
});

test('touched contracts come from mirrors and from changed contract files', () => {
    const sports = [
        { sport: 'nba', file: 'tools/contracts/nba.cjs', contracts: [{ id: 'nba-a', mirrors: 'js/nba.js fetchNBA' }, { id: 'nba-b', mirrors: 'js/bballLiveGame.js' }] },
        { sport: 'mlb', file: 'tools/contracts/mlb.cjs', contracts: [{ id: 'mlb-a', mirrors: 'js/mlb.js' }] },
    ];
    assert.deepEqual(touchedContracts(['js/nba.js'], sports), ['nba-a']);
    assert.deepEqual(touchedContracts(['tools/contracts/mlb.cjs'], sports), ['mlb-a']);
    assert.deepEqual(touchedContracts(['css/main.css'], sports), []);
});

test('the real contract files load with their file paths', () => {
    const ids = touchedContracts(['tools/contracts/ncaab.cjs']);
    assert.ok(ids.includes('ncaab-summary'), ids.join());
});

test('accessHeaders sends the Cloudflare Access token only when both halves are set', () => {
    assert.deepEqual(accessHeaders({ CF_ACCESS_CLIENT_ID: 'id', CF_ACCESS_CLIENT_SECRET: 'sec' }),
        { 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'sec' });
    assert.deepEqual(accessHeaders({ CF_ACCESS_CLIENT_ID: 'id' }), {});
    assert.deepEqual(accessHeaders({ CF_ACCESS_CLIENT_ID: 'id', CF_ACCESS_CLIENT_SECRET: '' }), {});
    assert.deepEqual(accessHeaders({}), {});
});

test('planted fault: the Access token goes only to the base origin', () => {
    const env = { CF_ACCESS_CLIENT_ID: 'id', CF_ACCESS_CLIENT_SECRET: 'secret' };
    const base = 'https://pr-1.sportstrata.pages.dev';
    assert.deepEqual(headersFor(base + '/nba', base, env), { 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'secret' });
    assert.deepEqual(headersFor('https://evil.example/x.png', base, env), {});
    assert.deepEqual(headersFor(base + '/nba', base, {}), {});
});

test('a check exit reads as pass, fail, or not run', () => {
    const { outcome } = require('../tools/merge/checks.cjs');
    assert.equal(outcome(0), true);
    assert.equal(outcome(1), false);
    assert.equal(outcome(2), false);
    assert.equal(outcome(null), null);
});
