// The upcoming-game line on the home and sport-landing heroes. ESPN's pregame
// status text is already a date and time, and the NFL, NCAAF, NCAAB, WNBA and
// NBA heroes printed it and then the start time again:
// "12/2 - 7:00 PM EST · 7:00 PM EST" (seen on /nba, 2026-12-02).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');

function load() {
    const ctx = { console, Date, Math, JSON, String, Number, _escHtml: v => String(v == null ? '' : v), _iconSvg: () => '' };
    vm.createContext(ctx);
    vm.runInContext(read('scorebug.js'), ctx);
    const src = read('app.js');
    const start = src.indexOf('function _heroStartLine(');
    assert.ok(start >= 0, '_heroStartLine not found');
    vm.runInContext(src.slice(start, src.indexOf('\n}\n', start) + 2) + '\n;globalThis.__f = _heroStartLine;', ctx);
    return ctx.__f;
}

test('the start time shows once, in Eastern time', () => {
    const f = load();
    const date = new Date(Date.now() + 2 * 3600e3).toISOString();
    const line = f({ date, statusText: '12/2 - 7:00 PM EST' });
    assert.match(line, /^(\w{3} )?\d{1,2}:\d{2} [AP]M ET$/);
    assert.equal((line.match(/:\d{2}/g) || []).length, 1);
    assert.equal(f({ date, statusText: '12/2 - 7:00 PM EST', broadcast: 'ESPN' }), `${line} · ESPN`);
});

test('a game off its schedule says so instead of a time', () => {
    const f = load();
    const date = new Date(Date.now() + 2 * 3600e3).toISOString();
    assert.equal(f({ date, statusText: 'Postponed' }), 'Postponed');
    assert.equal(f({ date, statusText: 'TBD' }), 'TBD');
});

test('planted fault: no hero kicker prints ESPN status text next to a time', () => {
    const src = read('app.js');
    assert.doesNotMatch(src, /hero-kicker">\$\{g\.statusText/);
    assert.equal((src.match(/hero-kicker">\$\{_esc\(_heroStartLine\(g\)\)\}/g) || []).length, 5);
});
