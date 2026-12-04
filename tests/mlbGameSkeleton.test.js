// A finished MLB game page jumped 0.46 CLS as it loaded: the skeleton drew a
// "Live" header with an inning row and a short linescore placeholder for every
// game, then the real (shorter) final header and (taller) linescore replaced them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'liveGame.js'), 'utf8');
const GAMEKIT = fs.readFileSync(path.join(ROOT, 'js', 'gameKit.js'), 'utf8');

function fn(name) {
    const start = SRC.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} not found`);
    return SRC.slice(start, SRC.indexOf('\n}\n', start) + 2);
}

function load() {
    const ctx = { _escHtml: s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`) };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(GAMEKIT, ctx);
    vm.runInContext(['_lgOrdinal', '_buildLinescore', '_lgSkeletonHeaderHtml', '_lgSkeletonLinescoreHtml', '_lgStubFromSnapshot']
        .map(fn).join('\n') + '\n;globalThis.__h = _lgSkeletonHeaderHtml; globalThis.__l = _lgSkeletonLinescoreHtml; globalThis.__s = _lgStubFromSnapshot; globalThis.__b = _buildLinescore;', ctx);
    return ctx;
}

const final = { status: { abstractGameState: 'Final' }, teams: { away: { team: { abbreviation: 'CWS' }, score: 6 }, home: { team: { abbreviation: 'HOU' }, score: 3 } } };

test('a final game skeleton never says Live and has no inning row', () => {
    const html = load().__h(final);
    assert.doesNotMatch(html, /Live/);
    assert.doesNotMatch(html, /lg-half-badge-row/);
    assert.match(html, /hgc-pill--final[^>]*>Final</);
    assert.match(html, />CWS</);
});

test('an unknown game is not announced as live', () => {
    const html = load().__h({});
    assert.doesNotMatch(html, />Live</);
    assert.doesNotMatch(html, /lg-half-badge-row/);
    assert.doesNotMatch(html, /\?\?\?/);
});

test('a live game skeleton keeps the inning row the real header has', () => {
    const html = load().__h({ status: { abstractGameState: 'Live' }, linescore: { isTopInning: true, currentInning: 7 } });
    assert.match(html, /lg-half-badge-row/);
    assert.match(html, /hgc-pill--live/);
});

test('the linescore placeholder is the real linescore table, so it is as tall', () => {
    const ctx = load();
    const skel = ctx.__l(final);
    assert.match(skel, /class="skeleton-line lg-ls-skel"/);
    assert.ok(skel.includes(ctx.__b({ innings: [] }, 'CWS', 'HOU')), 'same table the real render draws');
    const css = fs.readFileSync(path.join(ROOT, 'css', 'liveGame.css'), 'utf8');
    assert.match(css, /\.lg-ls-skel \.gk-ls-scroll\s*\{\s*visibility:\s*hidden;/);
});

test('the edge snapshot gives a cold load its state, teams and score', () => {
    const s = load().__s({ dataset: { gameState: 'Final', away: 'CWS', home: 'HOU', awayScore: '6', homeScore: '3' } });
    assert.equal(s.status.abstractGameState, 'Final');
    assert.equal(s.teams.away.team.abbreviation, 'CWS');
    assert.equal(s.teams.home.score, 3);
    assert.deepEqual({ ...load().__s(null) }, {});
    const pre = load().__s({ dataset: { gameState: 'Preview', away: 'NYY', home: 'BOS', awayScore: '', homeScore: '' } });
    assert.equal(pre.teams.away.score, undefined);
});

test('the edge template stamps those fields and the page reads them', () => {
    const tpl = fs.readFileSync(path.join(ROOT, 'functions', 'mlb', 'game', '[pk].js'), 'utf8');
    for (const a of ['data-ss-pk', 'data-game-state', 'data-away', 'data-home', 'data-away-score', 'data-home-score']) assert.ok(tpl.includes(a + '="'), a);
    assert.match(fn('showMLBLiveGame'), /_lgStubFromSnapshot\(document\.querySelector\('#playersGrid \.ss-prerender\[data-ss-pk=/);
});

test('a successful poll does not stamp Live over a final or pregame header', () => {
    const poll = fn('_doPoll');
    assert.doesNotMatch(poll, /_updateBadge\(panel, 'live'\)/);
    assert.match(poll, /if \(_lgFailures >= 2\) _lgLastState = null;/);
    assert.doesNotMatch(fn('_showRetryBtn'), /_updateBadge\(panel, 'live'\)/);
});
