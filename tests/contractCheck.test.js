// ============================================================
// Upstream contract monitor (tools/contract-*.cjs).
// Run: node --test tests/contractCheck.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../tools/contract-lib.cjs');

test('parsePath accepts keys, fixed indexes and [] steps', () => {
    assert.deepEqual(lib.parsePath('events[].competitions[0].id'), [
        { key: 'events' }, { each: true }, { key: 'competitions' }, { index: 0 }, { key: 'id' },
    ]);
});

test('parsePath rejects malformed paths with ContractError', () => {
    for (const bad of ['', 'a..b', 'a[x]', '.a', 'a.', '[0]', 'a[0', 5]) {
        assert.throws(() => lib.parsePath(bad), lib.ContractError, String(bad));
    }
});

test('checkPath passes when every element has the value', () => {
    const data = { events: [{ status: { state: 'post' } }, { status: { state: 'in' } }] };
    assert.deepEqual(lib.checkPath(data, 'events[].status.state'), []);
});

test('checkPath reports each missing location', () => {
    const data = { events: [{ status: { state: 'post' } }, { status: {} }, {}] };
    assert.deepEqual(lib.checkPath(data, 'events[].status.state'), [
        'events[1].status.state', 'events[2].status',
    ]);
});

test('checkPath treats null as missing but 0, false and "" as present', () => {
    assert.deepEqual(lib.checkPath({ a: 0, b: false, c: '' }, 'a'), []);
    assert.deepEqual(lib.checkPath({ a: 0, b: false, c: '' }, 'b'), []);
    assert.deepEqual(lib.checkPath({ a: 0, b: false, c: '' }, 'c'), []);
    assert.deepEqual(lib.checkPath({ a: null }, 'a'), ['a']);
});

test('checkPath passes vacuously on an empty [] step', () => {
    assert.deepEqual(lib.checkPath({ events: [] }, 'events[].id'), []);
});

test('checkPath flags a non-array at a [] step', () => {
    assert.deepEqual(lib.checkPath({ events: {} }, 'events[].id'), ['events (not an array)']);
});

test('checkPath follows fixed indexes and reports a missing index', () => {
    assert.deepEqual(lib.checkPath({ c: [{ id: 1 }] }, 'c[0].id'), []);
    assert.deepEqual(lib.checkPath({ c: [] }, 'c[0].id'), ['c[0]']);
});

test('getAt resolves keys and indexes, rejects []', () => {
    assert.equal(lib.getAt({ d: [{ g: [1, 2] }] }, 'd[0].g').length, 2);
    assert.equal(lib.getAt({}, 'd[0].g'), undefined);
    assert.throws(() => lib.getAt({}, 'd[].g'), lib.ContractError);
});

test('deepCollect gathers every array under a key at any depth', () => {
    const tree = { children: [
        { standings: { entries: [1, 2] } },
        { children: [{ standings: { entries: [3] } }, { standings: { entries: [4, 5] } }] },
    ] };
    assert.deepEqual(lib.deepCollect(tree, 'entries'), [1, 2, 3, 4, 5]);
});

test('minCount enforces the floor only on a full slate when fullSlateOnly', () => {
    const inv = lib.minCount('events', 8, { fullSlateOnly: true });
    const three = { events: [1, 2, 3] };
    assert.match(inv.check(three, { fullSlate: true }), /has 3, expected >= 8/);
    assert.equal(inv.check(three, { fullSlate: false }), null);
    assert.match(inv.check({ events: [] }, { fullSlate: false }), /has 0, expected >= 1/);
    assert.match(inv.check({}, {}), /not an array/);
    assert.equal(inv.severity, 'fail');
});

test('minCount rejects [] paths at definition time', () => {
    assert.throws(() => lib.minCount('events[].id', 1), lib.ContractError);
});

test('exactCount', () => {
    const inv = lib.exactCount('boxscore.teams', 2);
    assert.equal(inv.check({ boxscore: { teams: [1, 2] } }, {}), null);
    assert.match(inv.check({ boxscore: { teams: [1] } }, {}), /has 1, expected exactly 2/);
});

