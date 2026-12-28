// NFL Playoff Path page (js/nflPlayoffPath.js) and its edge route
// (functions/nfl/playoff-path/): the words, the URLs and the head.
// Run: node --test tests/playoffPathPage.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const T = require('../js/nflTiebreakers.js');
const S = require('../js/nflPathSolver.js');
const real = require('./fixtures/nfl-2026-week16.json');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const strip = src => src.replace(/^import .*$/gm, '').replace(/^export /gm, '');

const ctx = { console, Date, Map, Set, Math, JSON, NflTiebreakers: T, NflPathSolver: S };
vm.createContext(ctx);
vm.runInContext(`${read('js/nflPlayoffPath.js')}\n;globalThis.__P = PlayoffPath;`, ctx);
const P = ctx.__P;

const edge = { URL, Response, Request };
vm.createContext(edge);
vm.runInContext(`${strip(read('functions/_shell.js')).replace(/const SITE = .*\n/, '')}
${strip(read('functions/_nflTeams.js'))}
${strip(read('functions/nfl/playoff-path/[[abbr]].js'))}
;globalThis.__E = { onRequest, NFL_TEAMS, findNflTeam };`, edge);
const E = edge.__E;

const NICK = Object.fromEntries(E.NFL_TEAMS.map(t => [t.abbr, t.nick]));
const teams = real.teams.map(([abbr, conf, div]) => ({ abbr, conf, div }));
const games = real.games.map(([id, week, away, home, as, hs]) => ({ id, week, away, home, awayScore: as, homeScore: hs, res: hs === null ? null : hs > as ? 1 : hs < as ? 0 : 0.5 }));

async function say(abbr) {
    const r = await S.solve({ teams, games, abbr });
    const now = S.standNow(teams, games);
    const team = teams.find(t => t.abbr === abbr);
    return P.describe(r, { names: NICK, record: S.records(teams, games)[abbr], now: now[team.conf].order.indexOf(abbr) + 1, divName: team.div });
}

test('each status reads in plain English', async () => {
    const kc = await say('KC');
    assert.equal(kc.label, 'Controls its destiny');
    assert.equal(kc.headline, 'Win either of their last two and the Chiefs are in.');
    assert.ok(kc.notes.some(n => /^Losing out still works if any one of these happens: /.test(n) && /Patriots lose to the \w+ or the \w+/.test(n)), kc.notes.join(' '));
    const gb = await say('GB');
    assert.equal(gb.label, 'Needs help');
    assert.deepEqual([...gb.items].map(i => i.text), ['Beat the Texans', 'Beat the Lions', 'Seahawks lose twice: to the Rams and the Panthers']);
    assert.ok(gb.notes.some(n => /NFC North title is out of reach, so a wild card is the only way in/.test(n)));
    const lar = await say('LAR');
    assert.equal(lar.label, 'Long shot');
    const buf = await say('BUF');
    assert.equal(buf.label, 'Clinched');
    assert.equal(buf.lead, 'Still playing for the No. 1 seed.');
    const mia = await say('MIA');
    assert.equal(mia.headline, 'The Dolphins are out.');
    assert.equal(mia.items.length, 0);
    assert.match(mia.lead, /best they can finish is 3-14/);
});

test('two of three Giants losses reads as one line', async () => {
    assert.ok((await say('WSH')).items.some(i => i.text === 'Giants lose at least two of three: to the Lions, the Cowboys and the Eagles'));
});

test('no team\'s copy shows a probability, betting language or a broken value', async () => {
    for (const { abbr } of teams) {
        const s = await say(abbr);
        const text = JSON.stringify([s.label, s.headline, s.lead, s.notes, s.share, s.items.map(i => [i.text, i.items])]);
        assert.doesNotMatch(text, /%|\bodds\b|spread|bet\b|undefined|NaN|\[object/i, abbr);
        assert.ok(s.headline && s.share, abbr);
    }
});

test('ESPN clincher letters', () => {
    assert.deepEqual(['e', 'z', '*', 'x', 'y', '', undefined].map(P.officialMark), ['out', 'div', 'top', 'in', 'in', null, null]);
});

const env = { ASSETS: { fetch: async () => new Response(read('index.html')) } };
const get = (p, abbr) => E.onRequest({ request: new Request(`https://sportstrata.cc${p}`), env, params: { abbr } });

test('every team has its own indexable page', async () => {
    assert.equal(E.NFL_TEAMS.length, 32);
    assert.deepEqual([...E.NFL_TEAMS].map(t => t.abbr).sort(), teams.map(t => t.abbr).sort());
    const seen = new Set();
    for (const t of E.NFL_TEAMS) {
        const a = t.abbr.toLowerCase();
        const html = await (await get(`/nfl/playoff-path/${a}`, [a])).text();
        assert.ok(html.includes(`href="https://sportstrata.cc/nfl/playoff-path/${a}"`), a);
        assert.ok(html.includes(`__SS_ROUTE="nfl-playoff-path-${t.abbr}"`), a);
        assert.ok(html.includes(`<h1>What do the ${t.nick} need to make the playoffs?</h1>`), a);
        assert.ok(html.includes('/api/og?eyebrow='), a);
        seen.add(/<title>([^<]*)/.exec(html)[1]);
    }
    assert.equal(seen.size, 32);
});

test('the edge page states no record or scenario it cannot keep current', async () => {
    const html = await (await get('/nfl/playoff-path/kc', ['kc'])).text();
    const body = /<section class="ss-prerender">[\s\S]*?<\/section>/.exec(html)[0].replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(body, /\b\d+-\d+\b|No\. \d/);
});

test('?team=, aliases and capitals redirect to the one URL; an unknown team goes to the picker', async () => {
    const loc = async (p, a) => { const r = await get(p, a); return [r.status, new URL(r.headers.get('location')).pathname]; };
    assert.deepEqual(await loc('/nfl/playoff-path?team=kc'), [301, '/nfl/playoff-path/kc']);
    assert.deepEqual(await loc('/nfl/playoff-path/WAS', ['WAS']), [301, '/nfl/playoff-path/wsh']);
    assert.deepEqual(await loc('/nfl/playoff-path/chiefs', ['chiefs']), [301, '/nfl/playoff-path/kc']);
    assert.deepEqual(await loc('/nfl/playoff-path/xyz', ['xyz']), [302, '/nfl/playoff-path']);
});

test('the sitemap lists the same 32 teams', () => {
    const codes = /NFL_ABBRS = \('([^']+)'\)/.exec(read('tools/gen-sitemap.cjs'))[1].split(' ');
    assert.deepEqual(codes.sort(), [...E.NFL_TEAMS].map(t => t.abbr.toLowerCase()).sort());
});
