#!/usr/bin/env node
// Daily ESPN snapshots for edge pages that render empty while ESPN blocks
// Cloudflare (D-176, D-262). ESPN answers GitHub's runners, so this runs each
// page's own /api proxy handler here, in Node, and commits what it returned to
// content/espn/<name>.json. The edge template's readSource() falls back to that
// file (assetSnapshot in functions/_espnSource.js) and labels the page with its
// as-of time. Run by .github/workflows/espn-snapshots.yml.
//
// Standings are trimmed to the fields the templates read: the full NCAAB tree is
// ~6 MB a day, the trimmed one is small enough to commit.
//
// A file is rewritten only when its data changed, so fetchedAt means "the data
// is as of this run" and an unchanged day makes no commit (and no deploy).
//
// Usage: node tools/espn-snapshots.cjs [--only standings-ncaab,...] [--dir content/espn]

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');

// name -> the proxy the template's readSource() calls, with the same (default) params.
const SNAPSHOTS = {
    'standings-ncaaf': { proxy: 'ncaafstandings', kind: 'standings', minTeams: 120 },
    'standings-ncaab': { proxy: 'ncaabstandings', kind: 'standings', minTeams: 300 },
    'standings-wnba':  { proxy: 'wnbastandings',  kind: 'standings', minTeams: 12 },
    'standings-nba':   { proxy: 'nbastandings',   kind: 'standings', minTeams: 30 },
    'leaders-ncaaf':   { proxy: 'ncaafstats',     kind: 'leaders',   minCategories: 3 },
    'leaders-nba':     { proxy: 'nbastats',       kind: 'leaders',   minCategories: 3 },
    'leaders-ncaab':   { proxy: 'ncaabstats',     kind: 'leaders',   minCategories: 3 },
    'leaders-wnba':    { proxy: 'wnbastats',      kind: 'leaders',   minCategories: 3 },
    // Served by the /api route itself, not an edge template (D-266): js/sos.js
    // reads /api/nflsos, which returns this file when its season matches.
    'nfl-sos':         { proxy: 'nflsos',         kind: 'sos',       minTeams: 32, servedBy: 'api' },
    // Read by the page itself (D-271): js/nflPlayoffPath.js, which otherwise
    // needs all 18 weekly scoreboards on a first visit.
    'nfl-playoff-path': { proxy: 'nfl',         kind: 'playoff-path', servedBy: 'js/nflPlayoffPath.js', build: buildPlayoffPath },
    // Read by every game page (functions/_espnSource.js gameSnapshot, D-275) and
    // by tools/gen-sitemap.cjs, which lists the finished games in these files.
    'games-nfl':   { proxy: 'nfl',   kind: 'games', build: () => buildGames('nfl') },
    'games-ncaaf': { proxy: 'ncaaf', kind: 'games', build: () => buildGames('ncaaf', '&groups=80') },
    'games-nba':   { proxy: 'nba',   kind: 'games', build: () => buildGames('nba') },
    'games-ncaab': { proxy: 'ncaab', kind: 'games', build: () => buildGames('ncaab', '&groups=50&limit=500') },
    'games-wnba':  { proxy: 'wnba',  kind: 'games', build: () => buildGames('wnba') },
};

// Game snapshots cover the days a game page is most likely to be opened or
// crawled: two weeks back (the sitemap's window) through tomorrow.
const GAME_DAYS_BACK = 13, GAME_DAYS_AHEAD = 1;

// ESPN files a scoreboard under the US Eastern date.
function etDay(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return `${p.year}${p.month}${p.day}`;
}
function gameDays(now = Date.now()) {
    const days = [];
    for (let d = -GAME_DAYS_BACK; d <= GAME_DAYS_AHEAD; d++) days.push(etDay(now + d * 86400000));
    return [...new Set(days)];
}

// Pure: daily scoreboards -> { games: { id: [date, away, home, awayScore, homeScore,
// state, detail, venue] } }, the fields a game page's head reads. state is ESPN's
// pre/in/post; scores are null before tip-off.
function shapeGames(boards) {
    const games = {};
    for (const body of boards) {
        if (!body || !Array.isArray(body.events)) return { error: 'a scoreboard had no events array' };
        for (const ev of body.events) {
            const comp = (ev.competitions || [])[0];
            const side = w => ((comp && comp.competitors) || []).find(c => c.homeAway === w) || {};
            const type = (comp && comp.status && comp.status.type) || {};
            const away = side('away'), home = side('home');
            const aName = away.team && away.team.displayName, hName = home.team && home.team.displayName;
            if (!ev.id || !comp || !aName || !hName || Number.isNaN(Date.parse(ev.date))) continue;
            const state = ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre';
            const score = c => (state === 'pre' || c.score == null || c.score === '') ? null : Number(c.score);
            games[String(ev.id)] = [ev.date, aName, hName, score(away), score(home), state,
                type.shortDetail || type.detail || '', (comp.venue && comp.venue.fullName) || ''];
        }
    }
    return { data: { games } };
}

