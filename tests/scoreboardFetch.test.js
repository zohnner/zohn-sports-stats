// ============================================================
// Scoreboard fetch — every sport's live poll must be able to reach the
// network. D-170 found NFL's 60s poll reading a 5-minute ApiCache entry
// 4 ticks out of 5; NCAAF/NCAAB/WNBA/NBA share the identical fetch helper
// shape, so the same { fresh } contract is asserted for all five here.
// Run: node --test tests/scoreboardFetch.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SPORTS = [
    ['nfl', 'fetchNFLScoreboard'],
    ['ncaaf', 'fetchNCAAFScoreboard'],
    ['ncaab', 'fetchNCAABScoreboard'],
    ['wnba', 'fetchWNBAScoreboard'],
    ['nba', 'fetchNBAScoreboard'],
];

function load(file) {
    const noop = () => {};
    const storage = () => ({ getItem: () => null, setItem: noop, removeItem: noop });
    const cache = new Map();
    const net = { calls: 0, urls: [] };
    const ctx = {
        console, Math, Date, JSON, Map, Set, Array, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, Promise,
        sessionStorage: storage(), localStorage: storage(),
        Logger: { info: noop, warn: noop, debug: noop, error: noop },
        location: { origin: 'https://sportstrata.test' },
        ApiCache: {
            TTL: { SHORT: 300000, MEDIUM: 1800000, LONG: 3600000, DAILY: 43200000 },
            get: (k) => cache.get(k) || null,
            set: (k, v) => { cache.set(k, v); },
            getTimestamp: (k) => (cache.has(k) ? CACHE_TS : null),
        },
        fetch: async (u) => {
            net.calls++; net.urls.push(String(u));
            return { ok: true, json: async () => ({ season: { type: 2, year: 2026 }, events: [] }) };
        },
    };
    // config.js (not loaded here) owns the ESPN direct fallback; the proxy
    // always succeeds in this sandbox, so a passthrough is the same behavior.
    ctx._espnFetch = (u, init) => ctx.fetch(u, init);
    // Also config.js's (D-192): records when each path's data was fetched.
    net.noted = [];
    ctx.noteFetched = (key, ts) => { net.noted.push([key, ts]); };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    // nfl.js registers with the team-page shell at load, as in the real script chain.
    if (file === 'nfl') vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'teamPage.js'), 'utf8'), ctx, { filename: 'teamPage.js' });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', `${file}.js`), 'utf8'), ctx, { filename: `${file}.js` });
    return { ctx, net };
}

const CACHE_TS = 1_700_000_000_000;

for (const [file, fn] of SPORTS) {
    test(`${file}: records fetch time — now on a network fetch, the cache's write time on a hit`, async () => {
        const { ctx, net } = load(file);
        const before = Date.now();
        await ctx[fn]();
        await ctx[fn]();
        assert.equal(net.noted.length, 2);
        assert.equal(net.noted[0][0], `${file}/scoreboard`);
        assert.ok(net.noted[0][1] >= before, 'network fetch records the current time');
        assert.deepEqual(net.noted[1], [`${file}/scoreboard`, CACHE_TS], 'a cache hit is not "just now"');
    });

    test(`${file}: default scoreboard fetch is served from cache on the second call`, async () => {
        const { ctx, net } = load(file);
        await ctx[fn]();
        await ctx[fn]();
        assert.equal(net.calls, 1);
    });

    test(`${file}: fresh scoreboard fetch bypasses the cache every time`, async () => {
        const { ctx, net } = load(file);
        await ctx[fn]({ fresh: true });
        await ctx[fn]({ fresh: true });
        assert.equal(net.calls, 2);
    });

    test(`${file}: fresh fetch still refreshes the cache for everyone else`, async () => {
        const { ctx, net } = load(file);
        await ctx[fn]({ fresh: true });
        await ctx[fn]();
        assert.equal(net.calls, 1);
    });

    test(`${file}: fresh is never sent upstream as a query param`, async () => {
        const { ctx, net } = load(file);
        await ctx[fn]({ fresh: true });
        assert.doesNotMatch(net.urls[0], /fresh/);
    });
}

