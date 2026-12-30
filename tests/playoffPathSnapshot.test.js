// The Playoff Path's daily file (D-271): tools/espn-snapshots.cjs writes it and
// js/nflPlayoffPath.js draws from it, but only while it cannot be out of date.
// Run: node --test tests/playoffPathSnapshot.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { shapePlayoffPath } = require('../tools/espn-snapshots.cjs');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const COMMITTED = JSON.parse(read('content/espn/nfl-playoff-path.json'));
const plain = x => JSON.parse(JSON.stringify(x));
const DAY = 86400000;

// The page's real parser, out of js/nfl.js, so the two readings can't drift apart.
const nfl = read('js/nfl.js');
const from = nfl.indexOf('async function fetchNFLScoreboard');
const parser = nfl.slice(from, nfl.indexOf('\n}\n', from) + 3);

function page({ file = null, boards = null, last = null } = {}) {
    const asked = [], store = new Map();
    const season = COMMITTED.data.season;
    if (last) store.set(`nflpp:last:${season}`, last);
    const ctx = {
        console, Date, Map, Set, Math, JSON, Promise, AbortSignal, setTimeout, clearTimeout,
        NflTiebreakers: {}, NflPathSolver: {}, Logger: { warn() {} }, _nflRealSeasonType: 2,
        _nstdSeasonDefault: () => season, fetchedAt: () => null, getNFLTeamLogoUrl: () => '',
        _nflRecordSummary: () => '', _nflLinescores: () => [],
        ApiCache: { get: k => store.get(k) || null, set: (k, v) => store.set(k, v), TTL: {} },
        fetch: async u => { asked.push(u); return file ? { ok: true, json: async () => file } : { ok: false }; },
        espnNFLFetch: async (_, q) => { asked.push(q.week); if (!boards) throw new Error('ESPN down'); return boards[q.week - 1]; },
        fetchNFLStandings: async () => { if (!boards) throw new Error('ESPN down'); return COMMITTED.data.teams.map(t => ({ ...t, conference: t.conf, division: t.div, shortName: t.short })); },
    };
    vm.createContext(ctx);
    vm.runInContext(`${parser}\n${read('js/nflPlayoffPath.js')}
        ;globalThis.__x = { _ppLoad, _ppSaved, _ppStillTrue, _ppFromSnapshot };`, ctx);
    return { ...ctx.__x, asked, season };
}

// ESPN-shaped weekly scoreboards rebuilt from the committed file.
const event = ([id, , date, away, home, as, hs, st, status]) => ({
    id, date, competitions: [{
        competitors: [{ homeAway: 'home', score: String(hs), team: { abbreviation: home } }, { homeAway: 'away', score: String(as), team: { abbreviation: away } }],
        status: { type: st === 'f' ? { name: 'STATUS_FINAL', state: 'post', shortDetail: 'Final' } : { name: 'STATUS_SCHEDULED', state: 'pre', shortDetail: status } },
    }],
});
const rows = COMMITTED.data.games;
const BOARDS = Array.from({ length: 18 }, (_, i) => ({ events: rows.filter(g => g[1] === i + 1).map(event) }));
const tree = { children: ['AFC', 'NFC'].map(c => ({ abbreviation: c, children: [...new Set(COMMITTED.data.teams.filter(t => t.conf === c).map(t => t.div))].map(d => ({
    name: d, standings: { entries: COMMITTED.data.teams.filter(t => t.div === d).map(t => ({
        team: { abbreviation: t.abbr, displayName: t.name, shortDisplayName: t.short, logos: [{ href: t.logo }] },
        stats: t.clincher ? [{ name: 'clincher', displayValue: t.clincher }] : [],
    })) },
})) })) };

