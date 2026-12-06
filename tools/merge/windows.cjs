// Live-game windows for site merges (spec §1). A fixed calendar would block
// most evenings once NBA and NCAAB overlap, so this reads today's and
// yesterday's (ET) scoreboards; yesterday catches games running past midnight.
// GitHub's runners reach ESPN directly; only Cloudflare egress is blocked (D-176).
'use strict';
const ESPN = 'https://site.web.api.espn.com/apis/site/v2/sports';
const SOURCES = [
    { sport: 'nfl', url: d => `${ESPN}/football/nfl/scoreboard?dates=${d}` },
    { sport: 'ncaaf', url: d => `${ESPN}/football/college-football/scoreboard?dates=${d}&groups=80&limit=300` },
    { sport: 'ncaab', url: d => `${ESPN}/basketball/mens-college-basketball/scoreboard?dates=${d}&groups=50&limit=400` },
    { sport: 'wnba', url: d => `${ESPN}/basketball/wnba/scoreboard?dates=${d}` },
    { sport: 'nba', url: d => `${ESPN}/basketball/nba/scoreboard?dates=${d}` },
    { sport: 'mlb', mlb: true, url: d => `https://statsapi.mlb.com/api/v1/schedule?sportId=1&date=${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` },
];

const etDate = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' })
    .format(new Date(ms)).replace(/-/g, '');

function espnGames(json, sport) {
    return (json.events || []).map(e => ({ sport, name: e.shortName || e.name || '?', state: e.status?.type?.state, start: Date.parse(e.date) }));
}

function mlbGames(json) {
    const state = s => (s === 'Live' ? 'in' : s === 'Preview' ? 'pre' : 'post');
    return (json.dates || []).flatMap(d => d.games || []).map(g => ({
        sport: 'mlb',
        name: `${g.teams?.away?.team?.name} @ ${g.teams?.home?.team?.name}`,
        state: state(g.status?.abstractGameState),
        start: Date.parse(g.gameDate),
    }));
}

function windowVerdict(games, now, leadMinutes) {
    for (const g of games) {
        if (!['pre', 'in', 'post'].includes(g.state)) return { blocked: true, reason: `${g.sport.toUpperCase()} game in an unknown state: ${g.name}` };
        if (g.state === 'pre' && !Number.isFinite(g.start)) return { blocked: true, reason: `${g.sport.toUpperCase()} game has no start time: ${g.name}` };
        if (g.state === 'in') return { blocked: true, reason: `${g.sport.toUpperCase()} game live: ${g.name}` };
        const until = g.start - now;
        if (g.state === 'pre' && until <= leadMinutes * 60e3 && until > -3 * 3600e3) {
            return { blocked: true, reason: `${g.sport.toUpperCase()} game starts within ${leadMinutes} minutes: ${g.name}` };
        }
    }
    return { blocked: false, reason: `no game live or starting within ${leadMinutes} minutes` };
}

async function readWindow(fetchJson, now, leadMinutes) {
    const days = [...new Set([etDate(now), etDate(now - 86400e3)])];
    const games = [];
    for (const s of SOURCES) {
        for (const d of days) {
            let json;
            try { json = await fetchJson(s.url(d)); } catch (e) {
                return { blocked: true, reason: `could not read the ${s.sport} scoreboard (${e.message}); not merging site code` };
            }
            const list = s.mlb ? 'dates' : 'events';
            if (!json || typeof json !== 'object' || !Array.isArray(json[list])) {
                return { blocked: true, reason: `the ${s.sport} scoreboard has no ${list} list; not merging site code` };
            }
            try { games.push(...(s.mlb ? mlbGames(json) : espnGames(json, s.sport))); } catch (e) {
                return { blocked: true, reason: `could not parse the ${s.sport} scoreboard (${e.message}); not merging site code` };
            }
        }
    }
    return windowVerdict(games, now, leadMinutes);
}

async function fetchJsonLive(url) {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (SportStrata merge steward)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
}

module.exports = { SOURCES, espnGames, mlbGames, windowVerdict, readWindow, fetchJsonLive };
