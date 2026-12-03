// Back/Forward returns the reader to their place (2026-12-02). Before this,
// navigateTo scrolled to the top and the list re-rendered, so Back from a game
// or another tab always landed at the top of the scores list.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const nav = fs.readFileSync(path.join(__dirname, '..', 'js', 'navigation.js'), 'utf8');

function sandbox() {
    const start = nav.indexOf('const _scrollMemo');
    const end = nav.indexOf('// Crossfades the old view');
    const frames = [];
    const listeners = {};
    const win = {
        scrollY: 0, innerHeight: 800, scrolls: [],
        addEventListener: (t, f) => { (listeners[t] = listeners[t] || new Set()).add(f); },
        removeEventListener: (t, f) => listeners[t] && listeners[t].delete(f),
        scrollTo(o) { win.scrolls.push(o.top); win.scrollY = o.top; },
    };
    let now = 0;
    const ctx = {
        window: win, location: { pathname: '/', hash: '#nba-scores' },
        document: { documentElement: { scrollHeight: 900 } },
        performance: { now: () => now },
        requestAnimationFrame: f => { frames.push(f); return frames.length; },
    };
    vm.createContext(ctx);
    vm.runInContext(nav.slice(start, end) + '\nObject.assign(globalThis, { _noteScroll, _queueScrollRestore, _takeScrollRestore, _restoreScroll });', ctx);
    const flush = () => { while (frames.length) frames.shift()(); };
    const fire = t => [...(listeners[t] || [])].forEach(f => f());
    return { ctx, win, flush, fire, tick: ms => { now += ms; }, frames };
}

test('Back returns to the saved position once the view is tall enough', () => {
    const { ctx, win, flush, frames } = sandbox();
    win.scrollY = 1200; ctx._noteScroll(); flush();
    ctx.location.hash = '#nba-game-1';
    win.scrollY = 0; ctx._noteScroll(); flush();
    ctx.location.hash = '#nba-scores';           // popstate: address already changed
    ctx._queueScrollRestore();
    const y = ctx._takeScrollRestore();
    assert.equal(y, 1200);
    ctx._restoreScroll(y);
    frames.shift()();                         // still the short skeleton
    assert.deepEqual(win.scrolls, []);
    ctx.document.documentElement.scrollHeight = 2400;
    flush();
    assert.deepEqual(win.scrolls, [1200]);
});

test('the reader scrolling first cancels the jump', () => {
    const { ctx, win, flush, fire } = sandbox();
    ctx._restoreScroll(1200);
    fire('wheel');
    ctx.document.documentElement.scrollHeight = 2400;
    flush();
    assert.deepEqual(win.scrolls, []);
});

test('after 3s it goes as far as the page allows', () => {
    const { ctx, win, tick, frames } = sandbox();
    ctx.document.documentElement.scrollHeight = 1500;
    ctx._restoreScroll(1200);
    frames.shift()();
    tick(3001);
    frames.shift()();
    assert.deepEqual(win.scrolls, [700]);
});

test('a restore queued for one address is not applied to another', () => {
    const { ctx, win, flush } = sandbox();
    win.scrollY = 900; ctx._noteScroll(); flush();
    ctx._queueScrollRestore();
    ctx.location.hash = '#nba-leaders';
    assert.equal(ctx._takeScrollRestore(), 0);
});

test('navigateTo restores only on history navigations, and popstate queues first', () => {
    assert.match(nav, /const _restoreY = push \? 0 : _takeScrollRestore\(\);/);
    assert.match(nav, /renderCurrentView\(view\);\n\s*_restoreScroll\(_restoreY\);/);
    assert.match(nav, /const s = e\.state;\n\s*_queueScrollRestore\(\);/);
});