// A file as of `ts` with one open game kicking off at `date`; every other game final.
function saved(ts, date, status = '1/3 - 1:00 PM EST') {
    const games = rows.map((g, i) => (i === rows.length - 1 ? [...g.slice(0, 2), new Date(date).toISOString(), g[3], g[4], 0, 0, 'p', status] : [...g.slice(0, 5), 24, 17, 'f', '']));
    return { fetchedAt: ts, data: { ...COMMITTED.data, games } };
}

test('the file reads ESPN exactly as the page does', async () => {
    const made = shapePlayoffPath(COMMITTED.data.season, BOARDS, tree);
    assert.equal(made.error, undefined);
    const p = page({ boards: BOARDS });
    const live = await p._ppLoad();
    const fromFile = p._ppFromSnapshot({ fetchedAt: 1, data: made.data });
    const norm = d => plain(d.games.map(g => ({ ...g, status: g.res === null ? g.status : '' })));
    assert.deepEqual(norm(fromFile), norm(live));
    assert.deepEqual(plain(fromFile.teams), plain(live.teams));
});

test('a short or broken ESPN answer never becomes the file', () => {
    const S = COMMITTED.data.season;
    assert.match(shapePlayoffPath(S, BOARDS.slice(0, 17), tree).error, /games \(need 272\)/);
    assert.match(shapePlayoffPath(S, BOARDS, { children: tree.children.slice(0, 1) }).error, /16 teams/);
    const broken = plain(BOARDS);
    broken[0].events[0].competitions[0].competitors[0].score = 'x';
    assert.match(shapePlayoffPath(S, broken, tree).error, /bad game row/);
});

test('a saved copy is trusted only until the next kickoff', () => {
    const { _ppStillTrue, _ppFromSnapshot } = page();
    const now = Date.UTC(2027, 0, 1), holds = (kick, status, age = DAY) => _ppStillTrue(_ppFromSnapshot(saved(now - age, kick, status)), now);
    assert.equal(holds(now + 60000), true);
    assert.equal(holds(now - 60000), false);
    assert.equal(holds(now + DAY, 'TBD'), false, 'a TBD game can be played before its placeholder date');
    assert.equal(holds(now + 2 * DAY, 'TBD'), true);
    assert.equal(holds(now + DAY, undefined, 9 * DAY), false, 'too old to rule out a schedule change');
});

test('after a kickoff only the open week is asked of ESPN', async () => {
    const p = page({ file: saved(Date.now() - DAY, Date.now() - 3600000), boards: BOARDS });
    const s = await p._ppSaved(p.season);
    assert.equal(p._ppStillTrue(s), false);
    const d = await p._ppLoad({ saved: s });
    assert.deepEqual(p.asked, ['/content/espn/nfl-playoff-path.json', 18]);
    assert.equal(d.games.length, 272);
    assert.equal(d.stale, false);
});

test('ESPN unreachable after a kickoff: the file shows, marked stale', async () => {
    const p = page({ file: saved(Date.now() - DAY, Date.now() - 3600000) });
    const d = await p._ppLoad({ saved: await p._ppSaved(p.season) });
    assert.equal(d.stale, true);
    assert.equal(d.games.length, 272);
    await assert.rejects(page()._ppLoad({ saved: null }), /ESPN down/);
});

test('last season\'s file is ignored, and a newer copy in the browser wins', async () => {
    const old = saved(Date.now(), Date.now() + DAY);
    old.data = { ...old.data, season: old.data.season - 1 };
    const a = page({ file: old });
    assert.equal(await a._ppSaved(a.season), null);
    const file = saved(Date.now() - DAY, Date.now() - 3600000);
    const last = page()._ppFromSnapshot({ ...file, fetchedAt: Date.now() });
    const b = page({ file, last });
    assert.equal((await b._ppSaved(b.season)).ts, last.ts);
});

test('the edge page preloads the file the page reads', () => {
    assert.match(read('functions/nfl/playoff-path/[[abbr]].js'), /rel="preload" href="\/content\/espn\/nfl-playoff-path\.json" as="fetch" crossorigin="anonymous"/);
});
