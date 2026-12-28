'use strict';
const L = require('../contract-lib.cjs');
const fields = require('../fields/field-core.cjs');

const ESPN = 'https://site.web.api.espn.com/apis';
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';
const NFLVERSE = 'https://github.com/nflverse/nflverse-data/releases/download';
const GAMES_CSV = `${NFLVERSE}/schedules/games.csv`;
// A finished season: its season-total file never changes.
const FINISHED_SEASON = 2025;

// Sums of nflverse weekly rows by key, for checking the files built from them.
function sumBy(rows, key, cols, keep = () => true) {
    const out = {};
    for (const r of rows || []) {
        if (!keep(r)) continue;
        const k = key(r);
        const acc = out[k] = out[k] || Object.fromEntries(cols.map(c => [c, 0]));
        for (const c of cols) acc[c] += Number(r[c] || 0);
    }
    return out;
}

function totalsDisagree(rows, key, expected, cols, label) {
    for (const r of rows) {
        const want = expected[key(r)];
        for (const c of cols) {
            const have = Number(r[c] || 0);
            if (!want || Math.abs(have - want[c]) > 1e-6) return `${label(r)} ${c}: file says ${have}, the weekly rows sum to ${want ? want[c] : 'nothing'}`;
        }
    }
    return null;
}

// Stories quote a player's age; ESPN sends both age and dateOfBirth.
function ageMatchesDob(a) {
    if (!a || !a.dateOfBirth || !Number.isFinite(a.age)) return `${a && a.fullName} has no age or dateOfBirth`;
    const dob = new Date(a.dateOfBirth), now = new Date();
    let age = now.getUTCFullYear() - dob.getUTCFullYear();
    if (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) age--;
    return Math.abs(age - a.age) <= 1 ? null : `${a.fullName}: age ${a.age}, dateOfBirth ${a.dateOfBirth} gives ${age}`;
}

async function csvRows(fetchJson, url) {
    const res = await fetchJson(url);
    return Array.isArray(res.json?.rows) ? res.json.rows : null;
}

// /api/nflstarts, recomputed from the raw file. Written apart from
// functions/_nflStarts.js on purpose: two implementations that agree every
// night are the check. "Through n games" is a team's first n games in week
// order; counting weeks 1-n instead drops every team with an early bye (#138).
function rederiveStart(rows, team, season, n) {
    const games = {};
    for (const g of rows) {
        if (g.game_type !== 'REG' || g.home_score === '' || g.away_score === '') continue;
        for (const [side, other] of [['home', 'away'], ['away', 'home']]) {
            const key = `${g.season} ${g[`${side}_team`]}`;
            (games[key] = games[key] || []).push({ week: Number(g.week), day: g.gameday, pf: Number(g[`${side}_score`]), pa: Number(g[`${other}_score`]) });
        }
    }
    const first = key => {
        const list = games[key];
        if (!list || list.length < n) return null;
        const start = [...list].sort((a, b) => a.week - b.week || String(a.day).localeCompare(String(b.day))).slice(0, n);
        const out = { w: 0, pf: 0, pa: 0, seq: '' };
        for (const g of start) {
            out.pf += g.pf; out.pa += g.pa;
            out.seq += g.pf > g.pa ? 'W' : g.pf < g.pa ? 'L' : 'T';
            if (g.pf > g.pa) out.w++;
        }
        return { ...out, diff: out.pf - out.pa };
    };
    const mineKey = `${season} ${team}`;
    const mine = first(mineKey);
    if (!mine) return null;
    const exp = { pf: mine.pf, diff: mine.diff, pool: 0, diffAtLeast: 0, peers: 0, 'sameSequence.count': 0 };
    for (const key of Object.keys(games)) {
        const o = first(key);
        if (!o) continue;
        exp.pool++;
        if (o.diff >= mine.diff) exp.diffAtLeast++;
        if (o.w >= mine.w) exp.peers++;
        if (key !== mineKey && o.seq === mine.seq) exp['sameSequence.count']++;
    }
    return exp;
}
const scoreboard = d => `/api/nfl?path=/scoreboard&dates=${d.yyyymmdd}`;

