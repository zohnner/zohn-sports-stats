// ============================================================
// Where "All scores" goes (2026-11-30). Home's Today's Games link was a
// hardcoded navigateTo('mlb-games'): NFL tab -> All scores landed on MLB.
// The ticker's SCORES button had the same bug on Home (it read the last
// sport visited, and was bound twice), and every link from Home into a sport
// page kept Home's nav because navigateTo never switched the sport chrome.
// Runs the real functions from js/app.js and js/navigation.js in a vm.
// Run: node --test tests/scoresRoute.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const NAV = fs.readFileSync(path.join(ROOT, 'js', 'navigation.js'), 'utf8');

function extract(src, re, what) {
    const m = src.match(re);
    assert.ok(m, `${what} not found`);
    return m[0];
}
const fn = (src, name) => extract(src, new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, 'm'), name);
const constDecl = (src, name) => extract(src, new RegExp(`^const ${name} = [\\s\\S]*?;$`, 'm'), name);

const SCORES_VIEW_SRC = constDecl(NAV, '_SPORT_SCORES_VIEW');
const HOME_SRC = [
    constDecl(APP, '_HOME_TAB_SPORTS'), constDecl(APP, '_HOME_SPORT_LABEL'),
    fn(APP, '_homeSportTabCfg'), fn(APP, '_homeLoadedGames'), fn(APP, '_homeScoresSport'),
    fn(APP, '_homeSportIsOff'), fn(APP, '_syncHomeScoresLink'), fn(APP, '_homeGoScores'),
].join('\n');
const TICKER_SRC = extract(APP, /^\(function setupTickerNav\(\) \{[\s\S]*?^\}\)\(\);/m, 'setupTickerNav');
const CHROME_SRC = [fn(NAV, '_sportOfView'), fn(NAV, '_syncSportChrome')].join('\n');

// Every Today's Games tab and the scores page it must open.
const TAB_ROUTES = {
    mlb: 'mlb-games', nfl: 'nfl-games', ncaaf: 'ncaaf-scores', ncaab: 'ncaab-scores',
    nba: 'nba-scores', wnba: 'wnba-scores',
};

const nowISO = () => new Date().toISOString();
const espnGame = (state) => ({ date: nowISO(), state });
const mlbGame = (state) => ({ officialDate: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10), state });

function home({ tab, currentSport = 'mlb', games = {}, offseason = {} } = {}) {
    const nav = [];
    const btn = { textContent: 'All scores →', dataset: {} };
    const norm = g => ({ status: g.state });
    const ctx = {
        AppState: { _homeSportTab: tab, currentSport, currentView: 'home', _sportUI: 'home', _homeGames: games.mlb },
        navigateTo: v => nav.push(v),
        Scorebug: {
            normalizeMLBGame: norm, normalizeNFLGame: norm, normalizeNCAAFGame: norm,
            normalizeNCAABGame: norm, normalizeNBAGame: norm, normalizeWNBAGame: norm,
        },
        MLBSeason: { phase: () => (offseason.mlb ? 'offseason' : 'regular') },
        document: { getElementById: id => (id === 'homeAllScores' ? btn : null) },
    };
    for (const sp of ['nfl', 'ncaaf', 'ncaab', 'nba', 'wnba']) {
        ctx[`_${sp}IsOffseason`] = () => !!offseason[sp];
        if (games[sp]) ctx.AppState[sp + 'Games'] = games[sp];
    }
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(`${SCORES_VIEW_SRC}\n${HOME_SRC}\nthis._SPORT_SCORES_VIEW=_SPORT_SCORES_VIEW;`, ctx);
    return { ctx, nav, btn };
}

test('Home "All scores" opens the active tab\'s scores page, for every tab', () => {
    for (const [tab, view] of Object.entries(TAB_ROUTES)) {
        // currentSport deliberately disagrees with the tab: the last sport visited must not leak in.
        const h = home({ tab, currentSport: tab === 'mlb' ? 'nfl' : 'mlb' });
        vm.runInContext('_homeGoScores()', h.ctx);
        assert.deepEqual(h.nav, [view], `tab ${tab}`);
    }
});

test('the tab is read at click time, not when the page was built', () => {
    const h = home({ tab: 'all', games: { mlb: [mlbGame('upcoming')] } });
    h.ctx.AppState._homeSportTab = 'nfl';
    vm.runInContext('_homeGoScores()', h.ctx);
    assert.deepEqual(h.nav, ['nfl-games']);
});

test('the link names the sport it opens', () => {
    for (const [tab, view] of Object.entries(TAB_ROUTES)) {
        const h = home({ tab });
        vm.runInContext('_syncHomeScoresLink()', h.ctx);
        assert.equal(h.btn.dataset.view, view, tab);
        assert.equal(h.btn.textContent, `All ${tab.toUpperCase()} scores →`, tab);
    }
});

test('All: the sport with the most live games wins', () => {
    const h = home({ tab: 'all', games: {
        mlb: [mlbGame('upcoming'), mlbGame('upcoming'), mlbGame('upcoming')],
        nfl: [espnGame('live')],
        nba: [espnGame('final'), espnGame('final')],
    } });
    vm.runInContext('_homeGoScores()', h.ctx);
    assert.deepEqual(h.nav, ['nfl-games']);
});

test('All: nothing live -> most games still to play today', () => {
    const h = home({ tab: 'all', games: {
        nfl: [espnGame('upcoming')],
        nba: [espnGame('upcoming'), espnGame('upcoming'), espnGame('final')],
    } });
    vm.runInContext('_homeGoScores()', h.ctx);
    assert.deepEqual(h.nav, ['nba-scores']);
});