test('deepCount min, exact, and per-element path', () => {
    const tree = { children: [{ standings: { entries: [{ team: { abbreviation: 'BUF' } }, { team: {} }] } }] };
    assert.equal(lib.deepCount('entries', 2).check(tree, {}), null);
    assert.match(lib.deepCount('entries', 3).check(tree, {}), /found 2 "entries", expected >= 3/);
    assert.match(lib.deepCount('entries', 1, { exact: true }).check(tree, {}), /expected exactly 1/);
    assert.match(lib.deepCount('entries', 2, { each: 'team.abbreviation' }).check(tree, {}),
        /1 of 2 "entries" missing team.abbreviation/);
});

test('numeric accepts numbers and numeric strings, rejects the rest', () => {
    const inv = lib.numeric('c[].score');
    assert.equal(inv.check({ c: [{ score: 3 }, { score: '14' }, { score: 0 }] }, {}), null);
    assert.match(inv.check({ c: [{ score: 'N/A' }, { score: '' }] }, {}), /2 non-numeric/);
});

test('eachNonEmpty', () => {
    const inv = lib.eachNonEmpty('categories[].leaders');
    assert.equal(inv.check({ categories: [{ leaders: [1] }, { leaders: [1, 2] }] }, {}), null);
    assert.match(inv.check({ categories: [{ leaders: [] }, {}] }, {}), /2 empty or missing/);
});

test('predicate wraps a custom check and carries severity', () => {
    const inv = lib.predicate('is array', d => (Array.isArray(d) ? null : 'not an array'), { severity: 'warn' });
    assert.equal(inv.check([], {}), null);
    assert.equal(inv.check({}, {}), 'not an array');
    assert.equal(inv.severity, 'warn');
    assert.equal(inv.name, 'is array');
});

test('readEspnScoreboard reads finals and season from events', () => {
    const json = { events: [
        { id: '1', season: { year: 2026, type: 2 }, status: { type: { state: 'post' } } },
        { id: '2', season: { year: 2026, type: 2 }, status: { type: { state: 'pre' } } },
    ] };
    assert.deepEqual(lib.readEspnScoreboard(json), { finalIds: ['1'], season: 2026, regularSeason: true, week: undefined, lastRegularWeek: undefined });
    assert.deepEqual(lib.readEspnScoreboard({}), { finalIds: [], season: undefined, regularSeason: false, week: undefined, lastRegularWeek: undefined });
});

test('readEspnScoreboard reads week.number', () => {
    const json = { week: { number: 15 }, events: [
        { id: '1', season: { year: 2026, type: 2 }, status: { type: { state: 'post' } } },
    ] };
    assert.equal(lib.readEspnScoreboard(json).week, 15);
});

test('readEspnScoreboard reads lastRegularWeek from the calendar\'s Regular Season entry', () => {
    const json = {
        week: { number: 4 },
        leagues: [{ calendar: [
            { label: 'Preseason', value: '1', entries: [{ label: 'Week 1', value: '1' }] },
            { label: 'Regular Season', value: '2', entries: Array.from({ length: 15 }, (_, i) => ({ label: `Week ${i + 1}`, value: String(i + 1) })) },
            { label: 'Postseason', value: '3', entries: [{ label: 'Bowls', value: '1' }, { label: 'CFP', value: '2' }] },
        ] }],
        events: [{ id: '1', season: { year: 2026, type: 2 }, status: { type: { state: 'post' } } }],
    };
    assert.equal(lib.readEspnScoreboard(json).lastRegularWeek, 15);
    assert.equal(lib.readEspnScoreboard({}).lastRegularWeek, undefined);
});