// The season's passing-yards leader: always rostered, always has stats, a career
// and a game log, so the player-page contracts never pin a name that goes stale.
async function passingLeader(ctx, fetchJson) {
    const res = await fetchJson(`${ESPN}/common/v3/sports/football/nfl/statistics/byathlete?region=us&lang=en&contentorigin=espn&seasontype=2&limit=1&isqualified=true&category=offense%3Apassing&sort=passing.passingYards%3Adesc&season=${ctx.season}`);
    const a = res.json?.athletes?.[0]?.athlete;
    return a && a.id && a.teamShortName ? { athleteId: String(a.id), name: a.displayName, team: a.teamShortName } : null;
}

module.exports = {
    sport: 'nfl',
    gameDay: 0,
    probe: { route: scoreboard, read: L.readEspnScoreboard },
    contracts: [
        {
            id: 'nfl-scoreboard',
            needs: 'probe',
            mirrors: 'js/nfl.js fetchNFLScoreboard',
            sources: [/sports\/football\/nfl\/scoreboard/, /\/api\/nfl\?path=\/scoreboard/],
            route: scoreboard,
            paths: [
                'events[].id',
                'events[].date',
                'events[].status.type.state',
                'events[].status.type.shortDetail',
                'events[].competitions[0].competitors[].homeAway',
                'events[].competitions[0].competitors[].team.abbreviation',
                'events[].competitions[0].competitors[].team.displayName',
                'events[].competitions[0].competitors[].score',
                'events[].competitions[0].competitors[].records[].summary',
                'events[].competitions[0].competitors[].linescores[].value',
            ],
            invariants: [
                // Floor of 8 assumes a full Sunday slate; a Christmas-on-Sunday
                // (2022: 3 games moved off-slot; next recurrence 2033) will warn/fail — revisit then.
                L.minCount('events', 8, { fullSlateOnly: true }),
                L.numeric('events[].competitions[0].competitors[].score'),
            ],
        },
        {
            id: 'nfl-summary',
            needs: 'final',
            mirrors: 'js/nflLiveGame.js fetchNFLSummary; js/gameDay.js loadPoints (lead line); tools/videos/winprob.cjs series (winprob video beats)',
            sources: [/sports\/football\/nfl\/summary/, /\/api\/nfl\?path=\/summary/],
            route: c => `/api/nfl?path=/summary&event=${c.finalId}`,
            paths: [
                'header.competitions[0].status.type.state',
                'header.competitions[0].competitors[].homeAway',
                'header.competitions[0].competitors[].team.abbreviation',
                'header.competitions[0].competitors[].score',
                'boxscore.teams[].statistics[].name',
                'boxscore.teams[].statistics[].displayValue',
                'boxscore.players[].statistics[].athletes',
                'leaders[].leaders',
                'drives.previous',
                'scoringPlays[].period.number',
                'scoringPlays[].clock.displayValue',
                'scoringPlays[].awayScore',
                'scoringPlays[].homeScore',
                'winprobability[].homeWinPercentage',
                'winprobability[].playId',
                'drives.previous[].plays[].id',
                'drives.previous[].plays[].period.number',
                'drives.previous[].plays[].clock.displayValue',
            ],
            invariants: [L.exactCount('boxscore.teams', 2), L.minCount('drives.previous', 1)],
        },
        {
            id: 'nfl-standings',
            mirrors: 'js/nflStandings.js fetchNFLStandings',
            sources: [/sports\/football\/nfl\/standings/, /\/api\/nflstandings/],
            route: c => c.season == null ? '/api/nflstandings' : `/api/nflstandings?season=${c.season}`,
            paths: [],
            invariants: [L.deepCount('entries', 32, { exact: true, each: 'team.abbreviation' })],
        },
        {
            id: 'nfl-leaders',
            mirrors: 'js/nfl.js /api/nflstats leaders loader',
            route: () => '/api/nflstats',
            paths: ['categories[].key', 'categories[].leaders[].id', 'categories[].leaders[].name', 'categories[].leaders[].value'],
            invariants: [L.minCount('categories', 5), L.eachNonEmpty('categories[].leaders')],
        },
        {
            id: 'nfl-leaders-v3',
            mirrors: 'story source: ESPN site/v3 leaders',
            sources: [/site\/v3\/sports\/football\/nfl\/leaders/],
            route: c => `${ESPN}/site/v3/sports/football/nfl/leaders${c.season == null ? '' : `?season=${c.season}&seasontype=2`}`,
            paths: [
                'leaders.categories[].name',
                'leaders.categories[].leaders[].value',
                'leaders.categories[].leaders[].athlete.id',
                'leaders.categories[].leaders[].athlete.displayName',
            ],
            invariants: [
                L.hasNames('leaders.categories', ['passingYards', 'rushingYards', 'receivingYards', 'passingTouchdowns']),
                L.eachNonEmpty('leaders.categories[].leaders'),
            ],
        },
        {
            // ESPN's own full stats table, read straight from the browser by the
            // NFL Stats page. The response lists every stat group's names whatever
            // the category, so one passing call checks all six tabs' columns.
            id: 'nfl-stats-byathlete',
            mirrors: 'js/nflStatsTable.js parse (NFL Stats page, js/nfl.js loadNFLStats)',
            sources: [/statistics\/byathlete/],
            route: c => `${ESPN}/common/v3/sports/football/nfl/statistics/byathlete?region=us&lang=en&contentorigin=espn&seasontype=2&limit=1000&isqualified=true&category=offense%3Apassing&sort=passing.passingYards%3Adesc${c.season == null ? '' : `&season=${c.season}`}`,
            paths: ['athletes[].athlete.id', 'athletes[].athlete.displayName', 'athletes[].athlete.teamShortName', 'athletes[].categories[].totals', 'pagination.pages'],
            invariants: [
                // Not 32: the run probes the latest game day, and early in Week 1 few passers qualify.
                L.minCount('athletes', 20),
                L.predicate('every group.field the stats table reads is in categories[].names', data => {
                    const need = {
                        general: ['gamesPlayed', 'fumblesForced'],
                        passing: ['completions', 'passingAttempts', 'completionPct', 'passingYards', 'yardsPerPassAttempt', 'passingYardsPerGame', 'passingTouchdowns', 'interceptions', 'sacks', 'QBRating', 'adjQBR'],
                        rushing: ['rushingAttempts', 'rushingYards', 'yardsPerRushAttempt', 'rushingYardsPerGame', 'longRushing', 'rushingTouchdowns', 'rushingFumbles', 'rushingFirstDowns'],
                        receiving: ['receptions', 'receivingTargets', 'receivingYards', 'yardsPerReception', 'receivingYardsPerGame', 'receivingTouchdowns', 'longReception', 'receivingYardsAfterCatch', 'receivingFirstDowns'],
                        defensive: ['totalTackles', 'soloTackles', 'sacks', 'tacklesForLoss', 'passesDefended'],
                        defensiveinterceptions: ['interceptions'],
                        kicking: ['fieldGoalsMade', 'fieldGoalAttempts', 'fieldGoalPct', 'longFieldGoalMade', 'fieldGoalsMade50', 'extraPointsMade', 'extraPointAttempts'],
                        scoring: ['totalTouchdowns', 'fieldGoals', 'kickExtraPoints', 'totalTwoPointConvs', 'totalPoints', 'totalPointsPerGame'],
                    };
                    const groups = Object.fromEntries(((data && data.categories) || []).map(g => [g.name, new Set(g.names || [])]));
                    const missing = [];
                    for (const [g, fields] of Object.entries(need)) for (const f of fields) if (!groups[g] || !groups[g].has(f)) missing.push(`${g}.${f}`);
                    return missing.length ? `missing ${missing.join(', ')}` : null;
                }),
            ],
        },
        {
            // League-wide team stats, read straight from the browser by the NFL
            // team page (State of the Team ranks: turnover margin, yards per game).
            id: 'nfl-team-stats-byteam',
            mirrors: 'js/nfl.js _nflParseTeamStats (NFL team page, TeamPage registration)',
            sources: [/statistics\/byteam/],
            route: c => `${ESPN}/common/v3/sports/football/nfl/statistics/byteam?region=us&lang=en&contentorigin=espn&seasontype=2${c.season == null ? '' : `&season=${c.season}`}`,
            paths: ['teams[].team.abbreviation', 'teams[].categories[].values', 'categories[].names'],
            invariants: [
                L.minCount('teams', 32),
                L.predicate('own and opponent splits carry the fields the team page reads', data => {
                    const names = Object.fromEntries(((data && data.categories) || []).map(g => [g.name, g.names || []]));
                    const need = { general: 'gamesPlayed', passing: 'netYardsPerGame', miscellaneous: 'turnOverDifferential' };
                    const missing = Object.entries(need).filter(([g, f]) => !(names[g] || []).includes(f)).map(([g, f]) => `${g}.${f}`);
                    const t = ((data && data.teams) || [])[0];
                    const opp = t && (t.categories || []).some(x => x.name === 'passing' && String(x.splitId) === '900');
                    if (!opp) missing.push('opponent split (splitId 900)');
                    return missing.length ? `missing ${missing.join(', ')}` : null;
                }),
            ],
        },
        // NFL player pages (js/nfl.js, Compare, live-game Fantasy Watch). Their
        // proxies are 403'd by ESPN (D-176); these run the real browser fallback
        // in js/config.js against the current passing leader.
        {
            id: 'nfl-player-stats',
            mirrors: 'js/nfl.js _loadNFLPlayerStats + Compare, js/nflLiveGame.js Fantasy Watch (/api/nflplayer)',
            sources: [/\/api\/nflplayer/, /football\/nfl\/teams\/\d+\/roster/, /leagues\/nfl\/seasons\/\d+\/types\/\d+\/athletes\/\d+\/statistics/],
            needs: 'probe',
            resolve: passingLeader,
            route: c => `/api/nflplayer?name=${encodeURIComponent(c.name)}&team=${c.team}&season=${c.season}`,
            paths: ['espnId', 'groups[].key', 'groups[].stats'],
            invariants: [L.predicate('found, with a passing group', d => (d && d.found && (d.groups || []).some(g => g.key === 'passing')) ? null : `found=${d && d.found} reason=${d && d.reason}`)],
        },
        {
            id: 'nfl-player-athlete',
            mirrors: 'js/nfl.js showNFLEspnPlayer (/api/nflathlete)',
            sources: [/\/api\/nflathlete/, /common\/v3\/sports\/football\/nfl\/athletes\/\d+$/],
            needs: 'probe',
            resolve: passingLeader,
            route: c => `/api/nflathlete?id=${c.athleteId}`,
            paths: ['name', 'pos', 'headshot'],
            invariants: [L.predicate('found', d => (d && d.found) ? null : `reason=${d && d.reason}`)],
        },
        {
            id: 'nfl-player-career',
            mirrors: 'js/nfl.js _loadNFLCareer + showNFLEspnPlayer (/api/nflcareer)',
            sources: [/\/api\/nflcareer/, /common\/v3\/sports\/football\/nfl\/athletes\/\d+\/stats/],
            needs: 'probe',
            resolve: passingLeader,
            route: c => `/api/nflcareer?id=${c.athleteId}`,
            paths: ['categories[].name', 'categories[].labels', 'categories[].seasons[].year', 'categories[].totals'],
            invariants: [L.predicate('found, with a passing category', d => (d && d.found && (d.categories || []).some(x => x.name === 'passing')) ? null : `found=${d && d.found} reason=${d && d.reason}`)],
        },
        {
            id: 'nfl-player-gamelog',
            mirrors: 'js/nfl.js _loadNFLGameLog, js/nflLiveGame.js Fantasy Watch (/api/nflgamelog)',
            sources: [/\/api\/nflgamelog/, /common\/v3\/sports\/football\/nfl\/athletes\/\d+\/gamelog/],
            needs: 'probe',
            resolve: passingLeader,
            route: c => `/api/nflgamelog?id=${c.athleteId}&season=${c.season}`,
            paths: ['columns[].label', 'columns[].name', 'games[].opp', 'games[].stats'],
            invariants: [L.predicate('found, with games', d => (d && d.found && (d.games || []).length) ? null : `found=${d && d.found} reason=${d && d.reason}`)],
        },
        {
            id: 'sleeper-players',
            mirrors: 'js/fantasy.js + js/nfl.js /api/sleeper players pool',
            route: () => '/api/sleeper?path=/v1/players/nfl',
            paths: [],
            invariants: [L.predicate('>= 1500 active players with full_name + position', data => {
                if (!data || typeof data !== 'object' || Array.isArray(data)) return 'not an object keyed by player id';
                const active = Object.values(data).filter(p => p && p.active && p.full_name && p.position);
                return active.length >= 1500 ? null : `only ${active.length} active players with full_name + position`;
            })],
        },
        {
            id: 'sleeper-trending',
            mirrors: 'js/nfl.js trending add/drop loader',
            route: () => '/api/sleeper?path=/v1/players/nfl/trending/add',
            paths: [],
            invariants: [L.predicate('non-empty array of {player_id, count}', data => {
                if (!Array.isArray(data) || data.length === 0) return 'empty or not an array';
                const bad = data.filter(x => !x || !x.player_id || typeof x.count !== 'number').length;
                return bad ? `${bad} entries missing player_id/count` : null;
            })],
        },
        {
            id: 'nfl-team-schedule',
            mirrors: 'js/nfl.js team page schedule (/teams/{abbr}/schedule); story source',
            sources: [/sports\/football\/nfl\/teams\/[^/?\s]+\/schedule/],
            route: () => '/api/nfl?path=/teams/kc/schedule',
            paths: [
                'team.abbreviation',
                'events[].id',
                'events[].date',
                'events[].competitions[0].competitors[].team.abbreviation',
                'events[].competitions[0].status.type.completed',
            ],
            invariants: [L.minCount('events', 16), L.completedScores()],
        },
        {
            id: 'nfl-team-statistics',
            mirrors: 'story source: ESPN team statistics',
            sources: [/sports\/football\/nfl\/teams\/[^/?\s]+\/statistics/],
            route: () => `${ESPN}/site/v2/sports/football/nfl/teams/kc/statistics`,
            paths: [
                'team.abbreviation',
                'results.stats.categories[].name',
                'results.stats.categories[].stats[].name',
                'results.stats.categories[].stats[].displayValue',
                'results.opponent[].name',
                'results.opponent[].stats[].name',
            ],
            invariants: [L.hasNames('results.stats.categories', ['passing', 'rushing', 'receiving', 'scoring'])],
        },
        {
            id: 'nfl-team',
            mirrors: 'story source: ESPN single-team record (Jets 5-9 story)',
            sources: [/sports\/football\/nfl\/teams\/\d+(\?|\s|$)/],
            route: () => `${ESPN}/site/v2/sports/football/nfl/teams/20`,
            paths: ['team.id', 'team.abbreviation', 'team.record.items[].summary', 'team.record.items[].stats[].name'],
            invariants: [
                L.predicate('total record: summary matches wins-losses(-ties)', data => {
                    const items = data?.team?.record?.items || [];
                    const total = items.find(i => i.type === 'total') || items[0];
                    if (!total) return 'no record item';
                    const stat = n => total.stats?.find(s => s.name === n)?.value;
                    const w = stat('wins'), l = stat('losses'), t = stat('ties') ?? 0;
                    if (![w, l, t].every(Number.isFinite)) return `missing numeric wins/losses (wins=${w}, losses=${l}, ties=${t})`;
                    if (w + l + t > 17) return `${w + l + t} decisions, more than a regular season holds`;
                    const want = t ? `${w}-${l}-${t}` : `${w}-${l}`;
                    return total.summary === want ? null : `summary ${total.summary} != ${want}`;
                }),
            ],
        },
        {
            id: 'nfl-core-athlete',
            mirrors: 'story source: ESPN core athlete (age, date of birth, experience; Calais Campbell story)',
            sources: [/leagues\/nfl\/athletes\/\d+(\?|\s|$)/],
            route: () => `${CORE}/athletes/11284`,
            paths: ['id', 'fullName', 'age', 'dateOfBirth', 'experience.years'],
            invariants: [L.predicate('age matches dateOfBirth', ageMatchesDob)],
        },
        {
            id: 'nfl-core-team-statistics',
            needs: 'probe',
            mirrors: 'story source: ESPN core team season statistics (team sacks)',
            sources: [/leagues\/nfl\/seasons\/\d+\/types\/\d+\/teams\/\d+\/statistics/],
            route: c => `${CORE}/seasons/${c.season}/types/2/teams/20/statistics`,
            paths: ['splits.categories[].name', 'splits.categories[].stats[].name', 'splits.categories[].stats[].value'],
            invariants: [
                L.hasNames('splits.categories', ['general', 'passing', 'rushing', 'receiving', 'defensive']),
                L.predicate('defensive has a numeric sacks total', data => {
                    const def = (data?.splits?.categories || []).find(c => c.name === 'defensive');
                    const v = (def?.stats || []).find(x => x.name === 'sacks')?.value;
                    return Number.isFinite(v) ? null : `defensive sacks is ${v}`;
                }),
            ],
        },
        {
            id: 'nflverse-games',
            mirrors: 'functions/_nflverse.js games.csv reader; story source',
            sources: [/nflverse-data\/releases\/download\/schedules\/games\.csv/],
            route: () => 'https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv',
            paths: [],
            invariants: [
                L.csvColumns(['game_id', 'season', 'game_type', 'week', 'gameday', 'away_team', 'away_score', 'home_team', 'home_score']),
                L.predicate('every regular season since 1999 is present with scored games', data => {
                    const scored = {};
                    for (const g of data?.rows || []) {
                        if (g.game_type === 'REG' && g.home_score !== '' && g.away_score !== '' && Number.isFinite(Number(g.home_score))) scored[g.season] = (scored[g.season] || 0) + 1;
                    }
                    const years = Object.keys(scored).map(Number);
                    if (!years.length) return 'no scored regular-season games';
                    const last = Math.max(...years);
                    for (let y = 1999; y < last; y++) if ((scored[y] || 0) < 240) return `season ${y} has ${scored[y] || 0} scored regular-season games`;
                    return null;
                }),
            ],
        },
        {
            id: 'nflverse-player-week',
            needs: 'probe',
            mirrors: 'story source: nflverse weekly player stats',
            // Stories cite a span of seasons as stats_player_week_{1999..2026}.csv.
            sources: [/nflverse-data\/releases\/download\/stats_player\/stats_player_week_(\d{4}|\{\d{4}\.\.\d{4}\})\.csv/],
            route: c => `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${c.season}.csv`,
            paths: [],
            invariants: [
                L.csvColumns(['player_id', 'player_display_name', 'position', 'season', 'week', 'season_type', 'team', 'attempts', 'passing_yards', 'passing_tds', 'rushing_yards', 'receiving_yards']),
                L.predicate('has quarterback rows for the season', data => {
                    const qbs = (data?.rows || []).filter(r => r.position === 'QB' && r.season_type === 'REG').length;
                    return qbs >= 32 ? null : `only ${qbs} regular-season QB rows`;
                }),
            ],
        },
        {
            // Stories derive margins after 3 quarters and fourth-quarter points
            // from the running score. A game's highest running total has to be
            // its final score in games.csv, and every finished game has to be here.
            id: 'nflverse-pbp',
            needs: 'probe',
            mirrors: 'story source: nflverse play-by-play',
            sources: [/nflverse-data\/releases\/download\/pbp\/play_by_play_\d{4}\.csv(\.gz)?/],
            resolve: async (c, fetchJson) => {
                const games = await csvRows(fetchJson, GAMES_CSV);
                return games ? { games: games.filter(g => g.season === String(c.season)) } : null;
            },
            route: c => `${NFLVERSE}/pbp/play_by_play_${c.season}.csv.gz`,
            paths: [],
            invariants: [
                L.csvColumns(['game_id', 'season', 'season_type', 'week', 'home_team', 'away_team', 'posteam', 'qtr', 'time', 'yardline_100', 'total_home_score', 'total_away_score']),
                L.predicate('every game\'s running score ends at its games.csv final, and no finished game is missing', (data, ctx) => {
                    const top = {};
                    for (const r of data?.rows || []) {
                        const t = top[r.game_id] = top[r.game_id] || { home: 0, away: 0 };
                        t.home = Math.max(t.home, Number(r.total_home_score) || 0);
                        t.away = Math.max(t.away, Number(r.total_away_score) || 0);
                    }
                    const ids = Object.keys(top);
                    if (!ids.length) return 'no plays';
                    const sched = new Map((ctx.games || []).map(g => [g.game_id, g]));
                    for (const id of ids) {
                        const g = sched.get(id);
                        if (!g) return `${id} is not in games.csv`;
                        if (g.home_score === '' || g.away_score === '') continue;
                        if (Number(g.home_score) !== top[id].home || Number(g.away_score) !== top[id].away) {
                            return `${id}: play-by-play ends ${top[id].away}-${top[id].home}, games.csv says ${g.away_score}-${g.home_score}`;
                        }
                    }
                    // The file is rebuilt nightly, so the last few days may not be in it yet.
                    const cutoff = new Date(Date.now() - 3 * 86400e3).toISOString().slice(0, 10);
                    const missing = (ctx.games || []).filter(g => g.home_score !== '' && g.gameday < cutoff && !top[g.game_id]);
                    return missing.length ? `${missing.length} finished game(s) missing, e.g. ${missing[0].game_id}` : null;
                }),
            ],
        },
        {
            id: 'nflverse-players',
            mirrors: 'story source: nflverse players (draft pick, rookie season)',
            sources: [/nflverse-data\/releases\/download\/players\/players\.csv/],
            route: () => `${NFLVERSE}/players/players.csv`,
            paths: [],
            invariants: [
                L.csvColumns(['gsis_id', 'display_name', 'position', 'birth_date', 'rookie_season', 'draft_year', 'draft_round', 'draft_pick', 'draft_team', 'latest_team']),
                L.predicate('one row per player, and every first round since 2000 is whole', data => {
                    const rows = data?.rows || [];
                    if (rows.length < 20000) return `only ${rows.length} players`;
                    const ids = new Set();
                    for (const r of rows) {
                        if (!r.gsis_id) return `${r.display_name} has no gsis_id`;
                        if (ids.has(r.gsis_id)) return `${r.gsis_id} appears twice`;
                        ids.add(r.gsis_id);
                    }
                    const picks = {};
                    for (const r of rows) {
                        if (r.draft_round !== '1' || Number(r.draft_year) < 2000) continue;
                        const n = Number(r.draft_pick);
                        if (!(n >= 1 && n <= 32)) return `${r.display_name} (${r.draft_year}) has first-round pick ${r.draft_pick}`;
                        const year = picks[r.draft_year] = picks[r.draft_year] || new Set();
                        if (year.has(n)) return `${r.draft_year} pick ${n} appears twice`;
                        year.add(n);
                    }
                    const years = Object.keys(picks).map(Number);
                    const latest = Math.max(...years);
                    if (latest < new Date().getUTCFullYear() - 1) return `newest first round is ${latest}`;
                    // A forfeited pick (2016, 2023) leaves 31.
                    for (let y = 2000; y <= latest; y++) if ((picks[y]?.size || 0) < 31) return `${y} has ${picks[y]?.size || 0} first-round picks`;
                    return null;
                }),
            ],
        },
        {
            id: 'nflverse-team-week',
            needs: 'probe',
            mirrors: 'story source: nflverse weekly team stats',
            sources: [/nflverse-data\/releases\/download\/stats_team\/stats_team_week_\d{4}\.csv/],
            resolve: async (c, fetchJson) => {
                const players = await csvRows(fetchJson, `${NFLVERSE}/stats_player/stats_player_week_${c.season}.csv`);
                return players ? { players } : null;
            },
            route: c => `${NFLVERSE}/stats_team/stats_team_week_${c.season}.csv`,
            paths: [],
            invariants: [
                L.csvColumns(['season', 'week', 'team', 'season_type', 'game_id', 'opponent_team', 'passing_yards', 'rushing_yards', 'def_sacks']),
                L.predicate('32 teams, and each game\'s yards equal its players\' weekly rows', (data, ctx) => {
                    const rows = data?.rows || [];
                    const teams = new Set(rows.filter(r => r.season_type === 'REG').map(r => r.team));
                    if (teams.size !== 32) return `${teams.size} teams with regular-season rows`;
                    const key = r => `${r.team} ${r.season_type} ${r.week}`;
                    const cols = ['passing_yards', 'rushing_yards'];
                    return totalsDisagree(rows, key, sumBy(ctx.players, key, cols), cols, r => `${r.team} week ${r.week}`);
                }),
            ],
        },
        {
            id: 'nflverse-player-reg',
            mirrors: 'story source: nflverse regular-season player totals',
            // Stories cite one season's file or a span of them.
            sources: [/nflverse-data\/releases\/download\/stats_player\/stats_player_reg_(\d{4}|\{\d{4}\.\.\d{4}\})\.csv/],
            resolve: async (c, fetchJson) => {
                const weeks = await csvRows(fetchJson, `${NFLVERSE}/stats_player/stats_player_week_${FINISHED_SEASON}.csv`);
                return weeks ? { weeks } : null;
            },
            route: () => `${NFLVERSE}/stats_player/stats_player_reg_${FINISHED_SEASON}.csv`,
            paths: [],
            invariants: [
                L.csvColumns(['player_id', 'player_display_name', 'position', 'season', 'season_type', 'recent_team', 'games', 'passing_yards', 'rushing_yards', 'receptions', 'receiving_yards', 'def_sacks']),
                L.predicate('every player\'s season totals equal the player\'s regular-season weekly rows', (data, ctx) => {
                    const rows = data?.rows || [];
                    if (rows.length < 1500) return `only ${rows.length} players`;
                    if (rows.some(r => r.season_type !== 'REG')) return 'has rows that are not regular season';
                    const cols = ['passing_yards', 'rushing_yards', 'receptions', 'receiving_yards', 'def_sacks'];
                    const key = r => r.player_id;
                    return totalsDisagree(rows, key, sumBy(ctx.weeks, key, cols, r => r.season_type === 'REG'), cols, r => r.player_display_name);
                }),
            ],
        },
        {
            id: 'nfl-starts',
            mirrors: 'functions/api/nflstarts.js + functions/_nflStarts.js; js/nfl.js _loadNFLStartHistory (derived stats #83, #98, #99, #105)',
            // A finished stretch (Jacksonville's first 8 games of 2026), so the
            // team's own line never moves; the comparison pool still grows.
            resolve: async (c, fetchJson) => {
                const res = await fetchJson(GAMES_CSV);
                const expected = res.json?.rows ? rederiveStart(res.json.rows, 'JAX', 2026, 8) : null;
                return expected ? { expected } : null;
            },
            route: () => '/api/nflstarts?team=JAX&season=2026&through=8',
            paths: ['record.w', 'record.l', 'pf', 'pa', 'diff', 'sequence', 'since', 'pool', 'diffAtLeast', 'diffAtMost', 'peers', 'fewerPoints.count', 'smallerDiff.count', 'sameSequence.count'],
            invariants: [
                L.predicate('the route agrees with a fresh computation from games.csv', (data, ctx) => {
                    const bad = Object.entries(ctx.expected || {})
                        .filter(([k, v]) => L.getAt(data, k) !== v)
                        .map(([k, v]) => `${k}: route says ${L.getAt(data, k)}, games.csv gives ${v}`);
                    return bad.length ? bad.join('; ') : null;
                }),
            ],
        },
        {
            id: 'nfl-fields-venues',
            needs: 'probe',
            mirrors: 'js/nflLiveGame.js _nlgFieldProfileFor (content/nfl/fields/index.json lookup)',
            route: scoreboard,
            paths: ['events[].competitions[0].venue.id'],
            invariants: [L.predicate('every non-neutral home venue has a researched field profile', data => {
                const missing = fields.missingFieldProfiles(data, fields.readFieldIndex());
                return missing.length ? `no field profile for ${missing.join(', ')}` : null;
            })],
        },
        {
            id: 'nfl-fields-surface',
            needs: 'final',
            mirrors: 'content/nfl/fields/*.json surface (cross-checked against ESPN gameInfo.venue.grass)',
            route: c => `/api/nfl?path=/summary&event=${c.finalId}`,
            paths: ['gameInfo.venue.id'],
            invariants: [L.predicate('field profile surface agrees with ESPN grass flag', data => fields.surfaceMismatch(data, fields.readFieldIndex()))],
        },
    ],
};
