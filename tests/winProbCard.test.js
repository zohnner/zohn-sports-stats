// ============================================================
// Live win probability on score cards (D-216): the ESPN reader, the house
// sparkline, and the card row with its session trace and receipt.
// Run: node --test tests/winProbCard.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const grab = (src, name) => src.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))[0];

function load() {
    const config = read('config.js');
    const ctx = { console, Math, Number, JSON, Intl, Date, Map, _escHtml: s => String(s), _iconSvg: () => '' };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(`${grab(config, '_espnWinProb')}\n${grab(config, '_sparkSvg')}`, ctx);
    vm.runInContext(read('scorebug.js'), ctx, { filename: 'scorebug.js' });
    return ctx;
}

const live = (wp, o = {}) => ({
    id: '9', date: '2026-11-30T01:20:00Z', isLive: true, isFinal: false, statusText: '8:06 - 4th',
    awayTeam: { abbr: 'LV', name: 'Raiders', score: 13 }, homeTeam: { abbr: 'CLE', name: 'Browns', score: 13 },
    winProb: wp, ...o,
});

test('_espnWinProb reads the scoreboard field and rejects anything out of range', () => {
    const { _espnWinProb: f } = load();
    assert.equal(f({ situation: { lastPlay: { probability: { homeWinPercentage: 0.6892 } } } }), 0.6892);
    assert.equal(f({ situation: { lastPlay: { probability: { homeWinPercentage: 1.4 } } } }), null);
    assert.equal(f({ situation: {} }), null);
    assert.equal(f(undefined), null);
});

test('_sparkSvg: nothing under two points, a polyline and an end dot otherwise', () => {
    const { _sparkSvg: sp } = load();
    assert.equal(sp([0.5]), '');
    const svg = sp([0.5, 0.6, 0.4], { min: 0, max: 1, mid: 0.5 });
    assert.match(svg, /class="spark-line"/);
    assert.match(svg, /class="spark-mid"/);
    assert.match(svg, /class="spark-dot"/);
    assert.doesNotMatch(svg, /#[0-9a-f]{3,6}/i, 'colors come from classes, never a literal');
});

test('the card row shows both sides, the change since the last reading and its source', () => {
    const { Scorebug } = load();
    const first = Scorebug.wpRow(Scorebug.normalizeNFLGame(live(0.65)));
    assert.match(first, /LV 35/);
    assert.match(first, /65 CLE/);
    assert.match(first, /ESPN/);
    assert.doesNotMatch(first, /spark-line/, 'one reading draws no trace yet');
    const second = Scorebug.wpRow(Scorebug.normalizeNFLGame(live(0.69)));
    assert.match(second, /▲4/);
    assert.match(second, /spark-line/);
    assert.match(second, /CLE up 4 since the last update/);
});

test('no row for a game that is not live, or live with no probability', () => {
    const { Scorebug } = load();
    assert.equal(Scorebug.wpRow(Scorebug.normalizeNBAGame(live(0.5, { isLive: false, isFinal: true }))), '');
    assert.equal(Scorebug.wpRow(Scorebug.normalizeNBAGame(live(null))), '');
});

test('the shared card carries the row only while live', () => {
    const { Scorebug } = load();
    assert.match(Scorebug.renderScoreCard(Scorebug.normalizeNBAGame(live(0.3))), /class="hgc-wp"/);
    assert.doesNotMatch(Scorebug.renderScoreCard(Scorebug.normalizeNBAGame(live(0.3, { isLive: false, isFinal: true }))), /hgc-wp/);
});

test('an estimate never reads 100 or 0: >99 and <1', () => {
    const { Scorebug } = load();
    const row = Scorebug.wpRow(Scorebug.normalizeNBAGame(live(0.0, { awayTeam: { abbr: 'MIN', score: 97 }, homeTeam: { abbr: 'SAC', score: 75 } })));
    assert.match(row, /MIN &gt;99|MIN >99/);
    assert.match(row, /&lt;1 SAC|<1 SAC/);
});
