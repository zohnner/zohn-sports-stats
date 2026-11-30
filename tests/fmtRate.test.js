// ============================================================
// One rate-stat format (D-218): _fmtRate in js/config.js.
// Run: node --test tests/fmtRate.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'config.js'), 'utf8');
const fn = src.match(/^function _fmtRate\([\s\S]*?^}/m)[0];
const ctx = {}; vm.createContext(ctx); vm.runInContext(fn, ctx);
const f = (...a) => ctx._fmtRate(...a);

test('drops the leading zero, keeps three places', () => {
    assert.equal(f(0.3384), '.338');
    assert.equal(f(0.625), '.625');
    assert.equal(f('0.519'), '.519');
    assert.equal(f(0), '.000');
});
test('one and above print whole; signs are kept', () => {
    assert.equal(f(1), '1.000');
    assert.equal(f(1.0423), '1.042');
    assert.equal(f(-0.012), '-.012');
    assert.equal(f(0.045, 3, { sign: true }), '+.045');
    assert.equal(f(-0.0001), '.000', 'a value that rounds to zero carries no sign');
});
test('other precisions and missing values', () => {
    assert.equal(f(0.9154, 3), '.915');
    assert.equal(f(0.75, 2), '.75');
    assert.equal(f(null), '—');
    assert.equal(f(NaN), '—');
    assert.equal(f('abc'), '—');
});
