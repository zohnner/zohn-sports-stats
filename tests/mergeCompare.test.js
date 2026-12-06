const test = require('node:test');
const assert = require('node:assert/strict');
const { regressions, revertVerdict, confirmVerdict } = require('../tools/merge/compare.cjs');

test('only a check that passed before and fails after is a regression', () => {
    assert.deepEqual(regressions({ boot: true, crawl: true }, { boot: false, crawl: true }), ['boot']);
    assert.deepEqual(regressions({ boot: null }, { boot: false }), []);
    assert.deepEqual(regressions({}, { 'contract:nba-standings': false }), []);
});

test('planted fault: a check already red in the baseline does not cause a revert', () => {
    assert.deepEqual(revertVerdict({ boot: true, crawl: false }, { boot: true, crawl: false }), { revert: false, regressions: [] });
    assert.equal(revertVerdict({ boot: true }, { boot: false }).revert, true);
});

test('planted fault: a failure after the revert escalates instead of reverting again', () => {
    assert.equal(confirmVerdict({ boot: true }, { boot: false }), 'escalate');
    assert.equal(confirmVerdict({ boot: true }, { boot: true }), 'confirmed');
});
