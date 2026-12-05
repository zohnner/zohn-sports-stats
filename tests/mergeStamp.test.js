const test = require('node:test');
const assert = require('node:assert/strict');
const { setVersion, bump } = require('../tools/asset-version.cjs');
const { resolveVersionConflicts, maxDecision, duplicateDecisions, stampDecisions } = require('../tools/merge/stamp.cjs');

const SW = "const CACHE_NAME = 'sportstrata-v402';\n";
const HTML = '<link href="css/main.css?v=402"><script src="js/app.js?v=402"></script>';

test('setVersion writes the given number everywhere; bump still adds one', () => {
    const r = setVersion(HTML, SW, 410);
    assert.equal(r.version, '410');
    assert.match(r.sw, /sportstrata-v410'/);
    assert.equal((r.html.match(/\?v=410/g) || []).length, 2);
    assert.equal(bump(HTML, SW).version, '403');
});

test('a conflict that differs only in version numbers resolves to our side', () => {
    const text = "a\n<<<<<<< HEAD\nconst CACHE_NAME = 'sportstrata-v402';\n=======\nconst CACHE_NAME = 'sportstrata-v405';\n>>>>>>> origin/main\nb\n";
    const r = resolveVersionConflicts(text);
    assert.equal(r.unresolved, 0);
    assert.equal(r.text, "a\nconst CACHE_NAME = 'sportstrata-v402';\nb\n");
});

test('a conflict with a real content difference stays unresolved', () => {
    const text = '<<<<<<< HEAD\n<script src="js/a.js?v=402"></script>\n=======\n<script src="js/b.js?v=405"></script>\n>>>>>>> origin/main\n';
    assert.equal(resolveVersionConflicts(text).unresolved, 1);
});

test('D-NEXT tokens get the next free numbers, in order', () => {
    const md = '## D-243 — x\n\n## D-244 — y\n';
    assert.equal(maxDecision(md), 244);
    const r = stampDecisions({ 'DECISIONS.md': md + '\n## D-NEXT-a — a\n\n## D-NEXT — n\n', 'CLAUDE.md': 'see D-NEXT-a' }, md);
    assert.deepEqual(r.assigned, { 'D-NEXT': 'D-245', 'D-NEXT-a': 'D-246' });
    assert.match(r.texts['DECISIONS.md'], /## D-246 — a\n\n## D-245 — n/);
    assert.equal(r.texts['CLAUDE.md'], 'see D-246');
});

test('planted fault: a hardcoded decision number that main already used is caught', () => {
    const main = '## D-244 — on main\n';
    const pr = main + '\n## D-244 — agent guessed the number\n';
    assert.deepEqual(duplicateDecisions(stampDecisions({ 'DECISIONS.md': pr }, main).texts['DECISIONS.md']), [244]);
});
