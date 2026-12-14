'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const L = require('../contract-lib.cjs');

// Same loader as nba.cjs: run the real js/bballGameMath.js so the contract
// checks the math readers get, not a copy of it.
let _site = null;
function siteMath() {
    if (!_site) {
        const ctx = {};
        ctx.globalThis = ctx;
        vm.createContext(ctx);
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'bballGameMath.js'), 'utf8'), ctx);
        _site = vm.runInContext('BballMath', ctx);
    }
    return _site;
}

// Biggest lead per side from the play-by-play (BballMath.leads, the Game
// Center's numbers and the largest-deficit stat in #258) must equal ESPN's own
// boxscore largestLead. A side that never led reads 0 on ESPN, null in leads().
function leadsMatchBox(data) {
    const plays = data?.plays || [];
    if (!plays.length) return null;
    if (!plays.some(p => Number.isFinite(p.homeScore) && Number.isFinite(p.awayScore))) return `${plays.length} plays but none carries a numeric homeScore/awayScore`;
    const comp = data?.header?.competitions?.[0];
    const side = ha => comp?.competitors?.find(c => c.homeAway === ha)?.team?.id;
    const box = id => {
        const t = (data?.boxscore?.teams || []).find(x => String(x.team?.id) === String(id));
        const s = (t?.statistics || []).find(x => x.name === 'largestLead');
        return s ? Number(s.displayValue) : NaN;
    };
    const l = siteMath().leads(plays);
    const bad = [];
    for (const ha of ['home', 'away']) {
        const want = box(side(ha));
        const got = l[ha] ? l[ha].lead : 0;
        if (!Number.isFinite(want)) bad.push(`${ha} has no boxscore largestLead`);
        else if (got !== want) bad.push(`${ha} biggest lead ${got} from plays, ESPN largestLead ${want}`);
    }
    return bad.length ? bad.join('; ') : null;
}

const SITE = 'https://site.web.api.espn.com/apis';

// groups=50 is Division I. Without it ESPN returns a ranked-leaning subset
// (17 games instead of 132 on a real Saturday), the same class as D-135.
const CORE = 'https://sports.core.api.espn.com/v2/sports/basketball/leagues/mens-college-basketball';
const scoreboard = d => `/api/ncaab?path=/scoreboard&groups=50&limit=400&dates=${d.yyyymmdd}`;