// Pure: a games snapshot file -> [[id, YYYY-MM-DD]] for its finished games, the
// ones whose page has a real head to show (tools/gen-sitemap.cjs lists them).
function finishedGames(file) {
    const games = (file && file.data && file.data.games) || {};
    return Object.entries(games).filter(([, r]) => Array.isArray(r) && r[5] === 'post')
        .map(([id, r]) => [id, String(r[0]).slice(0, 10)]).sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
}

async function buildGames(sport, extra = '', now = Date.now()) {
    const got = await Promise.all(gameDays(now).map(day => runProxy({ proxy: sport }, `?path=/scoreboard&dates=${day}${extra}`)));
    const failed = got.find(g => g.error);
    if (failed) return failed;
    return shapeGames(got.map(g => g.body));
}

const NFL_WEEKS = 18, NFL_GAMES = 272;

// Pure: 18 weekly scoreboards + the standings tree -> the few fields the page
// reads. Game rows are [id, week, date, away, home, awayScore, homeScore, state,
// status], state f = final, p = not; the scores of an unfinished game are dropped.
// tests/playoffPathSnapshot.test.js holds this to the page's own ESPN parser.
function shapePlayoffPath(season, weeks, standings) {
    const games = [];
    weeks.forEach((body, i) => (body.events || []).forEach(ev => {
        const comp = (ev.competitions || [])[0];
        const side = w => ((comp && comp.competitors) || []).find(c => c.homeAway === w) || {};
        const type = (comp && comp.status && comp.status.type) || {};
        const status = type.shortDetail || type.description || '';
        if (!comp || /cancel/i.test(status)) return;
        const home = side('home'), away = side('away');
        const final = String(type.name || '').startsWith('STATUS_FINAL');
        const row = [String(ev.id), i + 1, ev.date, away.team && away.team.abbreviation, home.team && home.team.abbreviation];
        games.push(final ? [...row, parseInt(away.score, 10), parseInt(home.score, 10), 'f', ''] : [...row, 0, 0, 'p', status]);
    }));
    const teams = [];
    ((standings && standings.children) || []).forEach(conf => (conf.children || []).forEach(div => ((div.standings && div.standings.entries) || []).forEach(e => {
        const t = e.team || {}, c = (e.stats || []).find(x => x.name === 'clincher');
        teams.push({
            abbr: t.abbreviation, conf: conf.abbreviation || conf.name, div: div.name || div.abbreviation, name: t.displayName,
            short: t.shortDisplayName || t.name, logo: (t.logos && t.logos[0] && t.logos[0].href) || '', clincher: (c && c.displayValue) || '',
        });
    })));
    const known = new Set(teams.map(t => t.abbr));
    if (teams.length !== 32 || known.size !== 32) return { error: `${known.size} teams (need 32)` };
    // A cancelled game is the one way a full season has fewer.
    if (games.length < NFL_GAMES - 1 || games.length > NFL_GAMES) return { error: `${games.length} games (need ${NFL_GAMES})` };
    const bad = games.find(g => !known.has(g[3]) || !known.has(g[4]) || Number.isNaN(Date.parse(g[2])) || !(g[5] >= 0) || !(g[6] >= 0));
    if (bad) return { error: `bad game row ${bad.join(' ')}` };
    return { data: { season, teams, games } };
}

async function buildPlayoffPath(now = new Date()) {
    // NFL_STATS_SEASON's rule (js/nfl.js).
    const season = now.getUTCMonth() + 1 >= 9 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
    const weeks = Array.from({ length: NFL_WEEKS }, (_, i) => i + 1);
    const got = await Promise.all([
        runProxy({ proxy: 'nflstandings' }, `?season=${season}`),
        ...weeks.map(w => runProxy({ proxy: 'nfl' }, `?path=/scoreboard&seasontype=2&week=${w}&dates=${season}`)),
    ]);
    const failed = got.find(g => g.error);
    if (failed) return failed;
    const [st, ...boards] = got.map(g => g.body);
    return shapePlayoffPath(season, boards, st);
}

// 'total' is the overall summary: NCAAF entries carry no 'losses' stat.
const KEEP_STATS = new Set(['wins', 'losses', 'total']);

