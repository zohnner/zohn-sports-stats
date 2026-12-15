'use strict';
const L = require('../contract-lib.cjs');

// The FBS passing-yards leader for the probed season, for the player game log.
async function passingLeader(ctx, fetchJson) {
    const res = await fetchJson(`https://site.web.api.espn.com/apis/site/v3/sports/football/college-football/leaders?seasontype=2&limit=5&season=${ctx.season}`);
    const cat = (res.json?.leaders?.categories || []).find(c => c.name === 'passingYards');
    const id = cat?.leaders?.[0]?.athlete?.id;
    return id ? { athleteId: String(id) } : null;
}

const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football';
const scoreboard = d => `/api/ncaaf?path=/scoreboard&groups=80&dates=${d.yyyymmdd}`;

module.exports = {
    sport: 'ncaaf',
    gameDay: 6,
    // Live-confirmed regular-season Saturday event counts vary a lot outside the
    // meat of the schedule: week 1 (2025-08-30) had 62, but week 1 also covers the
    // ~5-game Week 0 Saturday (2025-08-23). ESPN's week numbering itself shifts by
    // year (2025-11-29 scoreboard: 16 regular-season weeks in leagues[0].calendar,
    // week 14 = rivalry Saturday/51 events, 15 = championships/6, 16 = Army-Navy/2;
    // 2026-09-26 scoreboard: only 15 regular-season weeks, so week 14 there is
    // championship Saturday 2026-12-05, ~6-12 events) — a fixed [2,14] would
    // false-FAIL in 2026. Championship week is always lastRegularWeek - 1, so the
    // reliable full-slate window is weeks 2 .. lastRegularWeek - 2 (2025: 2-14,
    // 2026: 2-13); 40 still catches the D-135 groups=80 regression (which returned ~25).
    fullSlateWeeks: { from: 2, lastMinus: 2 },
    probe: { route: scoreboard, read: L.readEspnScoreboard },
    contracts: [
        {
            // ESPN 403s the proxy from Cloudflare (D-176); this runs the real
            // browser fallback in js/config.js (D-204), as readers get it.
            id: 'ncaaf-player-gamelog',
            needs: 'probe',
            mirrors: 'js/ncaaf.js _loadNCAAFGameLog (/api/ncaafgamelog)',
            sources: [/\/api\/ncaafgamelog/, /college-football\/athletes\/\d+\/gamelog/],
            resolve: passingLeader,
            route: c => `/api/ncaafgamelog?id=${c.athleteId}&season=${c.season}`,
            paths: ['columns[].label', 'columns[].name', 'games[].opp', 'games[].stats'],
            invariants: [L.predicate('found, with games', d => (d && d.found && (d.games || []).length) ? null : `found=${d && d.found} reason=${d && d.reason}`)],
        },
        {
            id: 'ncaaf-scoreboard',
            needs: 'probe',
            mirrors: 'js/ncaaf.js fetchNCAAFScoreboard (groups=80, D-135), fetchNCAAFSeasonGames ranks (#169)',
            sources: [/college-football\/scoreboard/, /\/api\/ncaaf\?path=\/scoreboard/],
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
                L.minCount('events', 40, { fullSlateOnly: true }),
                L.numeric('events[].competitions[0].competitors[].score'),
            ],
        },
        {
            id: 'ncaaf-summary',
            needs: 'final',
            mirrors: 'js/ncaafLiveGame.js fetchNCAAFSummary; js/gameDay.js loadPoints (lead line)',
            sources: [/college-football\/summary/, /\/api\/ncaaf\?path=\/summary/],
            route: c => `/api/ncaaf?path=/summary&event=${c.finalId}`,
            paths: [
                'header.competitions[0].status.type.state',
                'header.competitions[0].competitors[].team.abbreviation',
                'header.competitions[0].competitors[].score',
                'boxscore.teams[].statistics[].name',
                'boxscore.teams[].statistics[].displayValue',
                'scoringPlays[].period.number',
                'scoringPlays[].clock.displayValue',
                'scoringPlays[].awayScore',
                'scoringPlays[].homeScore',
            ],
            invariants: [L.exactCount('boxscore.teams', 2)],
        },
        {
            id: 'ncaaf-standings',
            mirrors: 'js/ncaaf.js fetchNCAAFStandings',
            sources: [/college-football\/standings/, /\/api\/ncaafstandings/],
            route: c => c.season == null ? '/api/ncaafstandings' : `/api/ncaafstandings?season=${c.season}`,
            paths: [],
            invariants: [L.deepCount('entries', 120, { each: 'team.abbreviation' })],
        },
        {
            id: 'ncaaf-team-schedule',
            // seasontype=2: once the regular season ends the default list holds
            // only the postseason (Utah, 2026-12-15: 1 game), so the client's
            // game log reads this half (js/ncaaf.js _ncaafTeamSchedule).
            mirrors: 'js/ncaaf.js _ncaafTeamSchedule game log (/teams/{id}/schedule?seasontype=2); story source',
            sources: [/college-football\/teams\/[^/?\s]+\/schedule/],
            route: () => '/api/ncaaf?path=/teams/333/schedule&seasontype=2',
            paths: [
                'team.abbreviation',
                'events[].id',
                'events[].date',
                'events[].competitions[0].competitors[].team.id',
                'events[].competitions[0].status.type.completed',
            ],
            invariants: [L.minCount('events', 10), L.completedScores()],
        },
        {
            // Final 2024 committee ranking: finished data, so it can be pinned.
            id: 'ncaaf-core-rankings',
            mirrors: 'story source: ESPN core weekly rankings (committee 21, CFP seedings 22)',
            sources: [/leagues\/college-football\/seasons\/\d+\/types\/\d+\/weeks\/\d+\/rankings\/\d+/],
            route: () => `${CORE}/seasons/2024/types/2/weeks/16/rankings/21`,
            paths: ['name', 'type', 'ranks[].current', 'ranks[].team.$ref', 'ranks[].record.summary'],
            invariants: [
                L.exactCount('ranks', 25),
                L.predicate('2024 final committee top 4 is Oregon, Georgia, Texas, Penn State', data => {
                    const ids = (data?.ranks || []).slice(0, 4).map(r => (String(r.team?.$ref || '').match(/teams\/(\d+)/) || [])[1]);
                    return ids.join(',') === '2483,61,251,213' ? null : `top 4 team ids ${ids.join(',')}`;
                }),
            ],
        },
        {
            id: 'ncaaf-core-rankings-season',
            mirrors: 'story source: ESPN core season ranking index (every committee week of a season)',
            sources: [/leagues\/college-football\/seasons\/\d+\/rankings\/\d+/],
            route: () => `${CORE}/seasons/2014/rankings/21`,
            paths: ['id', 'type', 'rankings[].$ref'],
            invariants: [
                L.minCount('rankings', 6),
                L.predicate('every entry is a 2014 weekly committee ranking', data => {
                    const bad = (data?.rankings || []).filter(r => !/seasons\/2014\/types\/\d+\/weeks\/\d+\/rankings\/21/.test(r.$ref || ''));
                    return bad.length ? `${bad.length} entries are not 2014 weekly rankings/21` : null;
                }),
            ],
        },
        {
            // Utah's 2026 regular season is over, so these totals are fixed.
            id: 'ncaaf-core-athlete-statistics',
            mirrors: 'story source: ESPN core athlete season statistics (Utah 13-0 story)',
            sources: [/leagues\/college-football\/seasons\/\d+\/types\/\d+\/athletes\/\d+\/statistics/],
            route: () => `${CORE}/seasons/2026/types/2/athletes/5105849/statistics`,
            paths: ['splits.categories[].name', 'splits.categories[].stats[].name', 'splits.categories[].stats[].value'],
            invariants: [
                L.predicate('passing has completions, attempts, yards and touchdowns, completions <= attempts', data => {
                    const p = ((data?.splits?.categories || []).find(c => c.name === 'passing')?.stats || []);
                    const v = n => p.find(s => s.name === n)?.value;
                    const c = v('completions'), a = v('passingAttempts'), y = v('passingYards'), td = v('passingTouchdowns');
                    if (![c, a, y, td].every(Number.isFinite)) return `missing completions/passingAttempts/passingYards/passingTouchdowns (${c}/${a}/${y}/${td})`;
                    return c <= a ? null : `completions ${c} > attempts ${a}`;
                }),
            ],
        },
        {
            id: 'ncaaf-rankings',
            mirrors: 'js/ncaaf.js fetchNCAAFRankings; story source',
            sources: [/college-football\/rankings/, /\/api\/ncaaf\?path=\/rankings/],
            route: () => '/api/ncaaf?path=/rankings',
            paths: ['rankings[].name', 'rankings[].ranks[].current', 'rankings[].ranks[].team.id'],
            invariants: [
                L.minCount('rankings', 1),
                L.predicate('the AP poll lists 25 teams', data => {
                    const ap = (data?.rankings || []).find(r => r.type === 'ap' || /AP/.test(r.name || ''));
                    if (!ap) return 'no AP poll in the response';
                    return (ap.ranks || []).length === 25 ? null : `AP poll has ${(ap.ranks || []).length} teams`;
                }, { severity: 'warn' }),
                // js/cfpBracket.js parseRanking applies the playoff rules by
                // team id and conference group id. No committee poll (spring,
                // early fall) is not a failure.
                L.predicate('committee poll entries carry team id and conference group id', data => {
                    const cfp = (data?.rankings || []).find(r => /committee/i.test(r.name || ''));
                    if (!cfp) return null;
                    const bad = (cfp.ranks || []).filter(x => !x.team?.id || !(x.team?.groups?.id || x.conference));
                    return bad.length ? `${bad.length} committee entries lack team.id or conference` : null;
                }),
            ],
        },
        {
            id: 'ncaaf-cfp-games',
            mirrors: 'js/ncaaf.js loadNCAAFPlayoffData; js/cfpBracket.js parseGames/bracket',
            sources: [/\/api\/ncaaf\?path=\/scoreboard[^ ]*seasontype=3/],
            // The season's games appear (teams TBD) around Selection Day; before
            // that, check last season's real bracket so the shape stays covered.
            route: c => `/api/ncaaf?path=/scoreboard&groups=80&seasontype=3&week=999&dates=${c.season == null ? 2025 : c.season}`,
            paths: ['events[].id', 'events[].competitions[].notes[].headline', 'events[].competitions[].competitors[].team.id'],
            invariants: [
                L.predicate('playoff games each name their round', data => {
                    const evs = data?.events || [];
                    if (!evs.length) return null;
                    const bad = evs.filter(e => !/College Football Playoff (First Round|Quarterfinal|Semifinal|National Championship)/i
                        .test(e.competitions?.[0]?.notes?.[0]?.headline || ''));
                    return bad.length ? `${bad.length} of ${evs.length} games have no CFP round headline` : null;
                }),
                L.predicate('a decided playoff team carries its seed as curatedRank 1-12', data => {
                    const teams = (data?.events || []).flatMap(e => e.competitions?.[0]?.competitors || [])
                        .filter(c => Number(c.team?.id) > 0);
                    const bad = teams.filter(c => !(c.curatedRank?.current >= 1 && c.curatedRank.current <= 12));
                    return bad.length ? `${bad.length} playoff teams without a 1-12 seed` : null;
                }),
                L.predicate('a full bracket has 11 games', data => {
                    const n = (data?.events || []).length;
                    return n === 0 || n === 11 ? null : `${n} playoff games (expected 11)`;
                }, { severity: 'warn' }),
            ],
        },
        {
            id: 'ncaaf-leaders',
            mirrors: 'js/ncaaf.js /api/ncaafstats leaders loader; functions/ncaaf/leaders.js (/ncaaf/leaders) and tools/espn-snapshots.cjs leaders-ncaaf',
            route: c => c.season == null ? '/api/ncaafstats' : `/api/ncaafstats?season=${c.season}`,
            paths: ['categories[].key', 'categories[].leaders[].id', 'categories[].leaders[].name', 'categories[].leaders[].value'],
            invariants: [L.minCount('categories', 5), L.eachNonEmpty('categories[].leaders')],
        },
    ],
};