module.exports = {
    sport: 'ncaab',
    gameDay: 6,
    probe: { route: scoreboard, read: L.readEspnScoreboard },
    contracts: [
        {
            id: 'ncaab-scoreboard',
            needs: 'probe',
            mirrors: 'js/ncaab.js fetchNCAABScoreboard (groups=50), fetchNCAABSeasonGames ranks (#169)',
            sources: [/mens-college-basketball\/scoreboard/, /\/api\/ncaab\?path=\/scoreboard/],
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
                // Points by period, the home card's core sample (D-251).
                'events[].competitions[0].competitors[].linescores[].value',
                // Rank at kickoff (99 = unranked), read by the Rankings page's ranked-games list (#169).
                'events[].competitions[0].competitors[].curatedRank.current',
            ],
            invariants: [
                // A regular-season Saturday runs 60-150 Division I games; holiday
                // Saturdays run far fewer, so the floor only warns.
                L.minCount('events', 30, { fullSlateOnly: true, severity: 'warn' }),
                L.numeric('events[].competitions[0].competitors[].score'),
            ],
        },
        {
            id: 'ncaab-summary',
            needs: 'final',
            mirrors: 'js/ncaab.js fetchNCAABGameSummary (js/bballLiveGame.js); js/gameDay.js loadPoints (lead line)',
            sources: [/mens-college-basketball\/summary/, /\/api\/ncaab\?path=\/summary/],
            route: c => `/api/ncaab?path=/summary&event=${c.finalId}`,
            paths: [
                'header.competitions[0].status.type.state',
                'header.competitions[0].competitors[].homeAway',
                'header.competitions[0].competitors[].team.abbreviation',
                'header.competitions[0].competitors[].score',
                'boxscore.teams[].team.abbreviation',
                'plays[].homeScore',
                'plays[].awayScore',
                'plays[].scoringPlay',
                'plays[].period.number',
                'plays[].clock.displayValue',
            ],
            invariants: [
                L.exactCount('boxscore.teams', 2),
                L.predicate('biggest lead per side from the plays matches ESPN largestLead (#258)', leadsMatchBox),
            ],
        },
        {
            id: 'ncaab-rankings',
            mirrors: 'js/ncaab.js fetchNCAABRankings',
            sources: [/mens-college-basketball\/rankings/, /\/api\/ncaab\?path=\/rankings/],
            route: () => '/api/ncaab?path=/rankings',
            paths: ['rankings[].name', 'rankings[].ranks[].current', 'rankings[].ranks[].team.id'],
            invariants: [
                L.minCount('rankings', 1),
                L.predicate('the AP poll lists 25 teams', data => {
                    const ap = (data?.rankings || []).find(r => r.type === 'ap' || /AP/.test(r.name || ''));
                    if (!ap) return 'no AP poll in the response';
                    return (ap.ranks || []).length === 25 ? null : `AP poll has ${(ap.ranks || []).length} teams`;
                }, { severity: 'warn' }),
            ],
        },
        {
            id: 'ncaab-leaders-v3',
            mirrors: 'functions/api/ncaabstats.js + js/config.js _espnLeadersResponse (ncaab-leaders view, /ncaab/leaders); story source',
            sources: [/site\/v3\/sports\/basketball\/mens-college-basketball\/leaders/],
            // limit=5 is what the site asks for first (js/config.js _espnLeadersResponse,
            // functions/api/ncaabstats.js). Without it the endpoint can 500 persistently
            // (2026-11-18 ~05:05 UTC: four unlimited tries 500, two limit=5 tries 200).
            route: c => `https://site.web.api.espn.com/apis/site/v3/sports/basketball/mens-college-basketball/leaders?${c.season == null ? '' : `season=${c.season}&seasontype=2&`}limit=5`,
            paths: [
                'leaders.categories[].name',
                'leaders.categories[].leaders[].value',
                'leaders.categories[].leaders[].displayValue',
                'leaders.categories[].leaders[].athlete.id',
                'leaders.categories[].leaders[].athlete.displayName',
                'leaders.categories[].leaders[].team.abbreviation',
            ],
            invariants: [
                L.hasNames('leaders.categories', ['pointsPerGame', 'reboundsPerGame', 'assistsPerGame', 'stealsPerGame', 'blocksPerGame', '3PointsMadePerGame']),
                L.eachNonEmpty('leaders.categories[].leaders'),
            ],
        },
        {
            id: 'ncaab-athlete-gamelog',
            mirrors: 'story source: ESPN common/v3 athlete game log',
            sources: [/sports\/basketball\/mens-college-basketball\/athletes\/\d+\/gamelog/],
            needs: 'probe',
            // The scoring leader, so the route is checked against a player
            // certain to have games this season.
            resolve: async (c, fetchJson) => {
                const res = await fetchJson(`${SITE}/site/v3/sports/basketball/mens-college-basketball/leaders?season=${c.season}&seasontype=2&limit=5`);
                const cat = (res.json?.leaders?.categories || []).find(x => x.name === 'pointsPerGame');
                const id = cat?.leaders?.[0]?.athlete?.id;
                return id ? { athleteId: id } : null;
            },
            route: c => `${SITE}/common/v3/sports/basketball/mens-college-basketball/athletes/${c.athleteId}/gamelog?season=${c.season}`,
            paths: ['labels', 'names', 'seasonTypes[].displayName', 'seasonTypes[].categories[].events[].eventId', 'seasonTypes[].categories[].events[].stats'],
            invariants: [
                L.hasNames('labels', ['MIN', 'PTS', 'REB', 'AST']),
                L.hasNames('names', ['minutes', 'points', 'totalRebounds', 'assists']),
                L.predicate('every game row has one stat per label and a dated event', data => {
                    const width = (data?.labels || []).length;
                    let rows = 0;
                    for (const st of data?.seasonTypes || []) {
                        for (const cat of st.categories || []) {
                            for (const ev of cat.events || []) {
                                rows++;
                                if (!Array.isArray(ev.stats) || ev.stats.length !== width) return `event ${ev.eventId} has ${ev.stats?.length} stats for ${width} labels`;
                                if (!data.events?.[ev.eventId]?.gameDate) return `event ${ev.eventId} has no date`;
                            }
                        }
                    }
                    return rows ? null : 'no game rows for the scoring leader';
                }),
            ],
        },
        {
            id: 'ncaab-core-athlete-statistics',
            mirrors: 'story source: ESPN core athlete season statistics (Pitt and Vanderbilt 10-0 stories)',
            sources: [/leagues\/mens-college-basketball\/seasons\/\d+\/types\/\d+\/athletes\/\d+\/statistics/],
            needs: 'probe',
            resolve: async (c, fetchJson) => {
                const res = await fetchJson(`${SITE}/site/v3/sports/basketball/mens-college-basketball/leaders?season=${c.season}&seasontype=2&limit=5`);
                const cat = (res.json?.leaders?.categories || []).find(x => x.name === 'pointsPerGame');
                const id = cat?.leaders?.[0]?.athlete?.id;
                return id ? { athleteId: id } : null;
            },
            route: c => `${CORE}/seasons/${c.season}/types/2/athletes/${c.athleteId}/statistics`,
            paths: ['splits.categories[].name', 'splits.categories[].stats[].name', 'splits.categories[].stats[].value'],
            invariants: [
                L.predicate('general has gamesPlayed, offensive has points + avgPoints, and avgPoints = points / games', data => {
                    const cat = n => ((data?.splits?.categories || []).find(c => c.name === n)?.stats || []);
                    const v = (c, n) => cat(c).find(s => s.name === n)?.value;
                    const gp = v('general', 'gamesPlayed'), pts = v('offensive', 'points'), avg = v('offensive', 'avgPoints');
                    if (![gp, pts, avg].every(Number.isFinite)) return `missing gamesPlayed/points/avgPoints (${gp}/${pts}/${avg})`;
                    return gp === 0 || Math.abs(pts / gp - avg) < 0.05 ? null : `avgPoints ${avg} != ${pts}/${gp}`;
                }),
            ],
        },
        {
            id: 'ncaab-core-team-leaders',
            mirrors: 'story source: ESPN core team leaders',
            sources: [/leagues\/mens-college-basketball\/seasons\/\d+\/types\/\d+\/teams\/\d+\/leaders/],
            needs: 'probe',
            route: c => `${CORE}/seasons/${c.season}/types/2/teams/150/leaders`,
            paths: ['categories[].name', 'categories[].leaders[].value', 'categories[].leaders[].athlete.$ref'],
            invariants: [
                L.hasNames('categories', ['pointsPerGame', 'reboundsPerGame', 'assistsPerGame']),
                // Stories cite the first entry as the team leader. ESPN appends
                // unqualified players unsorted after the qualified ones.
                L.predicate('the first pointsPerGame leader has the highest value', data => {
                    const vals = ((data?.categories || []).find(c => c.name === 'pointsPerGame')?.leaders || []).map(l => l.value);
                    if (!vals.length || !vals.every(Number.isFinite)) return 'no numeric pointsPerGame leaders';
                    return vals[0] === Math.max(...vals) ? null : `first ${vals[0]} but max ${Math.max(...vals)}`;
                }),
            ],
        },
        {
            id: 'ncaab-team-schedule',
            mirrors: 'story source: ESPN team schedule (js/ncaab.js power-rankings meta reads the same route family)',
            sources: [/mens-college-basketball\/teams\/[^/?\s]+\/schedule/],
            route: () => '/api/ncaab?path=/teams/150/schedule',
            paths: [
                'team.abbreviation',
                'events[].id',
                'events[].date',
                'events[].competitions[0].competitors[].team.id',
                'events[].competitions[0].status.type.completed',
            ],
            invariants: [L.minCount('events', 20), L.completedScores()],
        },
        {
            id: 'ncaab-team',
            mirrors: 'story source: ESPN single-team record (opponent W-L in the Indiana 10-0 story)',
            sources: [/mens-college-basketball\/teams\/\d+\/?(\s|$|\?)/],
            route: () => '/api/ncaab?path=/teams/150',
            paths: ['team.id', 'team.abbreviation', 'team.record.items[].type', 'team.record.items[].stats[].name'],
            invariants: [
                L.predicate('the total record has wins and losses matching its summary', data => {
                    const total = (data?.team?.record?.items || []).find(i => i.type === 'total');
                    if (!total) return 'no total record item';
                    const stat = n => total.stats?.find(s => s.name === n)?.value;
                    const w = stat('wins'), l = stat('losses');
                    if (!Number.isFinite(w) || !Number.isFinite(l)) return `wins/losses not numeric (${w}/${l})`;
                    return total.summary === `${w}-${l}` ? null : `summary ${total.summary} != ${w}-${l}`;
                }),
            ],
        },
        {
            id: 'ncaab-standings',
            mirrors: 'js/ncaab.js fetchNCAABStandings',
            sources: [/mens-college-basketball\/standings/, /\/api\/ncaabstandings/],
            route: c => (c.season == null ? '/api/ncaabstandings' : `/api/ncaabstandings?season=${c.season}`),
            paths: [],
            invariants: [L.deepCount('entries', 300, { each: 'team.id' })],
        },
    ],
};
