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

test('planted fault: a responder PR removing or editing contract lines escalates', () => {
    const patch = "@@\n-        invariants: [L.minCount('events', 40)],\n+        invariants: [L.minCount('events', 1)],";
    assert.equal(classify([f('tools/contracts/ncaaf.cjs', { patch })], policy, { branch: 'responder/12-x' }).tier, 'protected');
    assert.equal(classify([f('tools/contracts/ncaaf.cjs', { patch })], policy, B).tier, 'anytime');
});

test('a site PR over the line limit escalates', () => {
    assert.equal(classify([f('js/nba.js', { additions: 390, deletions: 20 })], policy, B).tier, 'protected');
});

test('CLAUDE.md table-row additions are anytime; any removed line, prose, or a missing patch is protected', () => {
    assert.equal(classify([f('CLAUDE.md', { patch: '@@\n+| `js/new.js` | new row |' })], policy, B).tier, 'anytime');
    const edit = '@@\n-| `js/a.js` | old |\n+| `js/a.js` | new |';
    assert.equal(classify([f('CLAUDE.md', { patch: edit })], policy, B).tier, 'protected');
    assert.equal(classify([f('CLAUDE.md', { patch: '@@\n-- Never push\n+- Push freely' })], policy, B).tier, 'protected');
    assert.equal(classify([f('CLAUDE.md', { patch: undefined })], policy, B).tier, 'protected');
});

test('planted fault: renaming tools/merge/tiers.cjs to docs escalates', () => {
    const r = f('docs/tiers.md', { status: 'renamed', previous_filename: 'tools/merge/tiers.cjs' });
    assert.equal(classify([r], policy, B).tier, 'protected');
});

test('renaming protected paths out to docs is protected', () => {
    for (const from of ['.github/workflows/x.yml', '_headers', 'CLAUDE.md']) {
        const r = f('docs/x.md', { status: 'renamed', previous_filename: from, patch: '@@\n-| a |\n+| b |' });
        assert.equal(classify([r], policy, B).tier, 'protected', from);
    }
});

test('a rename from tests/ to docs/ is a test deletion', () => {
    const r = f('docs/a.js', { status: 'renamed', previous_filename: 'tests/a.test.js', patch: '@@\n-a();\n+b();' });
    const out = classify([r], policy, B);
    assert.equal(out.tier, 'protected');
    assert.ok(out.reasons.includes('test file moved out of tests/'));
});

test('a rename within tests/ with no title loss stays anytime', () => {
    const r = f('tests/b.test.js', { status: 'renamed', previous_filename: 'tests/a.test.js',
        patch: "@@\n test('planted fault: x is caught', () => {\n-    a();\n+    b();" });
    assert.equal(classify([r], policy, B).tier, 'anytime');
});

test('a markdown rule line added to CLAUDE.md is protected, not table-only', () => {
    assert.equal(classify([f('CLAUDE.md', { patch: '@@\n+---' })], policy, B).tier, 'protected');
});

test('responder deleting a single path-list entry is protected', () => {
    const patch = "@@\n-        paths: ['/nba/team/sa', '/nba/team/ny'],\n+        paths: ['/nba/team/sa'],";
    assert.equal(classify([f('tools/contracts/nba.cjs', { patch })], policy, { branch: 'responder/13-x' }).tier, 'protected');
});

test('a responder PR touching tools/contract-lib.cjs is protected', () => {
    const patch = '@@\n+const x = 1;';
    const out = classify([f('tools/contract-lib.cjs', { patch })], policy, { branch: 'responder/13-x' });
    assert.equal(out.tier, 'protected');
    assert.ok(out.reasons.includes('responder changed the contract helpers'));
});

test('a responder pure-addition contract stays anytime', () => {
    const patch = '@@\n+module.exports = { id: "nba-new", sources: [/^\/api\/nba/] };\n+';
    assert.equal(classify([f('tools/contracts/nba-new.cjs', { status: 'added', additions: 2, deletions: 0, patch })],
        policy, { branch: 'responder/13-x' }).tier, 'anytime');
});

test('planted fault: the tools a write-token job could run are protected', () => {
    for (const p of ['tools/contract-check.cjs', 'tools/contract-lib.cjs', 'tools/audit/route-crawl.cjs', 'tools/audit/integrity-audit.cjs',
        'tools/asset-version.cjs', 'tools/audit/no-track.cjs', 'tools/stories/PLAYBOOK.md', 'tools/stories/DESK.md',
        'tools/parity/RUNBOOK.md', '.claude/settings.json']) {
        assert.equal(fileTier(p, policy), 'protected', p);
    }
    assert.equal(fileTier('tools/contracts/nba.cjs', policy), 'anytime');
});
