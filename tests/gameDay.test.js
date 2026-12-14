// GameDay's decisions (js/gameDay.js, D-252): what counts as a real event,
// and what each small surface says. The motion itself is checked in a browser.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/gameDay.js'), 'utf8') + '\nthis.P = GameDay._pure;', ctx);
const P = ctx.P;
const plain = x => JSON.parse(JSON.stringify(x));
const live = (away, home, layers) => ({ status: 'live', away, home, layers });

test('a card moves only for something that happened', () => {
    assert.deepStrictEqual(plain(P.cardEvents(undefined, live(7, 3, 1))), [], 'first look records, never animates');
    assert.deepStrictEqual(plain(P.cardEvents(live(7, 3, 1), live(7, 3, 1))), []);
    assert.deepStrictEqual(plain(P.cardEvents(live(7, 3, 1), live(7, 10, 1))), [{ type: 'score', side: 'home' }]);
    assert.deepStrictEqual(plain(P.cardEvents(live(7, 10, 1), live(7, 10, 2))), [{ type: 'layer' }]);
    assert.deepStrictEqual(plain(P.cardEvents(live(7, 10, 4), { ...live(7, 10, 4), status: 'final' })), [{ type: 'final' }]);
});

test('a corrected score going down is not a score', () => {
    assert.deepStrictEqual(plain(P.cardEvents(live(7, 3, 1), live(0, 3, 1))), []);
});

test('the sport note never claims more than is known', () => {
    assert.strictEqual(P.sportNote({ cls: 'active', label: 'Season underway' }, { live: 3, today: 5 }), '3 live');
    assert.strictEqual(P.sportNote({ cls: 'active', label: 'Season underway' }, { live: 0, today: 2 }), '2 today');
    assert.strictEqual(P.sportNote({ cls: 'active', label: 'Season underway' }, undefined), '', 'not loaded is not "no games"');
    assert.strictEqual(P.sportNote({ cls: 'idle', label: 'Preview · starts April' }), 'back Apr');
    assert.strictEqual(P.sportNote({ cls: 'idle', label: 'Offseason' }), 'offseason');
});

test('the tab shows a score live, and a final only to someone who watched it', () => {
    const m = { status: 'live', hasScore: true, pillLabel: 'End of 3rd', away: { abbr: 'BUF', score: 27 }, home: { abbr: 'GB', score: 30 } };
    assert.strictEqual(P.tabTitle(m, true), 'BUF 27, GB 30 · End of 3rd');
    assert.strictEqual(P.tabTitle({ ...m, status: 'final', pillLabel: 'Final' }, false), '');
    assert.strictEqual(P.tabTitle({ ...m, status: 'final', pillLabel: 'Final' }, true), 'BUF 27, GB 30 · Final');
    assert.strictEqual(P.tabTitle({ ...m, status: 'upcoming', hasScore: false }, false), '');
});

test('search suggests a game that is loaded, live first', () => {
    const g = (status, a, h) => ({ m: { status, away: { short: a }, home: { short: h } } });
    assert.strictEqual(P.searchHint([g('final', 'Jets', 'Colts'), g('live', 'Bills', 'Packers')]), 'Try “Bills at Packers”');
    assert.strictEqual(P.searchHint([]), '');
});

test('a swipe is long and clearly sideways', () => {
    assert.strictEqual(P.swipeDir(-120, 10), 1);
    assert.strictEqual(P.swipeDir(120, 10), -1);
    assert.strictEqual(P.swipeDir(-60, 0), 0);
    assert.strictEqual(P.swipeDir(-120, 70), 0);
});

test('the board: live first, then today, and finals only on an empty day', () => {
    const now = Date.parse('2026-12-13T20:00:00Z');
    const e = (id, status, iso) => ({ m: { id, status }, ts: Date.parse(iso) });
    const old = e('old', 'final', '2026-12-11T20:00:00Z');
    const list = [old, e('late', 'upcoming', '2026-12-14T01:00:00Z'), e('on', 'live', '2026-12-13T18:00:00Z'), e('early', 'final', '2026-12-13T17:00:00Z')];
    assert.deepStrictEqual(plain(P.boardGames(list, now).map(m => m.id)), ['on', 'early', 'late']);
    assert.deepStrictEqual(plain(P.boardGames([old], now).map(m => m.id)), ['old']);
    const oneAm = Date.parse('2026-12-14T06:00:00Z'); // 1 AM ET
    const sundayNight = e('snf', 'final', '2026-12-14T01:20:00Z'), monday = e('mnf', 'upcoming', '2026-12-15T01:15:00Z');
    assert.deepStrictEqual(plain(P.boardGames([sundayNight, monday], oneAm).map(m => m.id)), ['snf'], 'a late final stays up past midnight');
});