test('readMlbSchedule reads finals, season and regular-season flag', () => {
    const json = { dates: [{ games: [
        { gamePk: 9, season: '2026', gameType: 'R', status: { abstractGameState: 'Final' } },
        { gamePk: 8, season: '2026', gameType: 'R', status: { abstractGameState: 'Preview' } },
    ] }] };
    assert.deepEqual(lib.readMlbSchedule(json), { finalIds: [9], season: 2026, regularSeason: true, week: undefined, lastRegularWeek: undefined });
    const post = { dates: [{ games: [{ gamePk: 1, season: '2026', gameType: 'F', status: { abstractGameState: 'Final' } }] }] };
    assert.equal(lib.readMlbSchedule(post).regularSeason, false);
    assert.deepEqual(lib.readMlbSchedule({ dates: [] }), { finalIds: [], season: undefined, regularSeason: false, week: undefined, lastRegularWeek: undefined });
});

const check = require('../tools/contract-check.cjs');

const stubFetch = map => async path => {
    const hit = map[path];
    if (hit === undefined) return { ok: false, status: 404, contentType: 'application/json', json: null, bodySnippet: 'not stubbed' };
    if (typeof hit === 'string') return { ok: true, status: 200, contentType: 'text/html', json: null, bodySnippet: hit.slice(0, 200) };
    return { ok: true, status: 200, contentType: 'application/json', json: hit, bodySnippet: '' };
};
const sb = (ids, state = 'post', type = 2) => ({
    events: ids.map(id => ({ id, season: { year: 2026, type }, status: { type: { state } } })),
});
const TUE = new Date('2026-09-29T11:00:00Z');
const nflLike = extra => ({
    sport: 'nfl',
    gameDay: 0,
    probe: { route: d => `/sb?d=${d.yyyymmdd}`, read: lib.readEspnScoreboard },
    contracts: [],
    ...extra,
});
const allDates = value => {
    const all = {};
    for (let n = 1; n <= 10; n++) all[`/sb?d=${check.dateBack(TUE, n).yyyymmdd}`] = value;
    return all;
};

test('dateBack walks back in UTC and formats both date styles', () => {
    assert.deepEqual(check.dateBack(TUE, 2), { iso: '2026-09-27', yyyymmdd: '20260927', dow: 0 });
    assert.deepEqual(check.dateBack(new Date('2026-03-01T01:00:00Z'), 1), { iso: '2026-02-28', yyyymmdd: '20260228', dow: 6 });
});

test('resolveProbe prefers the most recent game day over a nearer off-day final', async () => {
    const fetchJson = stubFetch({ '/sb?d=20260928': sb(['mnf']), '/sb?d=20260927': sb(['a', 'b']) });
    const p = await check.resolveProbe(nflLike(), fetchJson, TUE);
    assert.equal(p.date.iso, '2026-09-27');
    assert.deepEqual(p.finalIds, ['a', 'b']);
    assert.equal(p.isGameDay, true);
    assert.equal(p.regularSeason, true);
});

test('resolveProbe falls back to the nearest final when no game day has one', async () => {
    const all = allDates(sb([]));
    all['/sb?d=20260928'] = sb(['mnf']);
    const p = await check.resolveProbe(nflLike(), stubFetch(all), TUE);
    assert.equal(p.date.iso, '2026-09-28');
    assert.equal(p.isGameDay, false);
});

test('resolveProbe reports offseason when reachable but no finals in 10 days', async () => {
    assert.deepEqual(await check.resolveProbe(nflLike(), stubFetch(allDates(sb([]))), TUE), { offseason: true });
});

test('resolveProbe reports unreachable when every date is HTML or an error', async () => {
    const all = allDates('<html>blocked</html>');
    assert.deepEqual(await check.resolveProbe(nflLike(), stubFetch(all), TUE), { unreachable: true });
});

test('runContract: pass, missing path, HTML block, HTTP error', async () => {
    const c = { id: 'x', route: () => '/x', paths: ['events[].id'], invariants: [lib.minCount('events', 1)] };
    let r = await check.runContract(c, {}, stubFetch({ '/x': { events: [{ id: 1 }] } }));
    assert.equal(r.status, 'pass');
    r = await check.runContract(c, {}, stubFetch({ '/x': { events: [{}] } }));
    assert.equal(r.status, 'fail');
    assert.match(r.failures[0], /missing events\[\]\.id at 1 location\(s\), e\.g\. events\[0\]\.id/);
    r = await check.runContract(c, {}, stubFetch({ '/x': '<!DOCTYPE html><title>Access Denied</title>' }));
    assert.equal(r.status, 'fail');
    assert.match(r.failures[0], /likely WAF block/);
    r = await check.runContract(c, {}, stubFetch({}));
    assert.match(r.failures[0], /^HTTP 404/);
});

