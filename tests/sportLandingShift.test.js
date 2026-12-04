// Sport landing pages jumped as their sections loaded on a phone (WNBA CLS up
// to 0.63, MLB 0.30): the rail stacked under an empty primary column was
// pushed down by every section, a 280px spotlight placeholder became a ~400px
// hero (or vanished out of season), and the video rail filled above stories.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'css', 'main.css'), 'utf8');

function fn(name) {
    const start = APP.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} not found`);
    return APP.slice(start, APP.indexOf('\n}\n', start) + 2);
}

function loadersBlock() {
    const a = APP.indexOf('const _EDITORIAL_LOADERS = {');
    return APP.slice(a, APP.indexOf('\n};\n', a) + 4);
}

test('every sport landing loader hands back its promises', () => {
    const calls = [];
    const ctx = { fetchNCAAFRankings: 0, fetchNCAABRankings: 0 };
    vm.createContext(ctx);
    const names = [...new Set(loadersBlock().match(/typeof (\w+) === 'function'/g).map(m => m.split(' ')[1]))];
    for (const n of names) ctx[n] = (...a) => { calls.push(n); return Promise.resolve(n); };
    vm.runInContext(loadersBlock().replace('const _EDITORIAL_LOADERS', 'globalThis.L'), ctx);
    for (const sport of ['nfl', 'ncaaf', 'mlb', 'ncaab', 'wnba', 'nba']) {
        const out = ctx.L[sport]();
        assert.ok(Array.isArray(out), `${sport} returns an array`);
        assert.ok(out.length >= 3 && out.every(p => p && typeof p.then === 'function'), `${sport} returns promises`);
    }
});

test('the primary column holds a screen until its loaders settle, then lets go', async () => {
    const classes = new Set(['sl-primary', 'sl-primary--loading']);
    const primary = { classList: { remove: c => classes.delete(c) } };
    const ctx = { setTimeout, clearTimeout, Promise };
    vm.createContext(ctx);
    vm.runInContext(fn('_slReleaseWhenSettled') + ';globalThis.R = _slReleaseWhenSettled;', ctx);
    let done;
    ctx.R(primary, [new Promise(r => { done = r; }), null, Promise.reject(new Error('x'))]);
    await new Promise(r => setTimeout(r, 10));
    assert.ok(classes.has('sl-primary--loading'), 'held while a loader is pending');
    done();
    await new Promise(r => setTimeout(r, 10));
    assert.ok(!classes.has('sl-primary--loading'), 'released after all settle, a rejection included');
    assert.match(fn('_slReleaseWhenSettled'), /setTimeout\(release, 8000\)/);
    assert.match(CSS, /@media \(max-width: 960px\) \{ \.sl-primary--loading \{ min-height: 100svh; \} \}/);
    assert.match(fn('_renderEditorialLanding'), /class="sl-primary sl-primary--loading"/);
});

test('placeholders are sized to what they hold, not a flat 280px', () => {
    const r = fn('_renderEditorialLanding');
    assert.doesNotMatch(r, /skel\(280/);
    assert.match(r, /skeleton-line sl-skel-spotlight/);
    assert.match(r, /id="slStories"><div class="skeleton-line sl-skel-stories">/);
    assert.match(CSS, /\.sl-skel-spotlight \{ height: 270px;/);
    assert.match(CSS, /@media \(max-width: 560px\) \{\s*\.sl-skel-spotlight \{ height: 405px; \}/);
});

test('out of season there is no spotlight placeholder to collapse', () => {
    const ctx = { MLBSeason: { phase: () => 'offseason' }, _wnbaIsOffseason: () => true, _nbaIsOffseason: () => false, _nflIsOffseason: () => { throw new Error('boom'); } };
    vm.createContext(ctx);
    vm.runInContext(fn('_slOffseason') + ';globalThis.O = _slOffseason;', ctx);
    assert.equal(ctx.O('mlb'), true);
    assert.equal(ctx.O('wnba'), true);
    assert.equal(ctx.O('nba'), false);
    assert.equal(ctx.O('nfl'), false, 'a throwing helper falls back to drawing the placeholder');
    assert.equal(ctx.O('ncaab'), false, 'a missing helper falls back to drawing the placeholder');
    assert.match(fn('_renderEditorialLanding'), /_slOffseason\(sport\) \? ''/);
});
