// ============================================================
// Daily ESPN snapshots (tools/espn-snapshots.cjs, D-262) and the edge pages'
// fallback to them while ESPN refuses Cloudflare (D-176). Synthetic data only.
// Run: node --test tests/espnSnapshots.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SNAPSHOTS, trimStandings, countTeams, shape, nextFile, shapeGames, gameDays, finishedGames } = require('../tools/espn-snapshots.cjs');

const ROOT = path.join(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const AS_OF = Date.UTC(2026, 11, 14, 11, 15);

const entry = (name, w, l) => ({
    team: { id: name.length, displayName: name, name, logos: [{ href: 'x' }], links: [] },
    stats: [
        { name: 'losses', type: 'vsaprankedteams_losses', displayValue: '9' },
        { name: 'wins', type: 'wins', displayValue: String(w) },
        { name: 'wins', type: 'home_wins', displayValue: '0' },
        { name: 'losses', type: 'losses', displayValue: String(l) },
        { name: 'streak', type: 'streak', displayValue: 'W3' },
    ],
});
const TREE = {
    season: { year: 2027 },
    children: [
        { name: 'Big East Conference', abbreviation: 'bige', standings: { entries: [entry('UConn Huskies', 10, 1), entry('Creighton Bluejays', 8, 3)] } },
        { name: 'Sun Belt', children: [{ name: 'East', standings: { entries: [entry('App State Mountaineers', 7, 4)] } }] },
    ],
};
const LEADERS = {
    season: 2027,
    categories: [{ key: 'pointsPerGame', label: 'Points Per Game', unit: 'PPG', leaders: [{ id: '99', name: 'Kira Torres', team: 'BOS', value: '31.4' }] }],
};

test('standings are trimmed to the fields collectConfs reads, keeping its first-match stat', () => {
    const t = trimStandings(TREE);
    const e = t.children[0].standings.entries[0];
    assert.deepEqual(e.team, { id: 13, displayName: 'UConn Huskies', name: 'UConn Huskies' });
    // collectConfs finds the first stat whose name OR type is the key: for
    // 'losses' that's the ranked-teams split, by name. Keep what it would read.
    assert.deepEqual(e.stats.map(s => s.displayValue), ['10', '9']);
    assert.equal(t.children[1].children[0].standings.entries[0].team.displayName, 'App State Mountaineers');
    assert.equal(countTeams(t), 3);
});

test('NCAAF reads the overall summary when ESPN sends no losses stat', async () => {
    const cfb = { children: [{ name: 'Conference USA', standings: { entries: [{
        team: { id: 2636, displayName: 'UTSA Roadrunners' },
        stats: [{ name: 'wins', type: 'wins', displayValue: '11' }, { name: 'overall', type: 'total', displayValue: '11-2' }],
    }] } }] };
    const { html } = await render('ncaaf/standings', { '/content/espn/standings-ncaaf.json': { fetchedAt: AS_OF, data: trimStandings(cfb) } });
    assert.match(html, /UTSA Roadrunners \(11-2\)/);
});

test('a proxy error, a short tree or a missing field never becomes a snapshot', () => {
    const spec = { kind: 'standings', minTeams: 3 };
    assert.match(shape(spec, { ok: false, reason: 'upstream 403' }).error, /upstream 403/);
    assert.match(shape(spec, { children: [] }).error, /only 0 teams/);
    assert.ok(shape(spec, TREE).data);
    const lspec = { kind: 'leaders', minCategories: 1 };
    assert.match(shape(lspec, { error: 'leaders failed' }).error, /leaders failed/);
    assert.match(shape(lspec, { categories: [] }).error, /only 0/);
    assert.deepEqual(shape(lspec, LEADERS).data, LEADERS);
});

test('an unchanged day writes nothing, so it makes no commit and no deploy', () => {
    const spec = SNAPSHOTS['leaders-nba'];
    assert.equal(nextFile('leaders-nba', spec, LEADERS, { data: LEADERS, fetchedAt: 1 }, 2), null);
    assert.deepEqual(nextFile('leaders-nba', spec, LEADERS, null, 5), { name: 'leaders-nba', source: '/api/nbastats', fetchedAt: 5, data: LEADERS });
});

test('every snapshot names a real proxy and a template that reads it', () => {
    for (const [name, spec] of Object.entries(SNAPSHOTS)) {
        assert.ok(fs.existsSync(path.join(ROOT, 'functions', 'api', `${spec.proxy}.js`)), spec.proxy);
        if (spec.servedBy === 'api') {
            const proxy = fs.readFileSync(path.join(ROOT, 'functions', 'api', `${spec.proxy}.js`), 'utf8');
            assert.ok(proxy.includes(`/content/espn/${name}.json`), `${name} is read by /api/${spec.proxy}`);
            continue;
        }
        if (spec.kind === 'games') {
            // Read through gameSnapshot (functions/_espnSource.js) by the sport's game template.
            const sport = name.slice('games-'.length);
            const own = path.join(ROOT, 'functions', sport, 'game', '[id].js');
            const src = fs.readFileSync(own, 'utf8');
            const tpl = /_bballGame\.js/.test(src) ? fs.readFileSync(path.join(ROOT, 'functions', '_bballGame.js'), 'utf8') : src;
            assert.match(tpl, /fileSnapshot: gameSnapshot\(env, request\.url, /, `${name} is read by the ${sport} game page`);
            assert.ok(fs.readFileSync(path.join(ROOT, 'functions', '_espnSource.js'), 'utf8').includes('games-${sport}'), name);
            continue;
        }
        if (spec.servedBy) {
            assert.ok(fs.readFileSync(path.join(ROOT, spec.servedBy), 'utf8').includes(`/content/espn/${name}.json`), `${name} is read by ${spec.servedBy}`);
            continue;
        }
        const [kind, sport] = name.split('-');
        const tpl = fs.readFileSync(path.join(ROOT, 'functions', sport, `${kind}.js`), 'utf8');
        assert.match(tpl, new RegExp(`assetSnapshot\\(env, request\\.url, '${name}'\\)`), name);
        assert.match(tpl, new RegExp(`new URL\\('/api/${spec.proxy}', request\\.url\\)`), `${name} reads the proxy the job runs`);
    }
});

// Templates import siblings with relative ESM paths; mirror them to .mjs so
// Node loads them without package-level module type detection.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'espn-snap-edge-'));
const mirrored = new Map();
function mirror(abs) {
    if (mirrored.has(abs)) return mirrored.get(abs);
    const out = path.join(TMP, path.relative(ROOT, abs)).replace(/\.js$/, '.mjs');
    mirrored.set(abs, out);
    const src = fs.readFileSync(abs, 'utf8').replace(/(from\s+)(['"])(\.[^'"]+)\2/g, (m, from, q, spec) => {
        const target = path.resolve(path.dirname(abs), spec);
        return `${from}${q}${pathToFileURL(target.endsWith('.js') ? mirror(target) : target).href}${q}`;
    });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, src);
    return out;
}

async function render(page, files) {
    globalThis.caches = { default: { async match() { return undefined; }, async put() {} } };
    globalThis.fetch = async () => new Response('<html>403</html>', { status: 403 });
    const ASSETS = { fetch: async (u) => {
        const p = new URL(String(u.url || u)).pathname;
        if (p === '/index.html') return new Response(INDEX_HTML, { headers: { 'content-type': 'text/html' } });
        if (files[p]) return json(files[p]);
        return new Response('nf', { status: 404 });
    } };
    const mod = await import(pathToFileURL(mirror(path.join(ROOT, 'functions', `${page}.js`))).href);
    const res = await mod.onRequest({ request: new Request(`https://sportstrata.cc/${page}`), env: { ASSETS }, waitUntil: () => {}, params: {} });
    return { res, html: await res.text() };
}

const STANDINGS_PAGES = ['ncaaf/standings', 'ncaab/standings', 'wnba/standings', 'nba/standings'];
const LEADER_PAGES = ['ncaaf/leaders', 'nba/leaders', 'ncaab/leaders', 'wnba/leaders'];

for (const page of STANDINGS_PAGES) {
    test(`${page}: ESPN down, the committed snapshot renders with its as-of note`, async () => {
        const [kind, sport] = [page.split('/')[1], page.split('/')[0]];
        const file = `/content/espn/${kind}-${sport}.json`;
        const { res, html } = await render(page, { [file]: { fetchedAt: AS_OF, data: trimStandings(TREE) } });
        // 10-9, not 10-1: the fixture's first 'losses' is a split, and the page
        // reads exactly what it would have read from live ESPN.
        assert.match(html, /UConn Huskies \(10-9\)/);
        assert.match(html, /data-source-state="stale"[^>]*>Standings as of Dec 14, 6:15 AM ET/);
        assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    });
}

for (const page of LEADER_PAGES) {
    test(`${page}: ESPN down, the committed snapshot renders with its as-of note`, async () => {
        const [kind, sport] = [page.split('/')[1], page.split('/')[0]];
        const { html } = await render(page, { [`/content/espn/${kind}-${sport}.json`]: { fetchedAt: AS_OF, data: LEADERS } });
        assert.match(html, /Kira Torres/);
        assert.match(html, /data-source-state="stale"/);
    });
}

test('no snapshot and ESPN down still serves the SPA shell, as before', async () => {
    const { res, html } = await render('ncaab/standings', {});
    assert.equal(res.status, 200);
    assert.doesNotMatch(html, /UConn/);
    assert.doesNotMatch(html, /data-source-state="stale"/);
});

test('a snapshot that fails the shape check is ignored', async () => {
    const { html } = await render('ncaab/leaders', { '/content/espn/leaders-ncaab.json': { fetchedAt: AS_OF, data: { nope: 1 } } });
    assert.doesNotMatch(html, /data-source-state="stale"/);
});

// ============================================================
// Game snapshots (D-275): every game page's head while ESPN refuses Cloudflare
// ============================================================
const ev = (id, state, away, home, extra = {}) => ({
    id, date: '2026-12-31T00:00Z',
    competitions: [{
        status: { type: { state, shortDetail: state === 'post' ? 'Final' : state === 'in' ? 'Q3 4:10' : '12/30 - 7:00 PM EST' } },
        venue: { fullName: 'Little Caesars Arena' },
        competitors: [
            { homeAway: 'home', score: home[1], team: { displayName: home[0] } },
            { homeAway: 'away', score: away[1], team: { displayName: away[0] } },
        ],
    }],
    ...extra,
});

test('shapeGames keeps the head fields; no score before tip-off; a broken board fails the run', () => {
    const { data } = shapeGames([
        { events: [ev('1', 'post', ['New Orleans Pelicans', '97'], ['Detroit Pistons', '115'])] },
        { events: [ev('2', 'pre', ['Washington Wizards', '0'], ['Toronto Raptors', '0']), { id: '3', date: 'x', competitions: [] }] },
    ]);
    assert.deepEqual(data.games['1'], ['2026-12-31T00:00Z', 'New Orleans Pelicans', 'Detroit Pistons', 97, 115, 'post', 'Final', 'Little Caesars Arena']);
    assert.deepEqual(data.games['2'].slice(3, 6), [null, null, 'pre']);
    assert.equal(data.games['3'], undefined, 'a row with no teams or date is skipped');
    assert.match(shapeGames([{ events: [] }, { ok: false }]).error, /no events array/);
});

test('gameDays: two weeks back through tomorrow, as Eastern dates', () => {
    const days = gameDays(Date.UTC(2026, 11, 31, 3, 30)); // 10:30 PM ET on Dec 30
    assert.equal(days.length, 15);
    assert.equal(days[0], '20261217');
    assert.equal(days[13], '20261230', 'today is the Eastern date, not UTC Dec 31');
    assert.equal(days[14], '20261231');
});

test('finishedGames lists only finished games, newest first', () => {
    const file = { data: { games: {
        a: ['2026-12-20T01:00Z', 'A', 'B', 1, 2, 'post', 'Final', ''],
        b: ['2026-12-29T01:00Z', 'C', 'D', 3, 4, 'post', 'Final', ''],
        c: ['2026-12-31T01:00Z', 'E', 'F', null, null, 'pre', '7:00 PM', ''],
        d: ['2026-12-30T01:00Z', 'G', 'H', 5, 6, 'in', 'Q2', ''],
    } } };
    assert.deepEqual(finishedGames(file), [['b', '2026-12-29'], ['a', '2026-12-20']]);
    assert.deepEqual(finishedGames(null), []);
});

async function renderGame(page, id, files) {
    globalThis.caches = { default: { async match() { return undefined; }, async put() {} } };
    globalThis.fetch = async () => new Response('<html>403</html>', { status: 403 });
    const ASSETS = { fetch: async (u) => {
        const p = new URL(String(u.url || u)).pathname;
        if (p === '/index.html') return new Response(INDEX_HTML, { headers: { 'content-type': 'text/html' } });
        if (files[p]) return json(files[p]);
        return new Response('nf', { status: 404 });
    } };
    const mod = await import(pathToFileURL(mirror(path.join(ROOT, 'functions', page, 'game', '[id].js'))).href);
    const res = await mod.onRequest({ request: new Request(`https://sportstrata.cc/${page}/game/${id}`), env: { ASSETS }, waitUntil: () => {}, params: { id } });
    return { res, html: await res.text() };
}

const GAME_FILE = { fetchedAt: AS_OF, data: { games: {
    '401910220': ['2026-12-31T00:00Z', 'New Orleans Pelicans', 'Detroit Pistons', 97, 115, 'post', 'Final', 'Little Caesars Arena'],
} } };

for (const sport of ['nfl', 'ncaaf', 'nba', 'ncaab', 'wnba']) {
    test(`${sport}/game: ESPN down, the game snapshot gives the page its matchup head and an as-of note`, async () => {
        const { res, html } = await renderGame(sport, '401910220', { [`/content/espn/games-${sport}.json`]: GAME_FILE });
        assert.match(html, /<title>New Orleans Pelicans @ Detroit Pistons — Final 97–115 · Dec 3[01], 2026 \| SportStrata<\/title>/);
        assert.match(html, /class="ss-prerender"/);
        assert.match(html, /data-source-state="stale"[^>]*>Game details as of Dec 14, 6:15 AM ET/);
        assert.match(html, new RegExp(`__SS_ROUTE="${sport}-game-401910220"`));
        assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    });
}

test('a game missing from the snapshot still serves the fail-safe shell', async () => {
    const { html } = await renderGame('nba', '999', { '/content/espn/games-nba.json': GAME_FILE });
    assert.match(html, /<title>NBA Game Center/);
    assert.doesNotMatch(html, /data-source-state="stale"/);
    assert.match(html, /__SS_ROUTE="nba-game-999"/);
});
