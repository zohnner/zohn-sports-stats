'use strict';
const L = require('../contract-lib.cjs');

const SITE = 'https://site.web.api.espn.com/apis';

// groups=50 is Division I. Without it ESPN returns a ranked-leaning subset
// (17 games instead of 132 on a real Saturday), the same class as D-135.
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
            mirrors: 'js/ncaab.js fetchNCAABGameSummary (js/bballLiveGame.js)',
            sources: [/mens-college-basketball\/summary/, /\/api\/ncaab\?path=\/summary/],
            route: c => `/api/ncaab?path=/summary&event=${c.finalId}`,
            paths: [
                'header.competitions[0].status.type.state',
                'header.competitions[0].competitors[].homeAway',
                'header.competitions[0].competitors[].team.abbreviation',
                'header.competitions[0].competitors[].score',
                'boxscore.teams[].team.abbreviation',
            ],
            invariants: [L.exactCount('boxscore.teams', 2)],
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
