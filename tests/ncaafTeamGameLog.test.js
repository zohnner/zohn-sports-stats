// ============================================================
// NCAAF team page Game Log (parity #167). The shared helpers in js/nfl.js
// (_espnTeamGames, _teamSplit, _teamGameLogCard, also used by NBA) read
// tests/fixtures/ncaaf-schedule-utah-trim.json: Utah's live 2026
// /teams/254/schedule (13 regular-season finals, fetched 2026-12-06) plus
// one real 2025 bowl event (seasontype=3) to check that bowls stay out.
// Run: node --test tests/ncaafTeamGameLog.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ncaaf-schedule-utah-trim.json'), 'utf8'));
const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');

function load() {
    const noop = () => {};
    const storage = () => ({ getItem: () => null, setItem: noop, removeItem: noop });
    const el = () => ({ innerHTML: '', className: '', style: {}, isConnected: true, remove: noop });
    const els = {};
    const ctx = {
        console, Math, Date, JSON, Map, Set, Array, Number, String, Object, URL, URLSearchParams, setTimeout, clearTimeout, Promise,
        sessionStorage: storage(), localStorage: storage(),
        Logger: { info: noop, warn: noop, debug: noop, error: noop },
        location: { origin: 'https://sportstrata.test', hash: '' },
        ApiCache: { TTL: { SHORT: 1, MEDIUM: 1, LONG: 1, DAILY: 1, SEASON: 1 }, get: () => null, set: noop, getTimestamp: () => null },
        AppState: {},
        document: {
            getElementById: (id) => (els[id] = els[id] || el()),
            querySelector: () => null, querySelectorAll: () => [], addEventListener: noop,
            createElement: el, body: { classList: { toggle: noop, add: noop, remove: noop } },
        },
        _escHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        noteFetched: noop, freshnessHtml: () => '',
        _ncaaf: { season: 2026 }, _iconSvg: () => '',
    };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('config.js').match(/^function _fmtRate\([\s\S]*?^}/m)[0], ctx);
    for (const f of ['teamPage.js', 'nfl.js']) vm.runInContext(read(f), ctx, { filename: f });
    const detail = read('ncaaf.js').match(/^function displayNCAAFTeamDetail\([\s\S]*?^}/m);
    assert.ok(detail, 'displayNCAAFTeamDetail not found in js/ncaaf.js');
    vm.runInContext(detail[0], ctx, { filename: 'ncaaf.js' });
    return { ctx, els };
}

const { ctx, els } = load();
const log = ctx._espnTeamGames(FX.events, FX.team.id).log;

test('game log: all 13 Utah finals, newest first, with margin and running record', () => {
    assert.equal(log.length, 13);
    assert.equal(log[0].record, '13-0');
    assert.equal(log[0].oppAbbr, 'TTU');
    assert.equal(log[0].margin, 1);
    assert.equal(log[log.length - 1].record, '1-0');
    assert.equal(log[log.length - 1].oppAbbr, 'IDHO');
    for (const r of log) assert.equal(r.margin, r.my - r.opp);
    const az = log.find(r => r.oppAbbr === 'ARIZ');
    assert.deepEqual([az.isHome, az.my, az.opp, az.record], [false, 40, 39, '10-0']);
});

test('splits answer #163: Utah allowed 16.3 entering Arizona, 18.6 after it', () => {
    const azAt = log.findIndex(r => r.oppAbbr === 'ARIZ');
    assert.equal(ctx._teamSplit(log.slice(azAt + 1), null).pa, 16.3);
    assert.equal(ctx._teamSplit(log.slice(azAt), null).pa, 18.6);
    const season = ctx._teamSplit(log, null);
    assert.deepEqual([season.w, season.l, season.n], [13, 0, 13]);
    assert.equal(season.pa, 20.3);
    assert.deepEqual([season.pfHi, season.pfLo, season.paHi, season.paLo], [66, 21, 39, 0]);
    const l5 = ctx._teamSplit(log, 5);
    assert.deepEqual([l5.pf, l5.pa, l5.paHi, l5.paLo], [38.4, 27.4, 39, 17]);
});

test('a bowl (postseason) final stays out of the log and the splits', () => {
    const withBowl = ctx._espnTeamGames([FX.postseasonEvent, ...FX.events], FX.team.id).log;
    assert.equal(withBowl.length, 13);
    assert.ok(!withBowl.some(r => r.id === FX.postseasonEvent.id));
});

test('card: splits, season high/low, newest 10 rows, the rest behind a toggle, NCAAF game links', () => {
    const html = ctx._teamGameLogCard(log, { gamePrefix: 'ncaaf-game-' });
    assert.match(html, /Last 5<\/td><td>5-0/);
    assert.match(html, /Last 10<\/td><td>10-0/);
    assert.match(html, /Season<\/td><td>13-0<\/td><td>38\.7<\/td><td>20\.3/);
    assert.match(html, /scored <span[^>]*>66\/21<\/span> · allowed <span[^>]*>39\/0<\/span>/);
    assert.match(html, /All 13 games/);
    assert.equal((html.match(/navigateTo\('ncaaf-game-\d+'\)/g) || []).length, 13);
    assert.doesNotMatch(html, /nba-game-/);
});

