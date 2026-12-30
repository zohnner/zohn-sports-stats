// ============================================================
// Story coverage and the NBA/NCAAB contracts, proven with planted faults:
// each "planted fault" test breaks one thing on purpose and passes only
// if the control reports it.
// Run: node --test tests/contractCoverage.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cov = require('../tools/contract-coverage.cjs');
const check = require('../tools/contract-check.cjs');
const lib = require('../tools/contract-lib.cjs');
const core = require('../tools/stories/story-core.cjs');
const numbers = require('../tools/stories/check-numbers.cjs');

const ROOT = path.join(__dirname, '..');
const sports = cov.loadSports();
const contract = id => sports.flatMap(s => s.contracts).find(c => c.id === id);
const nba = sports.find(s => s.sport === 'nba').contracts;

// ── Coverage ─────────────────────────────────────────────────

test('every story sport has a contract file', () => {
    for (const s of Object.keys(core.STORY_SPORTS)) assert.ok(cov.SPORT_FILES.includes(s), `${s} has stories but no contract file`);
});

// Nothing here asserts on the published stories themselves. CI runs these
// tests on every story PR, and an uncovered route or an unreviewed source must
// not stop a story from publishing (owner decision, 2026-11-15); the nightly
// Contract Check run is what reports them.
test('the coverage report reads the published stories', () => {
    const r = cov.storyCoverage(ROOT, sports);
    assert.ok(r.published > 0);
    assert.equal(r.underContract + r.uncovered, r.published);
});

test('classify: feeds with a contract, derived facts, third-party pages, and gaps', () => {
    const c = src => cov.classify(src, nba);
    assert.deepEqual(c('https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261026'), { state: 'covered', contract: 'nba-scoreboard' });
    assert.equal(c('https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/teams/13/schedule?season=2027&seasontype=2').contract, 'nba-team-schedule');
    assert.equal(c('https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/3975/gamelog?season=2027').contract, 'nba-athlete-gamelog');
    assert.equal(c('derived: a_points - b_points').state, 'derived');
    assert.equal(c('').state, 'derived');
    assert.deepEqual(c('https://www.basketball-reference.com/players/d/doncilu01/gamelog/2027/'), { state: 'external', host: 'basketball-reference.com' });
    assert.equal(c('https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/injuries').state, 'uncovered');
    assert.equal(c('/api/nbadraft?year=2026').state, 'uncovered');
});

// #389: routes stories cited with no contract until 2026-12-13.
test('the core and team routes from #389 each map to their own contract', () => {
    const all = sports.flatMap(s => s.contracts);
    const c = src => cov.classify(src, all).contract;
    const SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba';
    const CORE = 'https://sports.core.api.espn.com/v2/sports';
    assert.equal(c(`${SITE}/teams/22`), 'nba-team');
    assert.equal(c(`${SITE}/teams/22/roster`), 'nba-team-roster');
    assert.equal(c(`${SITE}/teams/22/schedule?season=2015`), 'nba-team-schedule');
    assert.equal(c(`${CORE}/basketball/leagues/nba/athletes/3975`), 'nba-core-athlete');
    assert.equal(c(`${CORE}/basketball/leagues/nba/seasons/2027/types/2/athletes/3975/statistics`), 'nba-athlete-statistics');
    assert.equal(c(`${CORE}/basketball/leagues/mens-college-basketball/seasons/2027/types/2/athletes/5142356/statistics`), 'ncaab-core-athlete-statistics');
    assert.equal(c(`${CORE}/basketball/leagues/mens-college-basketball/seasons/2027/types/2/teams/221/leaders`), 'ncaab-core-team-leaders');
    assert.equal(c(`${CORE}/football/leagues/college-football/seasons/2025/types/2/weeks/16/rankings/22`), 'ncaaf-core-rankings');
    assert.equal(c(`${CORE}/football/leagues/college-football/seasons/2014/rankings/21`), 'ncaaf-core-rankings-season');
    assert.equal(c(`${CORE}/football/leagues/college-football/seasons/2026/types/2/athletes/5105849/statistics`), 'ncaaf-core-athlete-statistics');
});

test('planted faults: a wrong age and a record that does not add up both fail', () => {
    const run = (id, data) => contract(id).invariants.map(i => i.check(data)).find(Boolean) || null;
    assert.equal(run('nba-core-athlete', { fullName: 'A', age: 38, dateOfBirth: '1988-03-14T08:00Z' }), null);
    assert.match(run('nba-core-athlete', { fullName: 'A', age: 31, dateOfBirth: '1988-03-14T08:00Z' }), /gives 3[89]/);
    const team = (w, l, gp) => ({ team: { record: { items: [{ type: 'total', summary: `${w}-${l}`, stats: [
        { name: 'wins', value: w }, { name: 'losses', value: l }, { name: 'gamesPlayed', value: gp },
        { name: 'pointsFor', value: 114 * gp }, { name: 'avgPointsFor', value: 114 } ] }] } } });
    assert.equal(run('nba-team', team(15, 10, 25)), null);
    assert.match(run('nba-team', team(15, 10, 23)), /!= gamesPlayed 23/);
});

