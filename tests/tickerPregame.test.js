// The basketball tickers on a day whose games have not started yet.
// Before this, NBA and WNBA counted only live/final games, so from midnight to
// the first tip their pages showed skeleton pills in the ticker (seen on
// /nba, /nba/team/*, NBA story pages, 2026-12-02 6:40 PM ET).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');

function loadScorebug() {
    const ctx = { console, Date, Math, JSON, String, Number, _escHtml: v => String(v == null ? '' : v), _iconSvg: () => '' };
    vm.createContext(ctx);
    vm.runInContext(read('scorebug.js'), ctx);
    return ctx.Scorebug;
}

// 2026-12-02 6:40 PM EST.
const NOW = Date.parse('2026-12-02T23:40:00Z');
const g = (id, date, extra = {}) => ({ id, date, isLive: false, isFinal: false, homeTeam: { score: 0 }, awayTeam: { score: 0 }, ...extra });

test('tickerGames keeps today\'s pregame games, in Eastern time', () => {
    const S = loadScorebug();
    const games = [
        g('tonight', '2026-12-03T00:00:00Z'),            // 7:00 PM EST Dec 2
        g('late', '2026-12-03T04:30:00Z'),               // 11:30 PM EST Dec 2; a fixed UTC-4 called this Dec 3
        g('tomorrow', '2026-12-03T17:00:00Z'),           // Dec 3
        g('lastNight', '2026-12-02T03:00:00Z', { isFinal: true }),
        g('undated', null),
    ];
    assert.deepEqual(S.tickerGames(games, NOW).map(x => x.id), ['tonight', 'late', 'lastNight']);
});

test('tickerGames keeps live and scored games whatever their date', () => {
    const S = loadScorebug();
    const games = [g('live', '2026-12-01T00:00:00Z', { isLive: true }), g('scored', null, { homeTeam: { score: 3 } })];
    assert.deepEqual(S.tickerGames(games, NOW).map(x => x.id), ['live', 'scored']);
    assert.equal(S.tickerGames(null, NOW).length, 0);
});

// Runs each sport's real ticker function with a stub DOM.
function runTicker(file, fn, games, extra = {}) {
    const src = read(file);
    const start = src.indexOf(`function ${fn}(`);
    assert.ok(start >= 0, `${fn} not found in ${file}`);
    const body = src.slice(start, src.indexOf('\n}\n', start) + 2);
    const Scorebug = loadScorebug();
    const realTickerGames = Scorebug.tickerGames;
    const filled = [];
    const ticker = { innerHTML: 'SKELETON', classList: { add() {}, remove() {} } };
    const ctx = {
        console, Date, Math, JSON, String, Number,
        document: { getElementById: id => (id === 'scoreTicker' ? ticker : null) },
        Scorebug: {
            ...Scorebug,
            tickerGames: gs => realTickerGames(gs, NOW),
            renderTickerItem: m => `<i>${m.id}</i>`,
            fillTicker: (_t, html) => filled.push(html),
            normalizeNBAGame: x => x, normalizeWNBAGame: x => x, normalizeNCAABGame: x => x,
        },
        _nbaIsOffseason: () => false, _wnbaIsOffseason: () => true, _ncaabIsOffseason: () => false,
        ...extra,
    };
    vm.createContext(ctx);
    vm.runInContext(`${body}\n${fn}(${JSON.stringify(games)});`, ctx);
    return { filled, ticker };
}

for (const [file, fn] of [['nba.js', 'updateNBATicker'], ['wnba.js', 'updateWNBATicker'], ['ncaab.js', 'updateNCAABTicker']]) {
    test(`${fn} fills the ticker when every game today is still pregame`, () => {
        const { filled, ticker } = runTicker(file, fn, [g('a', '2026-12-03T00:00:00Z'), g('b', '2026-12-03T01:30:00Z')]);
        assert.equal(filled.length, 1, 'ticker left as it was');
        assert.match(filled[0], /<i>a<\/i><i>b<\/i>/);
        assert.equal(ticker.innerHTML, 'SKELETON');
    });

    test(`${fn} replaces the skeleton with an idle line when there are no games`, () => {
        const { filled, ticker } = runTicker(file, fn, [g('tomorrow', '2026-12-03T17:00:00Z')]);
        assert.equal(filled.length, 0);
        assert.match(ticker.innerHTML, /^<div class="ticker__item">No /);
    });
}