test('runContract: non-2xx HTML body is reported as a likely WAF block', async () => {
    const c = { id: 'x', route: () => '/x', paths: [], invariants: [] };
    const waf = async () => ({ ok: false, status: 403, contentType: 'application/json; charset=utf-8', json: null,
        bodySnippet: '<!DOCTYPE html><title>Access Denied</title>' });
    const r = await check.runContract(c, {}, waf);
    assert.equal(r.status, 'fail');
    assert.match(r.failures[0], /^HTTP 403: upstream returned HTML \(likely WAF block\)/);
});

test('runContract: warn-severity and offseason invariant failures become warnings', async () => {
    const c = { id: 'x', route: () => '/x', paths: [], invariants: [
        lib.minCount('events', 5, { severity: 'warn' }),
    ] };
    let r = await check.runContract(c, {}, stubFetch({ '/x': { events: [] } }));
    assert.equal(r.status, 'warn');
    const c2 = { id: 'y', route: () => '/y', paths: [], invariants: [lib.exactCount('teams', 32)] };
    r = await check.runContract(c2, { offseason: true }, stubFetch({ '/y': { teams: [] } }));
    assert.equal(r.status, 'warn');
});

test('runContract: F3/F4 — a predicate failure still fails in the offseason (only count invariants downgrade)', async () => {
    const c = { id: 'z', route: () => '/z', paths: [], invariants: [lib.predicate('always fails', () => 'nope')] };
    const r = await check.runContract(c, { offseason: true }, stubFetch({ '/z': {} }));
    assert.equal(r.status, 'fail');
    assert.deepEqual(r.warnings, []);
    assert.match(r.failures[0], /always fails: nope/);
});

test('runContract: F4 — ctx.regularSeason false downgrades count failures but not predicate failures', async () => {
    const c = { id: 'w', route: () => '/w', paths: [], invariants: [
        lib.exactCount('teams', 32),
        lib.predicate('always fails', () => 'nope'),
    ] };
    const r = await check.runContract(c, { offseason: false, regularSeason: false }, stubFetch({ '/w': { teams: [] } }));
    assert.match(r.warnings[0], /exactCount/);
    assert.match(r.failures[0], /always fails: nope/);
    assert.equal(r.status, 'fail');
});

test('runSport: offseason skips probe/final contracts, omits season on the rest, and downgrades count failures', async () => {
    const all = allDates(sb([]));
    all['/standings'] = { teams: [] };
    const sport = nflLike({ contracts: [
        { id: 'nfl-scoreboard', needs: 'probe', route: c => `/sb?d=${c.yyyymmdd}`, paths: [], invariants: [] },
        { id: 'nfl-standings', route: c => c.season == null ? '/standings' : `/standings?season=${c.season}`, paths: [], invariants: [lib.exactCount('teams', 32)] },
    ] });
    const out = await check.runSport(sport, stubFetch(all), TUE);
    assert.deepEqual(out.results.map(r => [r.id, r.status]), [
        ['nfl-probe', 'pass'], ['nfl-scoreboard', 'skip'], ['nfl-standings', 'warn'],
    ]);
    // F2: no guessed season is sent — the route must resolve to the no-season URL, not /standings?season=null.
    assert.equal(out.results[2].url, '/standings');
    assert.match(out.probe, /offseason/);
});

test('runSport: unreachable probe is a single failing result', async () => {
    const out = await check.runSport(nflLike({ contracts: [
        { id: 'nfl-standings', route: () => '/s', paths: [], invariants: [] },
    ] }), stubFetch({}), TUE);
    assert.deepEqual(out.results.map(r => [r.id, r.status]), [['nfl-probe', 'fail']]);
    assert.match(out.results[0].failures[0], /could not establish probe date/);
});