// Pure: keeps the tree shape collectConfs() walks (name, abbreviation, children,
// standings.entries[].team, wins/losses), drops everything else.
function trimStandings(node) {
    if (!node || typeof node !== 'object') return node;
    const out = {};
    for (const k of ['name', 'abbreviation', 'season']) if (node[k] !== undefined) out[k] = node[k];
    const entries = node.standings && node.standings.entries;
    if (Array.isArray(entries)) {
        out.standings = {
            entries: entries.map(e => {
                const t = e.team || {};
                const team = {};
                for (const k of ['id', 'displayName', 'name', 'location', 'abbreviation']) if (t[k] !== undefined) team[k] = t[k];
                // collectConfs() takes the FIRST stat whose name or type is the key
                // (many splits share name 'wins'), so keep exactly that one per key.
                const stats = [];
                for (const key of KEEP_STATS) {
                    const s = (e.stats || []).find(x => x.name === key || x.type === key);
                    if (s && !stats.includes(s)) stats.push(s);
                }
                return { team, stats: stats.map(s => ({ name: s.name, type: s.type, displayValue: s.displayValue })) };
            }),
        };
    }
    if (Array.isArray(node.children)) out.children = node.children.map(trimStandings);
    return out;
}

function countTeams(node) {
    const here = ((node && node.standings && node.standings.entries) || []).length;
    return here + ((node && node.children) || []).reduce((n, c) => n + countTeams(c), 0);
}

// Pure: proxy body -> { data } or { error }. Never writes a body the template
// would treat as DOWN, or a short one (a partial ESPN answer).
function shape(spec, body) {
    if (!body || typeof body !== 'object' || body.ok === false || body.error) {
        return { error: `proxy error: ${String((body && (body.reason || body.error)) || 'empty body').slice(0, 120)}` };
    }
    if (spec.kind === 'standings') {
        if (!Array.isArray(body.children)) return { error: 'no children' };
        const data = trimStandings(body);
        const n = countTeams(data);
        if (n < spec.minTeams) return { error: `only ${n} teams (need ${spec.minTeams})` };
        return { data };
    }
    if (spec.kind === 'sos') {
        const teams = Array.isArray(body.teams) ? body.teams : [];
        if (teams.length < spec.minTeams) return { error: `only ${teams.length} teams (need ${spec.minTeams})` };
        const short = teams.filter(t => !(t.games > 0) || !t.full || t.full.ALL.v == null);
        if (short.length) return { error: `no schedule for ${short.map(t => t.team).join(', ')}` };
        const { _meta, ...data } = body;
        return { data };
    }
    if (!Array.isArray(body.categories)) return { error: 'no categories' };
    if (body.categories.length < spec.minCategories) return { error: `only ${body.categories.length} categories` };
    return { data: body };
}

// Pure: what to write, or null when the data didn't change.
function nextFile(name, spec, data, prev, now) {
    if (prev && JSON.stringify(prev.data) === JSON.stringify(data)) return null;
    return { name, source: `/api/${spec.proxy}`, fetchedAt: now, data };
}

async function runProxy(spec, query = '') {
    const mod = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', `${spec.proxy}.js`)).href);
    const ctx = {
        request: new Request(`https://sportstrata.cc/api/${spec.proxy}${query}`),
        env: {}, params: {}, waitUntil: () => {}, next: () => null,
    };
    const res = await mod.onRequest(ctx);
    if (!res.ok) return { error: `proxy HTTP ${res.status}` };
    try { return { body: await res.json() }; } catch (_) { return { error: 'proxy sent non-JSON' }; }
}

async function main() {
    const args = process.argv.slice(2);
    const arg = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
    const dir = path.resolve(arg('--dir') || path.join(ROOT, 'content', 'espn'));
    const only = arg('--only') ? arg('--only').split(',') : Object.keys(SNAPSHOTS);
    fs.mkdirSync(dir, { recursive: true });

    let failed = 0;
    for (const name of only) {
        const spec = SNAPSHOTS[name];
        if (!spec) { console.error(`${name}: unknown snapshot`); failed++; continue; }
        const got = await (spec.build ? spec.build() : runProxy(spec)).catch(e => ({ error: `threw: ${e.message}` }));
        const shaped = got.error || spec.build ? got : shape(spec, got.body);
        if (shaped.error) {
            console.error(`::warning title=ESPN snapshot ${name}::${shaped.error}; kept the last file`);
            failed++;
            continue;
        }
        const file = path.join(dir, `${name}.json`);
        let prev = null;
        try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* first run */ }
        const next = nextFile(name, spec, shaped.data, prev, Date.now());
        if (!next) { console.log(`${name}: unchanged`); continue; }
        fs.writeFileSync(file, JSON.stringify(next) + '\n');
        console.log(`${name}: wrote ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
    }
    // Every snapshot failing means the job itself is broken (or ESPN blocks
    // GitHub too): fail loudly so the run shows red. One failure keeps its old file.
    if (failed === only.length) process.exitCode = 1;
}

module.exports = { SNAPSHOTS, trimStandings, countTeams, shape, nextFile, shapePlayoffPath, shapeGames, gameDays, etDay, finishedGames };

if (require.main === module) {
    main().catch(e => { console.error(e.message); process.exitCode = 1; });
}
