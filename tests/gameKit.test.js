// ============================================================
// GameKit (D-217): the pieces every game center shares.
// Run: node --test tests/gameKit.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'gameKit.js'), 'utf8');
function load() {
    const ctx = { console, Math, Number, String, Array, _escHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx, { filename: 'gameKit.js' });
    return ctx.GameKit;
}

test('one state pill: three states, the score card recipe', () => {
    const K = load();
    assert.match(K.statePill('live'), /hgc-pill hgc-pill--live/);
    assert.match(K.statePill('final'), /hgc-pill--final[^>]*>Final</);
    assert.match(K.statePill('anything else', '7:30 PM ET'), /hgc-pill--sched[^>]*>7:30 PM ET</);
});

test('statusLine maps ESPN states and drops text that only repeats the pill', () => {
    const K = load();
    assert.doesNotMatch(K.statusLine('post', 'Final'), /gk-status-text/);
    assert.match(K.statusLine('post', 'Final/OT'), /gk-status-text">Final\/OT</);
    assert.match(K.statusLine('in', '7:21 - 4th'), /hgc-pill--live[\s\S]*7:21 - 4th/);
    assert.match(K.statusLine('pre', 'Mon 8:15 PM'), /hgc-pill--sched/);
});

test('linescore: away row first, en dash for an unplayed period, any totals', () => {
    const K = load();
    const html = K.linescore({
        labels: K.periodLabels(4, 4), card: false,
        rows: [{ abbr: 'LV', cells: [0, 3, 7, null], totals: [10] }, { abbr: 'CLE', cells: [0, 10, 0], totals: [10] }],
    });
    assert.ok(html.indexOf('LV') < html.indexOf('CLE'));
    assert.match(html, /<td>–<\/td>/);
    const mlb = K.linescore({ labels: ['1', '2'], totalLabels: ['R', 'H', 'E'], active: 1,
        rows: [{ abbr: 'MIL', cells: [0, 1], totals: [4, 8, 2] }, { abbr: 'TB', cells: [0, 0], totals: [1, 4, 0] }] });
    assert.match(mlb, />R<\/th>[\s\S]*>H<\/th>[\s\S]*>E<\/th>/);
    assert.match(mlb, /gk-ls-active/);
    assert.equal(K.linescore({ labels: [], rows: [] }), '');
});

test('period labels: quarters then OT, halves for a two-period sport', () => {
    const K = load();
    assert.equal(K.periodLabels(6, 4).join(','), 'Q1,Q2,Q3,Q4,OT,OT2');
    assert.equal(K.periodLabels(3, 2).join(','), '1H,2H,OT');
});

test('a probability never reads 100 or 0', () => {
    const K = load();
    assert.equal(K.pct(1), '>99');
    assert.equal(K.pct(0.996), '>99');
    assert.equal(K.pct(0.994), '99');
    assert.equal(K.pct(0), '<1');
    assert.equal(K.pct(0.52), '52');
});

test('wpCard: the leader in mono text, never a team color, with its source', () => {
    const K = load();
    const html = K.wpCard({ id: 'x', series: [0.5, 0.4, 0.2], homeAbbr: 'EMU', awayAbbr: 'KENT', homeColor: '#00703c', awayColor: '#002664' });
    assert.match(html, /gk-wp-now">KENT 80%/);
    assert.match(html, /ESPN&#39;s model|ESPN's model/);
    assert.equal(K.wpCard({ series: [0.5] }), '');
});

test('empty state escapes its text and names the way out', () => {
    const K = load();
    const html = K.empty({ error: true, title: 'Couldn\'t load <x>', detail: 'd', action: { label: 'Back', onclick: "navigateTo('nfl-games')" } });
    assert.match(html, /role="alert"/);
    assert.match(html, /&lt;x&gt;/);
    assert.match(html, /onclick="navigateTo\('nfl-games'\)"/);
    assert.doesNotMatch(K.empty({ title: 't', action: { label: 'Retry' } }), /onclick/);
});
