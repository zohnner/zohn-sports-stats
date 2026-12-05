const test = require('node:test');
const assert = require('node:assert/strict');
const { setVersion, bump } = require('../tools/asset-version.cjs');
const { resolveVersionConflicts, maxDecision, duplicateDecisions, stampDecisions, addedLines } = require('../tools/merge/stamp.cjs');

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

test('addedLines reads the new-file line numbers each file added from a -U0 diff', () => {
    const diff = [
        'diff --git a/CLAUDE.md b/CLAUDE.md',
        'index 111..222 100644',
        '--- a/CLAUDE.md',
        '+++ b/CLAUDE.md',
        '@@ -3 +3,2 @@ intro',
        '-old line',
        '+new one',
        '+new two',
        '@@ -10,0 +12 @@',
        '+agents write D-NEXT',
        'diff --git a/tools/x.cjs b/tools/x.cjs',
        '--- a/tools/x.cjs',
        '+++ b/tools/x.cjs',
        '@@ -0,0 +1,2 @@',
        '+a',
        '+b',
        '',
    ].join('\n');
    const got = addedLines(diff);
    assert.deepEqual(got['CLAUDE.md'], new Set([3, 4, 12]));
    assert.deepEqual(got['tools/x.cjs'], new Set([1, 2]));
});

test('with added lines, a token is stamped only on a line the PR added', () => {
    const md = '## D-244 — x\n';
    const pr = '## D-244 — x\n\n## D-NEXT — n\n';
    const run = 'intro\nagents write D-NEXT\nD-NEXT here\n';
    const r = stampDecisions(
        { 'DECISIONS.md': pr, 'docs/run.md': run },
        md,
        { 'DECISIONS.md': new Set([3]), 'docs/run.md': new Set([3]) },
    );
    assert.deepEqual(r.assigned, { 'D-NEXT': 'D-245' });
    assert.equal(r.texts['docs/run.md'], 'intro\nagents write D-NEXT\nD-245 here\n');
    assert.equal(r.texts['DECISIONS.md'], '## D-244 — x\n\n## D-245 — n\n');
});

test('a token that appears only on unchanged lines, or in an unlisted file, gets no number', () => {
    const md = '## D-244 — x\n';
    const original = 'agents write D-NEXT\nplain\n';
    const r = stampDecisions({ 'docs/run.md': original, 'other.md': 'D-NEXT\n' }, md, { 'docs/run.md': new Set([2]) });
    assert.deepEqual(r.assigned, {});
    assert.equal(r.texts['docs/run.md'], original);
    assert.equal(r.texts['other.md'], 'D-NEXT\n');
});
