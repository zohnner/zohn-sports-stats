const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPolicy, fileTier, classify } = require('../tools/merge/tiers.cjs');

const policy = loadPolicy();
const f = (filename, extra = {}) => ({ filename, status: 'modified', additions: 1, deletions: 1, patch: '@@\n-a\n+b', ...extra });
const B = { branch: 'parity/1-x' };

test('paths map to tiers, riskiest wins, unknown paths are protected', () => {
    assert.equal(fileTier('tests/x.test.js', policy), 'anytime');
    assert.equal(fileTier('tools/contracts/nba.cjs', policy), 'anytime');
    assert.equal(fileTier('README.md', policy), 'anytime');
    assert.equal(fileTier('js/nba.js', policy), 'site');
    assert.equal(fileTier('tools/merge/policy.json', policy), 'protected');
    assert.equal(fileTier('tools/merge/README.md', policy), 'protected');
    assert.equal(fileTier('weird-new-file.bin', policy), 'protected');
    assert.equal(classify([f('tests/a.test.js'), f('js/nba.js')], policy, B).tier, 'site');
});

test('planted fault: a PR touching _headers is protected', () => {
    assert.equal(classify([f('_headers'), f('tests/a.test.js')], policy, B).tier, 'protected');
});

test('planted fault: a CSP edit inside index.html is protected', () => {
    const patch = '@@\n-<meta http-equiv="Content-Security-Policy" content="a">\n+<meta http-equiv="Content-Security-Policy" content="b">';
    assert.equal(classify([f('index.html', { patch })], policy, B).tier, 'protected');
});

test('planted fault: removing a planted-fault test escalates; deleting a test file escalates', () => {
    const patch = "@@\n-test('planted fault: x is caught', () => {\n+test('x is fine', () => {";
    assert.equal(classify([f('tests/a.test.js', { patch })], policy, B).tier, 'protected');
    assert.equal(classify([f('tests/a.test.js', { status: 'removed' })], policy, B).tier, 'protected');
});

test('editing a planted-fault test body without dropping its title stays anytime', () => {
    const patch = "@@\n test('planted fault: x is caught', () => {\n-    a();\n+    b();";
    assert.equal(classify([f('tests/a.test.js', { patch })], policy, B).tier, 'anytime');
});

test('planted fault: a responder PR editing contract invariants escalates', () => {
    const patch = "@@\n-        invariants: [L.minCount('events', 40)],\n+        invariants: [L.minCount('events', 1)],";
    assert.equal(classify([f('tools/contracts/ncaaf.cjs', { patch })], policy, { branch: 'responder/12-x' }).tier, 'protected');
    assert.equal(classify([f('tools/contracts/ncaaf.cjs', { patch })], policy, B).tier, 'anytime');
});

test('a site PR over the line limit escalates', () => {
    assert.equal(classify([f('js/nba.js', { additions: 390, deletions: 20 })], policy, B).tier, 'protected');
});

test('CLAUDE.md table-row edits are anytime; prose edits are protected; a missing patch fails closed', () => {
    const rows = '@@\n-| `js/a.js` | old |\n+| `js/a.js` | new |';
    assert.equal(classify([f('CLAUDE.md', { patch: rows })], policy, B).tier, 'anytime');
    assert.equal(classify([f('CLAUDE.md', { patch: '@@\n-- Never push\n+- Push freely' })], policy, B).tier, 'protected');
    assert.equal(classify([f('CLAUDE.md', { patch: undefined })], policy, B).tier, 'protected');
});
