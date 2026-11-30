// ============================================================
// Command palette (D-216): the one ranking every result kind shares, and
// the groups built from data the page already holds (no fetch).
// Run: node --test tests/cmdPalette.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');

function load(extra = {}) {
    const ctx = {
        console, JSON, Array, Object, String, Math, Number, Set, Date, Intl, RegExp,
        AppState: { currentSport: 'home' },
        localStorage: { getItem: () => null, setItem() {} },
        _escHtml: s => String(s), _iconSvg: () => '',
        document: { getElementById: () => null, querySelectorAll: () => [] },
        navigateTo: v => { ctx.__went = v; }, switchSport: (sp, v) => { ctx.__went = v; ctx.__sport = sp; },
        ...extra,
    };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('scorebug.js'), ctx, { filename: 'scorebug.js' });
    vm.runInContext(read('search.js'), ctx, { filename: 'search.js' });
    ctx.CmdRank = vm.runInContext('CmdRank', ctx);
    return ctx;
}

test('score: exact > prefix > initials > word prefix > substring > in-order letters', () => {
    const { CmdRank } = load();
    const s = (q, t) => CmdRank.score(q, t);
    assert.equal(s('bills', 'bills'), 100);
    assert.ok(s('buf', 'Buffalo Bills') > s('lac', 'Los Angeles Clippers'));
    assert.ok(s('lac', 'Los Angeles Clippers') > s('bills', 'Buffalo Bills'));
    assert.ok(s('bills', 'Buffalo Bills') > s('ffal', 'Buffalo Bills'));
    assert.ok(s('ffal', 'Buffalo Bills') > s('bfbl', 'Buffalo Bills'));
    assert.ok(s('bfbl', 'Buffalo Bills') > 0);
    assert.equal(s('zz', 'Buffalo Bills'), 0);
    assert.equal(s('', 'Buffalo Bills'), 0);
});

test('a short query never matches on scattered letters', () => {
    const { CmdRank } = load();
    assert.equal(CmdRank.score('bs', 'Buffalo Bills'), 0, 'two letters need a real prefix or substring');
});

test('games today: live first, mono score line, routes to the game view', () => {
    const nba = (id, live, away, home) => ({
        id, date: '2026-11-30T03:00:00Z', isLive: live, isFinal: !live, statusText: live ? '7:21 - 4th' : 'Final',
        awayTeam: { abbr: away, name: away + ' Team', score: 92, winner: false },
        homeTeam: { abbr: home, name: home + ' Team', score: 91, winner: false },
    });
    const ctx = load({ _homeLoadedGames: sp => sp === 'nba' ? [nba('1', false, 'LAC', 'PHX'), nba('2', true, 'LAC', 'GS')] : [] });
    vm.runInContext('globalThis.__g = _buildGroups("lac")', ctx);
    const games = ctx.__g.find(g => g.label === 'Games today');
    assert.ok(games, 'a games group exists');
    assert.equal(games.items[0].id, 'nba-2', 'the live game ranks first');
    assert.equal(games.items[0].mono, 'LAC 92–91 GS · 7:21 - 4th');
    assert.equal(games.items[0].live, true);
    games.items[0].action();
    assert.equal(ctx.__went, 'nba-game-2');
});

test('a game the page never loaded is not invented', () => {
    const ctx = load({ _homeLoadedGames: () => [] });
    vm.runInContext('globalThis.__g = _buildGroups("lac")', ctx);
    assert.equal(ctx.__g.find(g => g.label === 'Games today'), undefined);
});

test('pages come from the nav tables, so a new nav item is searchable with no edit here', () => {
    const ctx = load({
        SPORTS: [{ id: 'nfl' }],
        SPORTS_META: { nfl: { defaultView: 'nfl-home' } },
        SUB_NAV_TABS: { nfl: [
            { v: 'nfl-standings', l: 'Standings' },
            { l: 'Fantasy', cols: [{ items: [{ v: 'nfl-pickem', l: "Pick'em" }] }] },
            { v: 'arcade', l: 'Arcade' },
        ] },
    });
    vm.runInContext('globalThis.__p = _cmdPages().map(p => p.name)', ctx);
    assert.ok(ctx.__p.includes('NFL Standings'));
    assert.ok(ctx.__p.includes("NFL Pick'em"), 'nested dropdown items are walked');
    assert.ok(!ctx.__p.includes('NFL Arcade'), 'a shared view is not labeled as one sport');
});

test('several words: each must match a word, and the strongest group leads', () => {
    const { CmdRank } = load();
    assert.equal(CmdRank.score('nba st', 'Auburn Tigers at Alabama Crimson Tide'), 0, 'no scattered-letter match across words');
    assert.ok(CmdRank.score('nba st', 'NBA Standings') >= 60);
    const ctx = load({
        SPORTS: [{ id: 'nba' }], SPORTS_META: { nba: { defaultView: 'nba-home' } },
        SUB_NAV_TABS: { nba: [{ v: 'nba-standings', l: 'Standings' }] },
        _homeLoadedGames: () => [],
    });
    vm.runInContext('globalThis.__g = _buildGroups("nba st")', ctx);
    assert.equal(ctx.__g[0].label, 'Go to');
    assert.equal(ctx.__g[0].items[0].name, 'NBA Standings');
});
