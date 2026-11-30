// ============================================================
// Tonight's Stakes (D-216): the computed rules, one card per game, every
// card carrying its rule and source.
// Run: node --test tests/tonightsStakes.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');

function load() {
    const ctx = { console, Math, Number, JSON, Intl, Date, Map, _escHtml: s => String(s), _iconSvg: () => '' };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('scorebug.js'), ctx, { filename: 'scorebug.js' });
    vm.runInContext(read('tonightsStakes.js'), ctx, { filename: 'tonightsStakes.js' });
    return ctx;
}

let seq = 0;
const NOW = Date.parse('2026-11-29T20:00:00Z');
const game = (away, home, o = {}) => ({
    id: String(++seq), date: '2026-11-30T00:20:00Z', isLive: false, isFinal: false, statusText: '7:20 PM',
    awayTeam: { abbr: away.abbr, name: away.name || away.abbr, score: 0, record: away.record, rank: away.rank || null },
    homeTeam: { abbr: home.abbr, name: home.name || home.abbr, score: 0, record: home.record, rank: home.rank || null },
    ...o,
});

test('unbeaten: no losses and at least 4 games', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const out = T.compute({ ncaab: [game({ abbr: 'HOU', name: 'Houston', record: '6-0' }, { abbr: 'QUC', name: 'Quinnipiac', record: '3-4' })] }, Scorebug, NOW);
    assert.equal(out.length, 1);
    assert.equal(out[0].entity, 'Houston unbeaten');
    assert.match(out[0].stake, /^6-0 so far\. Next: Quinnipiac \(3-4\)\.$/);
    assert.equal(out[0].rule, 'No losses, at least 4 games played.');
    assert.ok(out[0].source);
});

test('three games is not enough to call a team unbeaten', () => {
    const { TonightsStakes: T, Scorebug } = load();
    assert.equal(T.compute({ nba: [game({ abbr: 'A', record: '3-0' }, { abbr: 'B', record: '1-2' })] }, Scorebug, NOW).length, 0);
});

test('ranked meeting, and the higher rank shows', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const out = T.compute({ ncaaf: [game({ abbr: 'UTAH', rank: 2, record: '10-1' }, { abbr: 'BYU', rank: 14, record: '8-3' })] }, Scorebug, NOW);
    assert.equal(out[0].entity, 'No. 2 at No. 14');
    assert.equal(out[0].needValue, 'No. 2');
});

test('top records: win percentages drop the leading zero', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const out = T.compute({ nba: [game({ abbr: 'PHI', name: '76ers', record: '16-5' }, { abbr: 'LAL', name: 'Lakers', record: '16-4' })] }, Scorebug, NOW);
    assert.equal(out[0].entity, 'Winning records collide');
    assert.equal(out[0].needValue, '.762 · .800');
});

test('coin-flip finish: live, final period, 35-65%, and it outranks everything', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const live = game({ abbr: 'LV', record: '4-7' }, { abbr: 'CLE', record: '6-4' },
        { isLive: true, statusText: '5:41 - 4th', clock: '5:41', period: 4, winProb: 0.52 });
    const unbeaten = game({ abbr: 'A', record: '9-0' }, { abbr: 'B', record: '5-4' });
    const out = T.compute({ nfl: [unbeaten, live] }, Scorebug, NOW);
    assert.equal(out[0].entity, 'Coin-flip finish');
    assert.equal(out[0].needValue, '52%');
    assert.equal(out[0].live, true);
    const early = game({ abbr: 'LV' }, { abbr: 'CLE' }, { isLive: true, statusText: '9:00 - 2nd', clock: '9:00', period: 2, winProb: 0.5 });
    assert.equal(T.compute({ nfl: [early] }, Scorebug, NOW).length, 0, 'not before the final period');
});

test('a finished game is never at stake, and one card per game', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const done = game({ abbr: 'A', record: '9-0' }, { abbr: 'B', record: '0-9' }, { isFinal: true, statusText: 'Final' });
    assert.equal(T.compute({ nba: [done] }, Scorebug, NOW).length, 0);
    const both = game({ abbr: 'A', name: 'Alpha', record: '9-0' }, { abbr: 'B', name: 'Beta', record: '0-9' });
    const out = T.compute({ nba: [both] }, Scorebug, NOW);
    assert.equal(out.length, 1);
    assert.equal(out[0].entity, 'Alpha unbeaten', 'the stronger rule wins the card');
});

test('at most four cards, strongest first', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const games = [5, 9, 6, 8, 7].map(w => game({ abbr: 'T' + w, record: w + '-0' }, { abbr: 'O' + w, record: '2-3' }));
    const out = T.compute({ nba: games }, Scorebug, NOW);
    assert.equal(out.length, 4);
    assert.equal(out.map(c => c.matchupShort.split(' ')[0]).join(','), 'T9,T8,T7,T6');
});

test('the card shows its rule and source, escaped', () => {
    const { TonightsStakes: T } = load();
    const html = T.cardHtml({ sport: 'nba', id: '9', entity: 'A <b>', stake: 's', needValue: '1 win', needLabel: 'l', rule: 'R.', source: 'S' });
    assert.match(html, /Rule: R\./);
    assert.match(html, /Source: S/);
    assert.match(html, /navigateTo\('nba-game-9'\)/);
});

test('tonight means live or starting today (Eastern): a game later in the week is not at stake', () => {
    const { TonightsStakes: T, Scorebug } = load();
    const friday = game({ abbr: 'WVU', record: '5-7' }, { abbr: 'UTAH', name: 'Utah', record: '12-0' }, { date: '2026-12-05T02:00:00Z' });
    assert.equal(T.compute({ ncaaf: [friday] }, Scorebug, NOW).length, 0);
    const tonight = game({ abbr: 'WVU', record: '5-7' }, { abbr: 'UTAH', name: 'Utah', record: '12-0' });
    assert.equal(T.compute({ ncaaf: [tonight] }, Scorebug, NOW).length, 1);
});
