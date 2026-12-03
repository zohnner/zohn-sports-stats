// A finished MLB game opened with its first tab still named "Live": the tab
// shell is drawn once, before the feed arrives, and nothing renamed it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'liveGame.js'), 'utf8');

function fn(name) {
    const start = SRC.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} not found`);
    return SRC.slice(start, SRC.indexOf('\n}\n', start) + 2);
}

test('the first tab reads Summary once the game is final, Live otherwise', () => {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(`${fn('_lgLiveTabLabel')}\n;globalThis.__f = _lgLiveTabLabel;`, ctx);
    assert.equal(ctx.__f({ abstractGameState: 'Final' }), 'Summary');
    assert.equal(ctx.__f({ abstractGameState: 'Live' }), 'Live');
    assert.equal(ctx.__f({ abstractGameState: 'Preview' }), 'Live');
    assert.equal(ctx.__f(undefined), 'Live');
});

test('every panel render renames the tab, not only the first draw', () => {
    assert.match(fn('_renderPanel'), /liveTab\.textContent = _lgLiveTabLabel\(status\)/);
});