test('runSport: in-season builds ctx with season, finalId and fullSlate', async () => {
    const all = { '/sb?d=20260928': sb([]), '/sb?d=20260927': sb(['g1']), '/sum': {} };
    let seen;
    const sport = nflLike({ contracts: [{ id: 'nfl-summary', needs: 'final',
        route: c => { seen = c; return '/sum'; }, paths: [], invariants: [] }] });
    await check.runSport(sport, stubFetch(all), TUE);
    assert.equal(seen.finalId, 'g1');
    assert.equal(seen.season, 2026);
    assert.equal(seen.fullSlate, true);
    assert.equal(seen.yyyymmdd, '20260927');
});

const calWithWeeks = n => ({ leagues: [{ calendar: [{ value: '2', entries: Array.from({ length: n }, (_, i) => ({ value: String(i + 1) })) }] }] });

test('runSport: fullSlate true at week 13 / false at week 14 when lastRegularWeek is 15 (F1: data-driven championship-week gate)', async () => {
    const fullSlateWeeks = { from: 2, lastMinus: 2 };
    let seen;
    const sportAt = week => nflLike({ fullSlateWeeks, contracts: [{ id: 'nfl-summary', needs: 'final',
        route: c => { seen = c; return '/sum'; }, paths: [], invariants: [] }] });

    let all = { '/sb?d=20260928': sb([]), '/sb?d=20260927': { week: { number: 13 }, ...calWithWeeks(15), ...sb(['g1']) }, '/sum': {} };
    await check.runSport(sportAt(13), stubFetch(all), TUE);
    assert.equal(seen.fullSlate, true);

    all = { '/sb?d=20260928': sb([]), '/sb?d=20260927': { week: { number: 14 }, ...calWithWeeks(15), ...sb(['g1']) }, '/sum': {} };
    await check.runSport(sportAt(14), stubFetch(all), TUE);
    assert.equal(seen.fullSlate, false);
});

test('runSport: full-slate floor disables (fullSlate false, probe warns) when ESPN week/calendar is missing', async () => {
    const all = { '/sb?d=20260928': sb([]), '/sb?d=20260927': sb(['g1']), '/sum': {} };
    const sport = nflLike({ fullSlateWeeks: { from: 2, lastMinus: 2 }, contracts: [{ id: 'nfl-summary', needs: 'final',
        route: () => '/sum', paths: [], invariants: [] }] });
    const out = await check.runSport(sport, stubFetch(all), TUE);
    assert.equal(out.results[0].status, 'warn');
    assert.match(out.results[0].warnings[0], /full-slate floor disabled: ESPN week\/calendar missing \(week=undefined, lastRegularWeek=undefined\)/);
});

test('validateSports throws on a malformed contract path', () => {
    assert.throws(() => check.validateSports([nflLike({ contracts: [
        { id: 'bad', route: () => '/', paths: ['a..b'], invariants: [] },
    ] })]), lib.ContractError);
});

test('exitCodeFor: fail beats warn beats pass; skip is neutral', () => {
    const rep = statuses => [{ results: statuses.map(status => ({ status })) }];
    assert.equal(check.exitCodeFor(rep(['pass', 'skip'])), 0);
    assert.equal(check.exitCodeFor(rep(['pass', 'warn'])), 1);
    assert.equal(check.exitCodeFor(rep(['warn', 'fail'])), 2);
});

test('shipped contract files load, validate, and use unique ids', () => {
    const sports = require('../tools/contract-coverage.cjs').loadSports();
    check.validateSports(sports);
    const ids = sports.flatMap(s => s.contracts.map(c => c.id));
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.length >= 39);
    for (const s of sports) for (const c of s.contracts) assert.ok(c.mirrors, `${c.id} needs a mirrors note`);
});

const issues = require('../tools/contract-issues.cjs');

const report = results => ({
    generatedAt: '2026-09-29T11:00:05.000Z',
    base: 'https://sportstrata.cc',
    exitCode: 2,
    sports: [{ sport: 'nfl', probe: 'x', results }],
});
const R = (id, status, failures = []) => ({ id, url: `/api/${id}`, status, failures, warnings: [], notes: [] });