const story = (sport, slug, sources) => ({ sport, slug, facts: sources.map((source, i) => ({ key: `k${i}`, label: 'x', value: i, source })) });
const SB = 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261026';

test('planted fault: a story citing a route no contract checks is uncovered', () => {
    const r = cov.storyCoverage(ROOT, sports, [
        story('nba', 'good', [SB]),
        story('nba', 'plant', [SB, 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/injuries']),
    ]);
    assert.equal(r.uncovered, 1);
    assert.deepEqual(r.sports.nba, { published: 2, underContract: 1, uncovered: 1 });
    assert.equal(r.uncoveredStories[0].slug, 'plant');
    assert.match(cov.format(r), /FAIL nba\/plant\n\s+no contract for: https:\/\/site\.web\.api\.espn\.com\/apis\/site\/v2\/sports\/basketball\/nba\/injuries/);
});

test('a story citing another sport\'s contracted feed is covered; a route no sport checks still fails', () => {
    const nfl = 'https://site.web.api.espn.com/apis/v2/sports/football/nfl/standings?season=2024&seasontype=2';
    const r = cov.storyCoverage(ROOT, sports, [
        story('mlb', 'cross-league', [nfl]),
        story('mlb', 'plant', [nfl, 'https://site.web.api.espn.com/apis/site/v2/sports/football/nfl/injuries']),
    ]);
    assert.deepEqual(r.sports.mlb, { published: 2, underContract: 1, uncovered: 1 });
    assert.equal(r.uncoveredStories[0].slug, 'plant');
});

test('planted fault: a story in a sport with no contract file is uncovered', () => {
    const r = cov.storyCoverage(ROOT, sports, [story('wnba', 'plant', ['https://site.web.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard'])]);
    assert.equal(r.uncovered, 1);
    assert.deepEqual(r.uncoveredStories[0].sources, ['no contract file for wnba']);
});

test('planted fault: a story with no facts file is uncovered', () => {
    const r = cov.storyCoverage(ROOT, sports, [{ sport: 'nba', slug: 'plant', facts: null }]);
    assert.equal(r.uncovered, 1);
});

test('a third-party citation is counted and named, never silently covered', () => {
    const r = cov.storyCoverage(ROOT, sports, [story('nba', 'bref', [SB, 'https://www.basketball-reference.com/leaders/pts_per_g_yearly.html'])]);
    assert.equal(r.uncovered, 0);
    assert.equal(r.externalFacts, 1);
    assert.match(cov.format(r), /Third-party citations .*: 1 fact\(s\) in 1 story/);
    assert.match(cov.format(r), /note nba\/bref: basketball-reference\.com \(1\)/);
});

// ── A wrong number in a copied story ─────────────────────────

test('planted fault: a wrong number in a copied story fails the number check', t => {
    const dir = path.join(ROOT, 'content', 'nba', 'stories');
    const slug = fs.readdirSync(dir).filter(f => f.endsWith('.md') && !f.endsWith('.social.md')).sort()[0].slice(0, -3);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-plant-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const out = path.join(tmp, 'content', 'nba', 'stories');
    fs.mkdirSync(out, { recursive: true });
    for (const ext of ['.md', '.facts.json', '.social.md']) {
        if (fs.existsSync(path.join(dir, slug + ext))) fs.copyFileSync(path.join(dir, slug + ext), path.join(out, slug + ext));
    }
    const file = path.join(out, `${slug}.md`);
    const quiet = fn => { const e = console.error, l = console.log; const seen = []; console.error = console.log = m => seen.push(String(m)); try { return [fn(), seen]; } finally { console.error = e; console.log = l; } };

    const [clean] = quiet(() => numbers.main([file]));
    assert.equal(clean, 0, 'the untouched copy must pass');

    // Change the first number in the body to one the facts file has never seen.
    const text = fs.readFileSync(file, 'utf8');
    const bodyAt = text.indexOf('\n---', 3) + 4;
    const body = text.slice(bodyAt);
    const m = /\b\d{2,3}\b/.exec(body);
    assert.ok(m, 'the story body has a number to corrupt');
    fs.writeFileSync(file, text.slice(0, bodyAt) + body.slice(0, m.index) + '98765' + body.slice(m.index + m[0].length));
    const [code, seen] = quiet(() => numbers.main([file]));
    assert.equal(code, 2);
    assert.ok(seen.some(line => line.includes('98765')), `the report names the planted number: ${seen.join(' | ')}`);
});

// ── Contracts: planted upstream drift ────────────────────────

const stub = json => async () => ({ ok: true, status: 200, contentType: 'application/json', json, bodySnippet: '' });
const CTX = { season: 2027, finalId: '401909958', yyyymmdd: '20261109', athleteId: '3945274', core: { games: 1, points: 32, doubleDoubles: 0 } };
const run = (id, json, ctx = CTX) => check.runContract({ ...contract(id), resolve: undefined }, ctx, stub(json));

const LABELS = ['MIN', 'FG', 'FG%', '3PT', '3P%', 'FT', 'FT%', 'REB', 'AST', 'BLK', 'STL', 'PF', 'TO', 'PTS'];
const NAMES = ['minutes', 'fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointPct', 'freeThrowsMade-freeThrowsAttempted', 'freeThrowPct', 'totalRebounds', 'assists', 'blocks', 'steals', 'fouls', 'turnovers', 'points'];
const gamelog = () => ({
    labels: [...LABELS], names: [...NAMES],
    events: { 401909971: { gameDate: '2026-11-11T03:00:00.000+00:00', opponent: { abbreviation: 'PHX' } } },
    seasonTypes: [{ displayName: '2026-27 Regular Season', categories: [{ events: [{ eventId: '401909971', stats: ['32', '10-25', '40.0', '5-12', '41.7', '7-10', '70.0', '5', '5', '0', '2', '4', '5', '32'] }] }] }],
});

test('NBA game log: the real shape passes', async () => {
    assert.equal((await run('nba-athlete-gamelog', gamelog())).status, 'pass');
});

test('planted fault: the game log loses its PTS column', async () => {
    const g = gamelog();
    g.labels[13] = 'POINTS';
    const r = await run('nba-athlete-gamelog', g);
    assert.equal(r.status, 'fail');
    assert.match(r.failures.join('\n'), /labels is missing PTS/);
});

test('planted fault: a game row is one stat short (every later column reads off by one)', async () => {
    const g = gamelog();
    g.seasonTypes[0].categories[0].events[0].stats.splice(3, 1);
    const r = await run('nba-athlete-gamelog', g);
    assert.equal(r.status, 'fail');
    assert.match(r.failures.join('\n'), /event 401909971 has 13 stats for 14 labels/);
});

test('an NCAAB story citing an athlete game log is under contract', () => {
    const ncaab = sports.find(s => s.sport === 'ncaab').contracts;
    const c = cov.classify('https://site.web.api.espn.com/apis/common/v3/sports/basketball/mens-college-basketball/athletes/5103630/gamelog?season=2027', ncaab);
    assert.deepEqual(c, { state: 'covered', contract: 'ncaab-athlete-gamelog' });
});

// ESPN labels NCAAB's season type "2026-27 Season", not "Regular Season".
const ncaabGamelog = () => ({ ...gamelog(), seasonTypes: [{ ...gamelog().seasonTypes[0], displayName: '2026-27 Season' }] });

test('NCAAB game log: the real shape passes', async () => {
    assert.equal((await run('ncaab-athlete-gamelog', ncaabGamelog())).status, 'pass');
});

test('planted fault: an NCAAB game row with no dated event', async () => {
    const g = ncaabGamelog();
    delete g.events[401909971].gameDate;
    const r = await run('ncaab-athlete-gamelog', g);
    assert.equal(r.status, 'fail');
    assert.match(r.failures.join('\n'), /event 401909971 has no date/);
});

// Two games: the newest (a 38-point game) is the one season totals may not count yet.
const twoGames = () => {
    const g = gamelog();
    g.events[401910054] = { gameDate: '2026-11-29T21:00:00.000+00:00', opponent: { abbreviation: 'MEM' } };
    g.seasonTypes[0].categories[0].events.push({ eventId: '401910054', stats: ['36', '12-24', '50.0', '4-10', '40.0', '10-12', '83.3', '6', '7', '0', '1', '3', '4', '38'] });
    return g;
};

test('NBA game log: season totals one finished game behind still pass', async () => {
    assert.equal((await run('nba-athlete-gamelog', twoGames())).status, 'pass');
    assert.equal((await run('nba-athlete-gamelog', twoGames(), { ...CTX, core: { games: 2, points: 70, doubleDoubles: 0 } })).status, 'pass');
});

test('planted fault: NBA game-log totals that disagree beyond the newest game', async () => {
    const r = await run('nba-athlete-gamelog', twoGames(), { ...CTX, core: { games: 1, points: 30, doubleDoubles: 0 } });
    assert.equal(r.status, 'fail');
    assert.match(r.failures.join('\n'), /points: game log gives 70, season totals say 30/);
});

test('planted fault: an NBA box score whose keys no longer start minutes, points', async () => {
    const keys = ['minutes', 'points', 'rebounds', 'assists'];
    const side = k => ({ statistics: [{ keys: k, athletes: [{ athlete: { id: '1', displayName: 'A' }, stats: k.map(() => '1') }] }] });
    const summary = k => ({
        header: { competitions: [{ status: { type: { state: 'post' } }, competitors: [{ homeAway: 'home', team: { abbreviation: 'SA' }, score: '120' }, { homeAway: 'away', team: { abbreviation: 'PHX' }, score: '101' }] }] },
        boxscore: { teams: [{ statistics: [{ name: 'fg', displayValue: '1' }] }, { statistics: [{ name: 'fg', displayValue: '1' }] }], players: [side(k), side(k)] },
        plays: Array.from({ length: 60 }, () => ({ type: { id: '1' }, homeScore: 2, awayScore: 0, scoringPlay: true, period: { number: 1 }, clock: { displayValue: '11:40' } })),
        winprobability: [{ homeWinPercentage: 0.5 }],
    });
    assert.equal((await run('nba-summary', summary(keys))).status, 'pass');
    const r = await run('nba-summary', summary(['min', 'pts', 'rebounds', 'assists']));
    assert.equal(r.status, 'fail');
    assert.match(r.failures.join('\n'), /is missing minutes, points/);
});

test('planted fault: NBA standings with 29 teams, or a row without pointsFor', async () => {
    const row = (abbr, names = ['wins', 'losses', 'pointsFor', 'pointsAgainst']) => ({ team: { abbreviation: abbr }, stats: names.map(name => ({ name, value: 1 })) });
    const tree = rows => ({ children: [{ standings: { entries: rows } }] });
    const thirty = Array.from({ length: 30 }, (_, i) => row(`T${i}`));
    assert.equal((await run('nba-standings', tree(thirty))).status, 'pass');
    assert.match((await run('nba-standings', tree(thirty.slice(1)))).failures.join('\n'), /found 29 "entries"/);
    const r = await run('nba-standings', tree([...thirty.slice(1), row('LAL', ['wins', 'losses'])]));
    assert.match(r.failures.join('\n'), /LAL is missing one of/);
});

test('planted fault: a finished game on a team schedule with no score', async () => {
    const ev = (id, score) => ({ id, date: '2026-11-01T00:00Z', competitions: [{ status: { type: { completed: true } }, competitors: [{ team: { abbreviation: 'LAL' }, score }, { team: { abbreviation: 'GS' }, score: { value: 101 } }] }] });
    const sched = events => ({ team: { abbreviation: 'LAL' }, events });
    const full = Array.from({ length: 41 }, (_, i) => ev(String(i), { value: 110 }));
    assert.equal((await run('nba-team-schedule', sched(full))).status, 'pass');
    const r = await run('nba-team-schedule', sched([...full.slice(1), ev('plant', {})]));
    assert.match(r.failures.join('\n'), /1 completed event\(s\) without numeric scores, e\.g\. plant/);
});

test('planted fault: an NCAAB team record whose summary disagrees with its wins/losses', async () => {
    const team = (summary, w = 2, l = 8) => ({ team: { id: '2197', abbreviation: 'EIU', record: { items: [{ type: 'total', summary, stats: [{ name: 'wins', value: w }, { name: 'losses', value: l }] }] } } });
    assert.equal((await run('ncaab-team', team('2-8'))).status, 'pass');
    assert.match((await run('ncaab-team', team('3-8'))).failures.join('\n'), /summary 3-8 != 2-8/);
    assert.match((await run('ncaab-team', { team: { id: '1', abbreviation: 'X', record: { items: [{ type: 'home', stats: [{ name: 'wins' }] }] } } })).failures.join('\n'), /no total record item/);
    assert.equal(cov.classify('https://site.web.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams/96', sports.find(s => s.sport === 'ncaab').contracts).contract, 'ncaab-team');
    assert.equal(cov.classify('https://site.web.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams/96/schedule?season=2027', sports.find(s => s.sport === 'ncaab').contracts).contract, 'ncaab-team-schedule');
});

test('planted fault: NCAAB play-by-play leads that disagree with ESPN largestLead (#258)', async () => {
    const summary = (plays, homeLead, awayLead) => ({
        header: { competitions: [{ status: { type: { state: 'post' } }, competitors: [
            { homeAway: 'home', score: '65', team: { id: '24', abbreviation: 'STAN' } },
            { homeAway: 'away', score: '70', team: { id: '38', abbreviation: 'COLO' } }] }] },
        boxscore: { teams: [
            { team: { id: '24', abbreviation: 'STAN' }, statistics: [{ name: 'largestLead', displayValue: String(homeLead) }] },
            { team: { id: '38', abbreviation: 'COLO' }, statistics: [{ name: 'largestLead', displayValue: String(awayLead) }] }] },
        plays,
    });
    const p = (h, a) => ({ homeScore: h, awayScore: a, scoringPlay: true, period: { number: 1 }, clock: { displayValue: '10:00' } });
    const comeback = [p(0, 0), p(20, 0), p(40, 34), p(65, 70)];
    assert.equal((await run('ncaab-summary', summary(comeback, 20, 5))).status, 'pass');
    assert.equal((await run('ncaab-summary', summary([p(0, 0), p(0, 3), p(10, 30)], 0, 20))).status, 'pass', 'a side that never led reads 0');
    assert.equal((await run('ncaab-summary', summary([], 0, 0))).status, 'pass', 'a game with no play-by-play has nothing to compare');
    assert.match((await run('ncaab-summary', summary(comeback, 19, 5))).failures.join('\n'), /home biggest lead 20 from plays, ESPN largestLead 19/);
    const renamed = comeback.map(x => ({ home: x.homeScore, away: x.awayScore }));
    assert.match((await run('ncaab-summary', summary(renamed, 20, 5))).failures.join('\n'), /plays\[0\]\.homeScore|none carries a numeric homeScore/);
});

test('planted fault: nflverse games.csv renames a score column', async () => {
    const header = 'game_id,season,game_type,week,gameday,away_team,away_score,home_team,home_score';
    const rows = [];
    for (let y = 1999; y <= 2000; y++) for (let i = 0; i < 240; i++) rows.push(`${y}_${i},${y},REG,1,${y}-09-10,AAA,10,BBB,20`);
    rows.push('2001_0,2001,REG,1,2001-09-09,AAA,10,BBB,20');
    const good = lib.parseCsv(`${header}\n${rows.join('\n')}\n`);
    assert.equal((await run('nflverse-games', good)).status, 'pass');
    const bad = lib.parseCsv(`${header.replace('home_score', 'home_pts')}\n${rows.join('\n')}\n`);
    const r = await run('nflverse-games', bad);
    assert.equal(r.status, 'fail');
    assert.match(r.failures.join('\n'), /missing column\(s\): home_score/);
});

test('parseCsv reads quoted fields, embedded commas and CRLF', () => {
    const { columns, rows } = lib.parseCsv('a,b,c\r\n1,"x, y","he said ""hi"""\r\n2,,z');
    assert.deepEqual(columns, ['a', 'b', 'c']);
    assert.deepEqual(rows, [{ a: '1', b: 'x, y', c: 'he said "hi"' }, { a: '2', b: '', c: 'z' }]);
});

test('a contract whose resolve step finds nothing fails instead of fetching a broken URL', async () => {
    const c = { id: 'x', route: ctx => `/x/${ctx.athleteId}`, resolve: async () => null };
    const r = await check.runContract(c, {}, stub({}));
    assert.equal(r.status, 'fail');
    assert.match(r.failures[0], /could not resolve/);
});

test('absolute routes are fetched as given, not through the site', async () => {
    const seen = [];
    const fetchJson = check.fetchJsonFrom('https://x.test', async u => { seen.push(u); return { ok: true, json: {} }; }, async u => { seen.push(`fallback:${u}`); return { ok: true, json: {} }; });
    await fetchJson('https://site.web.api.espn.com/apis/site/v3/sports/basketball/nba/leaders');
    await fetchJson('/api/nba?path=/scoreboard');
    await fetchJson('/api/ncaabstandings?season=2027');
    await fetchJson('/api/mlb?url=x');
    assert.deepEqual(seen, [
        'https://site.web.api.espn.com/apis/site/v3/sports/basketball/nba/leaders',
        'fallback:https://x.test/api/nba?path=/scoreboard',
        'fallback:https://x.test/api/ncaabstandings?season=2027',
        'https://x.test/api/mlb?url=x',
    ]);
});

// ── Third-party sources: reviewed list and blocklist ─────────

const REVIEWED = { 'good.example': { status: 'ok', why: 'x' }, 'bad.example': { status: 'blocked', since: '2026-11-16', why: 'x' } };
const dated = (slug, sources) => story('nba', slug, sources);

test('planted fault: a new story citing a blocked source fails the run', () => {
    const r = cov.storyCoverage(ROOT, sports, [dated('2026-11-16-plant', [SB, 'https://www.bad.example/article'])], REVIEWED);
    assert.equal(r.uncovered, 0);
    assert.equal(r.blocked, 1);
    assert.deepEqual(r.blockedStories, [{ sport: 'nba', slug: '2026-11-16-plant', hosts: ['bad.example'] }]);
    assert.match(cov.format(r), /FAIL nba\/2026-11-16-plant cites a blocked source: bad\.example/);
    assert.match(cov.format(r), /BLOCKED {3} bad\.example: 1 fact\(s\) in 1 story/);
});

test('a story published before the source was blocked is listed, not failed', () => {
    const r = cov.storyCoverage(ROOT, sports, [dated('2026-11-12-older', [SB, 'https://bad.example/article'])], REVIEWED);
    assert.equal(r.blocked, 0);
    assert.equal(r.hosts['bad.example'].status, 'blocked');
});

test('planted fault: a source nobody has reviewed is reported as unreviewed', () => {
    const r = cov.storyCoverage(ROOT, sports, [dated('2026-11-16-new', [SB, 'https://never-seen.example/x', 'https://sub.good.example/y'])], REVIEWED);
    assert.equal(r.hosts['never-seen.example'].status, 'unreviewed');
    assert.equal(r.hosts['sub.good.example'].status, 'ok');
    assert.match(cov.format(r), /UNREVIEWED never-seen\.example/);
    assert.match(cov.format(r), /Unreviewed sources: 1/);
});

test('a link to another story in this repo is a derived fact, not a third-party source', () => {
    assert.equal(cov.classify('https://raw.githubusercontent.com/zohnner/zohn-sports-stats/main/content/ncaab/stories/2026-11-14-x.facts.json', nba).state, 'derived');
});

// ── #474: routes stories cited with no contract until 2026-12-27 ──

test('the routes from #474 each map to their own contract, and the bare lists do not swallow single-team routes', () => {
    const all = sports.flatMap(s => s.contracts);
    const c = src => cov.classify(src, all).contract;
    const ESPN = 'https://site.web.api.espn.com/apis';
    const NV = 'https://github.com/nflverse/nflverse-data/releases/download';
    assert.equal(c('https://statsapi.mlb.com/api/v1/teams?sportId=1&season=2026'), 'mlb-teams');
    assert.equal(c('https://statsapi.mlb.com/api/v1/teams/145/stats?stats=season&group=pitching'), 'mlb-team-stats');
    assert.equal(c(`${ESPN}/site/v2/sports/basketball/nba/teams`), 'nba-teams-list');
    assert.equal(c(`${ESPN}/site/v2/sports/basketball/nba/teams/22`), 'nba-team');
    assert.equal(c(`${ESPN}/site/v2/sports/basketball/nba/teams/22/schedule?season=2027`), 'nba-team-schedule');
    assert.equal(c(`${ESPN}/common/v3/sports/basketball/nba/athletes/3975/stats?seasontype=2`), 'nba-athlete-career');
    assert.equal(c(`${ESPN}/common/v3/sports/basketball/nba/athletes/{1966,3202,3992}/stats?seasontype=2`), 'nba-athlete-career');
    assert.equal(c(`${ESPN}/common/v3/sports/basketball/nba/athletes/3975/gamelog?season=2027`), 'nba-athlete-gamelog');
    assert.equal(c(`${ESPN}/site/v2/sports/football/nfl/teams/20`), 'nfl-team');
    assert.equal(c(`${ESPN}/site/v2/sports/football/nfl/teams/kc/statistics`), 'nfl-team-statistics');
    assert.equal(c('https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/seasons/2026/types/2/teams/20/statistics'), 'nfl-core-team-statistics');
    assert.equal(c(`${NV}/pbp/play_by_play_2026.csv.gz`), 'nflverse-pbp');
    assert.equal(c(`${NV}/players/players.csv`), 'nflverse-players');
    assert.equal(c(`${NV}/stats_team/stats_team_week_2026.csv`), 'nflverse-team-week');
    assert.equal(c(`${NV}/stats_player/stats_player_reg_2012.csv`), 'nflverse-player-reg');
    assert.equal(c(`${NV}/stats_player/stats_player_week_2026.csv`), 'nflverse-player-week');
});

test('a sportstrata.cc story page is a derived fact; any other sportstrata.cc page still needs review', () => {
    assert.equal(cov.classify('https://sportstrata.cc/nba/stories/2026-11-11-knicks-102-points-allowed-fewest-nba', nba).state, 'derived');
    assert.deepEqual(cov.classify('https://sportstrata.cc/nba/standings', nba), { state: 'external', host: 'sportstrata.cc' });
    assert.equal(cov.sourceStatus('sportstrata.cc', '2026-12-27'), 'unreviewed');
});

test('a gzipped CSV route is unpacked into rows; a JSON route is read as before', () => {
    const zlib = require('node:zlib');
    const gz = zlib.gzipSync(Buffer.from('game_id,qtr\n2026_01_A_B,1\n'));
    assert.deepEqual(check.readBody('https://x.test/pbp/play_by_play_2026.csv.gz', gz).json.rows, [{ game_id: '2026_01_A_B', qtr: '1' }]);
    assert.deepEqual(check.readBody('https://x.test/a.json', Buffer.from('{"a":1}')).json, { a: 1 });
    assert.equal(check.readBody('https://x.test/play_by_play_2026.csv.gz', Buffer.from('<html>'), false).json, null);
});

const teamList = n => Array.from({ length: n }, (_, i) => ({ id: i + 1, abbreviation: `T${i + 1}`, name: `Team ${i + 1}`, league: { id: i < n / 2 ? 103 : 104 }, division: { id: 200 } }));

test('planted faults: an MLB team list with 29 teams, or two teams sharing an abbreviation', async () => {
    assert.equal((await run('mlb-teams', { teams: teamList(30) })).status, 'pass');
    assert.match((await run('mlb-teams', { teams: teamList(29) })).failures.join('\n'), /has 29, expected exactly 30/);
    const dup = teamList(30); dup[1].abbreviation = 'T1';
    assert.match((await run('mlb-teams', { teams: dup })).failures.join('\n'), /29 distinct abbreviations/);
});

test('planted faults: an NBA team list with 29 teams, or a repeated id', async () => {
    const list = n => ({ sports: [{ leagues: [{ teams: teamList(n).map(t => ({ team: { ...t, displayName: t.name } })) }] }] });
    assert.equal((await run('nba-teams-list', list(30))).status, 'pass');
    assert.match((await run('nba-teams-list', list(29))).failures.join('\n'), /expected exactly 30/);
    const dup = list(30); dup.sports[0].leagues[0].teams[5].team.id = 1;
    assert.match((await run('nba-teams-list', dup)).failures.join('\n'), /29 distinct ids/);
});

test('planted faults: NBA career stats with no points column, or a season row one stat short', async () => {
    const career = () => ({ categories: [{ name: 'totals', names: ['gamesPlayed', 'points'], totals: ['1085', '26990'],
        statistics: [{ season: { year: 2010 }, stats: ['80', '1399'] }, { season: { year: 2027 }, stats: ['28', '780'] }] }] });
    assert.equal((await run('nba-athlete-career', career())).status, 'pass');
    const renamed = career(); renamed.categories[0].names[1] = 'pts';
    assert.match((await run('nba-athlete-career', renamed)).failures.join('\n'), /no category names points/);
    const short = career(); short.categories[0].statistics[1].stats.pop();
    assert.match((await run('nba-athlete-career', short)).failures.join('\n'), /totals 2027: 1 stats for 2 names/);
});

test('planted faults: an NFL team record whose summary disagrees, and core team stats without sacks', async () => {
    const team = (w, l, t, summary) => ({ team: { id: '20', abbreviation: 'NYJ', record: { items: [{ type: 'total', summary,
        stats: [{ name: 'wins', value: w }, { name: 'losses', value: l }, { name: 'ties', value: t }] }] } } });
    assert.equal((await run('nfl-team', team(5, 9, 0, '5-9'))).status, 'pass');
    assert.equal((await run('nfl-team', team(5, 8, 1, '5-8-1'))).status, 'pass');
    assert.match((await run('nfl-team', team(5, 9, 0, '5-8'))).failures.join('\n'), /summary 5-8 != 5-9/);
    const cats = sacks => ({ splits: { categories: ['general', 'passing', 'rushing', 'receiving', 'defensive'].map(name => ({ name,
        stats: [{ name: name === 'defensive' ? 'sacks' : 'x', value: sacks }] })) } });
    assert.equal((await run('nfl-core-team-statistics', cats(40))).status, 'pass');
    assert.match((await run('nfl-core-team-statistics', cats(null))).failures.join('\n'), /defensive sacks is null/);
});

const csv = (columns, rows) => lib.parseCsv(`${columns.join(',')}\n${rows.map(r => columns.map(c => r[c] ?? '').join(',')).join('\n')}\n`);
const PBP_COLS = ['game_id', 'season', 'season_type', 'week', 'home_team', 'away_team', 'posteam', 'qtr', 'time', 'yardline_100', 'total_home_score', 'total_away_score'];

test('planted faults: play-by-play whose running score misses the final, or that is missing a finished game', async () => {
    const play = (h, a) => ({ game_id: '2026_02_DEN_JAX', season: '2026', season_type: 'REG', week: '2', home_team: 'JAX', away_team: 'DEN', qtr: '4', total_home_score: h, total_away_score: a });
    const games = [{ game_id: '2026_02_DEN_JAX', season: '2026', gameday: '2026-09-14', home_score: '13', away_score: '20' }];
    const pbp = csv(PBP_COLS, [play(0, 0), play(13, 6), play(13, 20)]);
    assert.equal((await run('nflverse-pbp', pbp, { season: 2026, games })).status, 'pass');
    assert.match((await run('nflverse-pbp', csv(PBP_COLS, [play(0, 0), play(13, 17)]), { season: 2026, games })).failures.join('\n'), /ends 17-13, games\.csv says 20-13/);
    const more = [...games, { game_id: '2026_02_KC_LV', season: '2026', gameday: '2026-09-14', home_score: '10', away_score: '24' }];
    assert.match((await run('nflverse-pbp', pbp, { season: 2026, games: more })).failures.join('\n'), /1 finished game\(s\) missing, e\.g\. 2026_02_KC_LV/);
    const csvRenamed = lib.parseCsv('game_id,qtr,home_score_running\n');
    assert.match((await run('nflverse-pbp', csvRenamed, { season: 2026, games })).failures.join('\n'), /missing column\(s\)/);
});

const PLAYER_COLS = ['gsis_id', 'display_name', 'position', 'birth_date', 'rookie_season', 'draft_year', 'draft_round', 'draft_pick', 'draft_team', 'latest_team'];
const draftClasses = () => {
    const rows = [];
    for (let y = 2000; y <= new Date().getUTCFullYear(); y++) for (let p = 1; p <= 32; p++) rows.push({ gsis_id: `00-${y}${p}`, display_name: `P ${y} ${p}`, draft_year: y, draft_round: 1, draft_pick: p });
    for (let i = rows.length; i < 20000; i++) rows.push({ gsis_id: `00-x${i}`, display_name: `U ${i}` });
    return rows;
};

test('planted faults: a player listed twice, or a first-round pick given to two players', async () => {
    assert.equal((await run('nflverse-players', csv(PLAYER_COLS, draftClasses()))).status, 'pass');
    const twice = draftClasses(); twice[20].gsis_id = twice[19].gsis_id;
    assert.match((await run('nflverse-players', csv(PLAYER_COLS, twice))).failures.join('\n'), /appears twice/);
    const pick = draftClasses(); pick[1].draft_pick = 1;
    assert.match((await run('nflverse-players', csv(PLAYER_COLS, pick))).failures.join('\n'), /2000 pick 1 appears twice/);
});

test('planted faults: team weekly yards that disagree with the players\' rows, and season totals that do', async () => {
    const TEAM_COLS = ['season', 'week', 'team', 'season_type', 'game_id', 'opponent_team', 'passing_yards', 'rushing_yards', 'def_sacks'];
    const teams = Array.from({ length: 32 }, (_, i) => ({ season: 2026, week: 1, team: `T${i}`, season_type: 'REG', game_id: `g${i}`, passing_yards: 200, rushing_yards: 100 }));
    const players = teams.flatMap(t => [{ team: t.team, week: 1, season_type: 'REG', passing_yards: 200, rushing_yards: 60 }, { team: t.team, week: 1, season_type: 'REG', rushing_yards: 40 }]);
    assert.equal((await run('nflverse-team-week', csv(TEAM_COLS, teams), { season: 2026, players })).status, 'pass');
    const off = teams.map((t, i) => (i === 3 ? { ...t, rushing_yards: 99 } : t));
    assert.match((await run('nflverse-team-week', csv(TEAM_COLS, off), { season: 2026, players })).failures.join('\n'), /T3 week 1 rushing_yards: file says 99, the weekly rows sum to 100/);

    const REG_COLS = ['player_id', 'player_display_name', 'position', 'season', 'season_type', 'recent_team', 'games', 'passing_yards', 'rushing_yards', 'receptions', 'receiving_yards', 'def_sacks'];
    const reg = Array.from({ length: 1500 }, (_, i) => ({ player_id: `p${i}`, player_display_name: `Player ${i}`, season: 2025, season_type: 'REG', receiving_yards: 100 }));
    const weeks = reg.flatMap(r => [{ player_id: r.player_id, season_type: 'REG', receiving_yards: 60 }, { player_id: r.player_id, season_type: 'REG', receiving_yards: 40 }, { player_id: r.player_id, season_type: 'POST', receiving_yards: 90 }]);
    assert.equal((await run('nflverse-player-reg', csv(REG_COLS, reg), { weeks })).status, 'pass');
    const wrong = reg.map((r, i) => (i === 7 ? { ...r, receiving_yards: 1734 } : r));
    assert.match((await run('nflverse-player-reg', csv(REG_COLS, wrong), { weeks })).failures.join('\n'), /Player 7 receiving_yards: file says 1734, the weekly rows sum to 100/);
});

test('an NFL core athlete route maps to its own contract, and a wrong age fails it', async () => {
    const all = sports.flatMap(s => s.contracts);
    const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';
    assert.equal(cov.classify(`${CORE}/athletes/11284`, all).contract, 'nfl-core-athlete');
    assert.equal(cov.classify(`${CORE}/seasons/2026/types/2/athletes/11284/statistics`, all).contract, 'nfl-player-stats');
    const born = '1986-09-01T07:00Z';
    const now = new Date();
    const age = now.getUTCFullYear() - 1986 - (now.getUTCMonth() < 8 ? 1 : 0);
    assert.equal((await run('nfl-core-athlete', { id: '11284', fullName: 'Calais Campbell', age, dateOfBirth: born, experience: { years: 19 } })).status, 'pass');
    assert.match((await run('nfl-core-athlete', { id: '11284', fullName: 'Calais Campbell', age: age - 5, dateOfBirth: born, experience: { years: 19 } })).failures.join('\n'), /gives/);
});
