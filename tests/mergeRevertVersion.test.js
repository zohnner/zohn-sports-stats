const test = require('node:test');
const assert = require('node:assert/strict');
const { revertVersion } = require('../tools/merge/revert-version.cjs');

const sw = n => `const CACHE_NAME = 'sportstrata-v${n}';\n`;

test('planted fault: a revert never reuses the bad merge\'s version', () => {
    assert.equal(revertVersion(sw(403), sw(402)), 404);
});

test('when main is already past the merged version, the revert goes one past main', () => {
    assert.equal(revertVersion(sw(403), sw(410)), 411);
});

test('a sw.js without a version is an error, not a guess', () => {
    assert.throws(() => revertVersion('nothing', sw(402)));
});