test('planIssueActions creates an issue for a new failure', () => {
    const acts = issues.planIssueActions(report([R('nfl-scoreboard', 'fail', ['missing events[].id'])]), [], 'https://run/1');
    assert.equal(acts.length, 1);
    assert.equal(acts[0].type, 'create');
    assert.equal(acts[0].title, 'contract-drift: nfl-scoreboard');
    assert.match(acts[0].body, /2026-09-29/);
    assert.match(acts[0].body, /- missing events\[\]\.id/);
    assert.match(acts[0].body, /https:\/\/run\/1/);
});

test('planIssueActions comments on an already-open issue instead of duplicating', () => {
    const acts = issues.planIssueActions(report([R('nfl-scoreboard', 'fail', ['x'])]),
        [{ number: 7, title: 'contract-drift: nfl-scoreboard' }], null);
    assert.deepEqual(acts.map(a => [a.type, a.number]), [['comment', 7]]);
});

test('planIssueActions closes an open issue once the route passes or only warns', () => {
    const open = [{ number: 7, title: 'contract-drift: nfl-scoreboard' }, { number: 8, title: 'contract-drift: nfl-probe' }];
    const acts = issues.planIssueActions(report([R('nfl-probe', 'pass'), R('nfl-scoreboard', 'warn')]), open, null);
    assert.deepEqual(acts.map(a => [a.type, a.number]), [['close', 8], ['close', 7]]);
    assert.match(acts[0].body, /Passing again as of 2026-09-29/);
});

test('planIssueActions leaves skipped routes and unrelated issues alone', () => {
    const open = [{ number: 9, title: 'contract-drift: nfl-summary' }, { number: 10, title: 'something else' }];
    assert.deepEqual(issues.planIssueActions(report([R('nfl-summary', 'skip')]), open, null), []);
});

// -- D-176 browser fallback: while ESPN blocks the proxies, check what readers get
const viaFallback = (json, proxyStatus = 403) => async () =>
    ({ ok: true, status: 200, contentType: 'application/json', json, bodySnippet: '', viaDirect: true, proxyStatus });

test('runContract: data served by the browser fallback is checked and warns proxyBlocked', async () => {
    const c = { id: 'x', route: () => '/x', paths: ['events[].id'], invariants: [] };
    const r = await check.runContract(c, {}, viaFallback({ events: [{ id: 1 }] }));
    assert.equal(r.status, 'warn');
    assert.equal(r.proxyBlocked, true);
    assert.match(r.warnings[0], /proxy failed \(HTTP 403\)/);
});

test('runContract: real drift in fallback data still fails', async () => {
    const c = { id: 'x', route: () => '/x', paths: ['events[].id'], invariants: [] };
    const r = await check.runContract(c, {}, viaFallback({ events: [{}] }));
    assert.equal(r.status, 'fail');
});

test('runContract: a standings {ok:false} proxy is described as an upstream error, not HTTP 200', async () => {
    const c = { id: 'x', route: () => '/x', paths: [], invariants: [] };
    const r = await check.runContract(c, {}, viaFallback({}, 200));
    assert.match(r.warnings[0], /upstream error inside a 200/);
});

test('runSport: a probe that only works via the fallback warns and is marked proxyBlocked', async () => {
    const fallback = async p => ({ ...(await stubFetch({ '/sb?d=20260927': sb(['a']) })(p)), viaDirect: true, proxyStatus: 403 });
    const out = await check.runSport(nflLike(), fallback, TUE);
    assert.equal(out.results[0].status, 'warn');
    assert.equal(out.results[0].proxyBlocked, true);
});