test('All: an upcoming game on another day does not count', () => {
    const tomorrow = new Date(Date.now() + 36 * 3600e3).toISOString();
    const h = home({ tab: 'all', games: {
        nfl: [{ date: tomorrow, state: 'upcoming' }, { date: tomorrow, state: 'upcoming' }],
        ncaab: [espnGame('upcoming')],
    } });
    vm.runInContext('_homeGoScores()', h.ctx);
    assert.deepEqual(h.nav, ['ncaab-scores']);
});

test('All with no games loaded: first in-season sport, never an offseason MLB page', () => {
    const h = home({ tab: 'all', offseason: { mlb: true, wnba: true } });
    vm.runInContext('_homeGoScores()', h.ctx);
    assert.deepEqual(h.nav, ['nfl-games']);
});

test('ticker SCORES on Home follows the Home tab, not the last sport visited', () => {
    for (const [tab, view] of Object.entries(TAB_ROUTES)) {
        const h = home({ tab, currentSport: tab === 'mlb' ? 'nfl' : 'mlb' });
        let onClick = null;
        h.ctx.document.getElementById = id => (id === 'tickerScoresBtn' ? { addEventListener: (t, f) => { onClick = f; } } : null);
        vm.runInContext(TICKER_SRC, h.ctx);
        onClick();
        assert.deepEqual(h.nav, [view], `tab ${tab}`);
    }
});

test('ticker SCORES off Home follows the current sport', () => {
    const h = home({ tab: 'mlb', currentSport: 'ncaab' });
    h.ctx.AppState.currentView = 'ncaab-standings';
    let onClick = null;
    h.ctx.document.getElementById = () => ({ addEventListener: (t, f) => { onClick = f; } });
    vm.runInContext(TICKER_SRC, h.ctx);
    onClick();
    assert.deepEqual(h.nav, ['ncaab-scores']);
});

test('the ticker SCORES button is not also bound by the generic nav-tab loop', () => {
    const loop = extract(NAV, /document\.querySelectorAll\('\.nav-tab'\)\.forEach\(tab => \{[\s\S]*?\}\);/, 'nav-tab binding loop');
    assert.match(loop, /tickerScoresBtn/);
});

test('Home\'s Today\'s Games header hardcodes no sport view', () => {
    const tpl = extract(APP, /<div class="home-today home-zone" id="homeTodayGames">[\s\S]*?<\/div>/, 'homeTodayGames header');
    assert.doesNotMatch(tpl, /navigateTo\('(?:mlb|nfl|ncaaf|ncaab|nba|wnba)-/);
    assert.match(tpl, /_homeGoScores\(\)/);
});

// navigateTo() into a sport view switches the chrome to that sport.
function chrome(state) {
    const calls = [];
    const ctx = {
        AppState: { ...state },
        _applySportUI: sp => { calls.push(['ui', sp]); ctx.AppState._sportUI = sp; },
        _seedSportTicker: sp => calls.push(['ticker', sp]),
    };
    vm.createContext(ctx);
    vm.runInContext(CHROME_SRC, ctx);
    return { ctx, calls };
}

test('a sport view opened from Home gets its own sport\'s chrome', () => {
    // currentSport already 'nfl' (visited earlier) but Home's chrome is drawn: the old
    // `if (currentSport !== sp) switchSport(sp)` guard skipped this case.
    const c = chrome({ currentSport: 'nfl', _sportUI: 'home' });
    vm.runInContext("_syncSportChrome('nfl-games')", c.ctx);
    assert.deepEqual(c.calls, [['ui', 'nfl']]);
    assert.equal(c.ctx.AppState.currentSport, 'nfl');

    const d = chrome({ currentSport: 'mlb', _sportUI: 'home' });
    vm.runInContext("_syncSportChrome('ncaaf-game-401')", d.ctx);
    assert.deepEqual(d.calls, [['ui', 'ncaaf'], ['ticker', 'ncaaf']]);
    assert.equal(d.ctx.AppState.currentSport, 'ncaaf');
});

test('chrome sync is a no-op inside a sport and on shared views', () => {
    for (const view of ['nfl-standings', 'home', 'news', 'account', 'static-page']) {
        const c = chrome({ currentSport: 'nfl', _sportUI: 'nfl' });
        vm.runInContext(`_syncSportChrome(${JSON.stringify(view)})`, c.ctx);
        assert.deepEqual(c.calls, [], view);
    }
});

test('navigateTo syncs the sport chrome before it renders', () => {
    const body = fn(NAV, 'navigateTo');
    const sync = body.indexOf('_syncSportChrome(view)');
    assert.ok(sync > 0, 'navigateTo must call _syncSportChrome(view)');
    assert.ok(sync < body.indexOf('renderCurrentView(view)'));
});

test('every sport landing page\'s "All scores" opens its own sport', () => {
    const landings = {
        mlb: '_loadMLBLandingGames', ncaab: '_loadNCAABLandingGames',
        wnba: '_loadWNBALandingGames', nba: '_loadNBALandingGames',
    };
    for (const [sport, name] of Object.entries(landings)) {
        const m = /navigateTo\('([a-z-]+)'\)">All scores/.exec(fn(APP, name));
        assert.ok(m, name);
        assert.equal(m[1], TAB_ROUTES[sport], name);
    }
    const football = fn(APP, '_loadFootballLandingData');
    assert.match(football, /navigateTo\('\$\{scoresView\}'\)">All scores/);
    const decl = extract(football, /const scoresView = [^;]+;/, 'scoresView');
    for (const sport of ['nfl', 'ncaaf']) {
        assert.equal(vm.runInNewContext(`${decl} scoresView`, { sport }), TAB_ROUTES[sport], sport);
    }
});
