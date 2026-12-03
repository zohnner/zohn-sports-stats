// Scroll edge + view transitions (2026-12-02). DESIGN.md keeps surfaces flat
// (D-212), so depth comes from an edge that appears only when content passes
// under the header, and a 150ms crossfade between views.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const nav = read('js/navigation.js'), main = read('css/main.css'), anim = read('css/animations.css');

function loadNav(doc, reduce) {
    const start = nav.indexOf('let _navInTransition');
    const end = nav.indexOf('\nfunction navigateTo(');
    const calls = [];
    const ctx = { document: doc, window: { matchMedia: () => ({ matches: reduce }) }, matchMedia: () => ({ matches: reduce }),
        navigateTo: (v, p) => calls.push([v, p, ctx.__flag()]) };
    vm.createContext(ctx);
    vm.runInContext(nav.slice(start, end) + '\nglobalThis.__go = navigateWithTransition; globalThis.__flag = () => _navInTransition;', ctx);
    return { go: ctx.__go, calls };
}

test('navigates through a view transition when the browser has one', () => {
    let started = 0;
    const doc = { visibilityState: 'visible', startViewTransition(cb) { started++; cb(); } };
    const { go, calls } = loadNav(doc, false);
    go('nba-standings');
    assert.equal(started, 1);
    assert.deepEqual(calls, [['nba-standings', true, true]], 'navigateTo runs inside the transition, flagged');
});

test('falls back to a plain navigation without support, with reduced motion, or when hidden', () => {
    for (const [doc, reduce] of [
        [{ visibilityState: 'visible' }, false],
        [{ visibilityState: 'visible', startViewTransition() { throw new Error('should not run'); } }, true],
        [{ visibilityState: 'hidden', startViewTransition() { throw new Error('should not run'); } }, false],
    ]) {
        const { go, calls } = loadNav(doc, reduce);
        go('nba-scores', false);
        assert.deepEqual(calls, [['nba-scores', false, false]]);
    }
});

test('the entrance fade is skipped while a transition crossfades the page', () => {
    assert.match(nav, /if \(_grid && !_navInTransition\)/);
});

test('crossfade is 150ms and header/bottom nav swap instantly', () => {
    assert.match(anim, /::view-transition-new\(root\)\s*\{\s*animation-duration:\s*150ms/);
    assert.match(anim, /header \{ view-transition-name: site-header; \}/);
    assert.match(anim, /::view-transition-new\(bottom-nav\) \{ animation: none; \}/);
});

test('header edge fades in over the first 48px of scroll, with no gradient', () => {
    const at = main.indexOf('@supports (animation-timeline: scroll())');
    assert.ok(at > 0);
    const block = main.slice(at, main.indexOf('.header-inner {', at));
    assert.match(block, /animation-timeline: scroll\(root block\)/);
    assert.match(block, /animation-range: 0 48px/);
    assert.match(block, /from \{ border-bottom-color: transparent; box-shadow: none; \}/);
    assert.doesNotMatch(block, /gradient/);
});