test('fetchJsonFrom sends ESPN proxy routes through the fallback and everything else direct', async () => {
    const seen = [];
    const get = async u => { seen.push(['get', u]); return { ok: true }; };
    const espn = async u => { seen.push(['espn', u]); return { ok: true }; };
    const f = check.fetchJsonFrom('https://s', get, espn);
    for (const p of ['/api/nfl?path=/scoreboard', '/api/ncaafstandings?season=2026', '/api/nflstats',
        '/api/nflplayer?name=x&team=GB', '/api/nflathlete?id=1', '/api/nflcareer?id=1', '/api/nflgamelog?id=1', '/api/ncaafgamelog?id=1',
        '/api/sleeper?path=/x', '/api/mlb?url=x', '/api/nflx'])
        await f(p);
    assert.deepEqual(seen.map(s => s[0]), ['espn', 'espn', 'espn', 'espn', 'espn', 'espn', 'espn', 'espn', 'get', 'get', 'get']);
});

test('browserFallbackFrom loads the real js/config.js _espnFetch under Node', () => {
    assert.equal(typeof check.browserFallbackFrom('https://s'), 'function');
});

test('planIssueActions keeps a proxyBlocked route\'s issue open, without a daily comment', () => {
    const blocked = { ...R('nfl-probe', 'warn'), proxyBlocked: true };
    const acts = issues.planIssueActions(report([blocked]), [{ number: 15, title: 'contract-drift: nfl-probe' }], null);
    assert.deepEqual(acts, []);
});

// 2026-11-16: one ESPN 500 on ncaab-leaders-v3 failed the whole Integrity Audit;
// the same URL answered 200 minutes later.
test('runContract: a 5xx gets one retry; a recovered retry passes with a note', async () => {
    const c = { id: 'x', route: () => '/x', paths: ['events[].id'], invariants: [] };
    const seq = (...answers) => { let i = 0; const f = async () => { f.calls++; return answers[Math.min(i++, answers.length - 1)]; }; f.calls = 0; return f; };
    const e500 = { ok: false, status: 500, contentType: 'application/json', json: null, bodySnippet: '{"code":0,"detail":"general error: unknown error"}' };
    const good = { ok: true, status: 200, contentType: 'application/json', json: { events: [{ id: 1 }] }, bodySnippet: '' };

    let f = seq(e500, good);
    let r = await check.runContract(c, {}, f, { retryDelayMs: 0 });
    assert.equal(r.status, 'pass');
    assert.equal(f.calls, 2);
    assert.deepEqual(r.notes, ['first try got HTTP 500; passed on retry']);

    f = seq(e500, e500);
    r = await check.runContract(c, {}, f, { retryDelayMs: 0 });
    assert.equal(r.status, 'fail');
    assert.equal(f.calls, 2);
    assert.match(r.failures[0], /^HTTP 500/);

    f = seq({ ...e500, status: 0, bodySnippet: 'fetch failed' }, good);
    r = await check.runContract(c, {}, f, { retryDelayMs: 0 });
    assert.equal(r.status, 'pass');
    assert.deepEqual(r.notes, ['first try got network error; passed on retry']);
});

test('runContract: a 4xx is not retried', async () => {
    const c = { id: 'x', route: () => '/x', paths: [], invariants: [] };
    let calls = 0;
    const r = await check.runContract(c, {}, async () => { calls++; return { ok: false, status: 404, json: null, bodySnippet: 'nope' }; }, { retryDelayMs: 0 });
    assert.equal(r.status, 'fail');
    assert.equal(calls, 1);
});

// #404: story coverage has its own audit row, so the audit's contracts row
// must not fail a second time for the same uncovered story.
test('story coverage runs on the nightly check, not with --only or --no-coverage', () => {
    assert.equal(check.coverageWanted(['https://sportstrata.cc']), true);
    assert.equal(check.coverageWanted(['https://sportstrata.cc', '--json', 'r.json']), true);
    assert.equal(check.coverageWanted(['https://sportstrata.cc', '--only', 'nfl-leaders']), false);
    assert.equal(check.coverageWanted(['https://sportstrata.cc', '--no-coverage']), false);
});

test('the integrity audit runs the contract check without story coverage', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'tools', 'audit', 'integrity-audit.cjs'), 'utf8');
    assert.match(src, /node\('tools\/contract-check\.cjs', base, '--no-coverage'\)/);
});