// ── Offseason leftovers (2026-11-29) ─────────────────────────
// Out of season, ESPN's undated basketball /scoreboard keeps serving the
// league's last game day: the WNBA board read day 2026-10-31 with one
// final (Atlanta 63, Golden State 68) a month later, and home showed it.

function realStaleCheck() {
    const noop = () => {};
    const inert = new Proxy(function () {}, { get: () => inert, apply: () => inert });
    const ctx = {
        URL, URLSearchParams, Intl, Date, setTimeout, clearTimeout, console,
        location: { origin: 'https://sportstrata.test', href: 'https://sportstrata.test/' },
        Logger: { warn: noop, info: noop, debug: noop, error: noop },
        document: inert, navigator: {}, localStorage: { getItem: () => null, setItem: noop },
    };
    ctx.window = ctx; ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(`${fs.readFileSync(path.join(__dirname, '..', 'js', 'config.js'), 'utf8')}\n;globalThis.__stale = _espnBoardIsStale;`, ctx, { filename: 'config.js' });
    return ctx.__stale;
}

const etDay = (offsetDays = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() + offsetDays * 864e5));

const leftoverBoard = day => ({
    day: { date: day }, season: { type: 3, year: 2026 },
    events: [{
        id: '401820999', name: 'Atlanta Dream at Golden State Valkyries', date: '2026-11-01T00:00Z',
        competitions: [{
            status: { type: { name: 'STATUS_FINAL', state: 'post', shortDetail: 'Final' } },
            competitors: [
                { homeAway: 'home', score: '68', winner: true, team: { abbreviation: 'GS', displayName: 'Golden State Valkyries' } },
                { homeAway: 'away', score: '63', winner: false, team: { abbreviation: 'ATL', displayName: 'Atlanta Dream' } },
            ],
        }],
    }],
});

function loadWithBoard(file, board) {
    const { ctx, net } = load(file);
    ctx._espnBoardIsStale = realStaleCheck();
    ctx.fetch = async (u) => { net.calls++; net.urls.push(String(u)); return { ok: true, json: async () => board }; };
    return { ctx, net };
}

test('_espnBoardIsStale: today and yesterday (Eastern) are current, older is stale, no day is never stale', () => {
    const stale = realStaleCheck();
    const at = Date.parse('2026-11-29T15:00:00Z');
    assert.equal(stale({ day: { date: '2026-11-29' } }, at), false);
    assert.equal(stale({ day: { date: '2026-11-28' } }, at), false);
    assert.equal(stale({ day: { date: '2026-10-31' } }, at), true);
    assert.equal(stale({ week: { number: 12 } }, at), false, 'football boards carry no day');
    // 03:30 UTC Nov 30 is still Nov 29 in New York: last night's board is current.
    assert.equal(stale({ day: { date: '2026-11-28' } }, Date.parse('2026-11-30T03:30:00Z')), false);
});

for (const [file, fn] of SPORTS.filter(([f]) => ['wnba', 'nba', 'ncaab'].includes(f))) {
    test(`planted fault: ${file} offseason board with a month-old final shows no games`, async () => {
        const { ctx } = loadWithBoard(file, leftoverBoard('2026-10-31'));
        assert.equal((await ctx[fn]()).length, 0);
    });

    test(`${file}: today's board still returns its games`, async () => {
        const { ctx } = loadWithBoard(file, leftoverBoard(etDay(0)));
        assert.equal((await ctx[fn]()).length, 1);
    });
}

test('ncaab: an explicit date is a past day asked for on purpose, never filtered', async () => {
    const { ctx } = loadWithBoard('ncaab', leftoverBoard('2026-03-15'));
    assert.equal((await ctx.fetchNCAABScoreboard({ dates: '20260315' })).length, 1);
});