test('team page: Game Log renders under Schedule, and a finished schedule no longer says "once released"', () => {
    const team = { id: '254', abbreviation: 'UTAH', displayName: 'Utah Utes', color: 'cc0000', standingSummary: '1st in Big 12', record: { items: [{ summary: '13-0' }] }, logos: [] };
    ctx.displayNCAAFTeamDetail(team, [], FX.events, null, null);
    const html = els.playersGrid.innerHTML;
    assert.match(html, /Utah Utes/);
    assert.match(html, /Game Log/);
    assert.match(html, /navigateTo\('ncaaf-game-401856864'\)/);
    assert.match(html, /No upcoming games on the regular-season schedule/);
    assert.doesNotMatch(html, /appears here once released/);
});

test('team page: before any final, no Game Log and the schedule placeholder stays', () => {
    const team = { id: '254', abbreviation: 'UTAH', displayName: 'Utah Utes', logos: [] };
    ctx.displayNCAAFTeamDetail(team, [], [], null, null);
    const html = els.playersGrid.innerHTML;
    assert.doesNotMatch(html, /Game Log/);
    assert.match(html, /appears here once released/);
});

// #223: ESPN still tags one side "home" at a neutral site (Houston-Florida in
// Las Vegas read as a Florida home game). The log must say so, not "vs"/"@" alone.
test('neutral site: marked (N) and never "@", whichever side ESPN calls home', () => {
    const ev = JSON.parse(JSON.stringify(FX.events.find(e => e.seasonType && e.seasonType.type === 2 && e.competitions[0].status.type.completed)));
    ev.competitions[0].neutralSite = true;
    for (const c of ev.competitions[0].competitors) c.homeAway = String(c.id) === '254' ? 'away' : 'home';
    const { log } = ctx._espnTeamGames([ev], '254');
    assert.equal(log[0].neutral, true);
    const html = ctx._teamGameLogCard(log, { gamePrefix: 'ncaaf-game-' });
    assert.match(html, /vs <span[^>]*>[A-Z]+<\/span> <span title="Neutral site">\(N\)<\/span>/);
    assert.doesNotMatch(html, /<td class="gl-l">@ /);
    const plain = ctx._teamGameLogCard(ctx._espnTeamGames(FX.events, '254').log, { gamePrefix: 'ncaaf-game-' });
    assert.doesNotMatch(plain, /\(N\)<\/span><\/td>/);
});

// Bowl season: ESPN's default /teams/{id}/schedule returns only the postseason
// (Utah, 2026-12-15: one unplayed CFP game). The page must also ask for
// seasontype=2, or the Game Log is empty from the last regular-season week to
// the title game.
test('in bowl season the page asks for the regular season too, and keeps the next CFP game', async () => {
    const helpers = read('ncaaf.js').match(/^async function _ncaafTeamSchedule\([\s\S]*?^}\n\nfunction _mergeScheduleEvents\([\s\S]*?^}/m);
    assert.ok(helpers, '_ncaafTeamSchedule/_mergeScheduleEvents not found in js/ncaaf.js');
    const cfp = { ...FX.postseasonEvent, id: 'cfp-next', competitions: [{ ...FX.postseasonEvent.competitions[0], status: { type: { completed: false, state: 'pre' } } }] };
    const asked = [];
    const c2 = { ApiCache: ctx.ApiCache, Promise, Map, String };
    c2.espnNCAAFFetch = async (p, params) => {
        asked.push(params.seasontype || 'default');
        return params.seasontype === 2 ? { events: FX.events } : { events: [cfp] };
    };
    vm.createContext(c2);
    vm.runInContext(helpers[0] + '\n;globalThis.__sched = _ncaafTeamSchedule;', c2);
    const events = await c2.__sched(FX.team.id);
    assert.deepEqual(asked.sort(), [2, 'default'].sort());
    assert.equal(ctx._espnTeamGames(events, FX.team.id).log.length, 13);
    assert.ok(events.some(e => e.id === 'cfp-next'), 'the next CFP game stays for the Schedule card');
});

test('the merge keeps one copy of an event both lists carry', () => {
    const helpers = read('ncaaf.js').match(/^function _mergeScheduleEvents\([\s\S]*?^}/m);
    const c3 = { Map, String };
    vm.createContext(c3);
    vm.runInContext(helpers[0] + '\n;globalThis.__m = _mergeScheduleEvents;', c3);
    assert.equal(c3.__m([{ id: 1 }, { id: 2 }], [{ id: '2' }, { id: 3 }]).length, 3);
});
