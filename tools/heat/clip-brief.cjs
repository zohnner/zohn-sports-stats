#!/usr/bin/env node
// Clip briefs (D-235). For each strong heat-monitor candidate, a short brief
// the owner can cut a clip from: what happened, why it's spreading, where the
// footage is (show and segment), and the matching stat line from ESPN, the
// same upstream the site reads, with its source.
//
//   node tools/heat/clip-brief.cjs REPORT.json [--out BRIEFS.jsonl]
//
// Adds `brief` to each strong candidate in REPORT.json (in place), which
// heat-alert.cjs renders into the phone-push alert, and appends one line per
// brief to BRIEFS.jsonl for the heat-feed branch.
//
// The footage is the owner's to find and cut locally. This only links to the
// show's own upload; it never downloads, rips or re-hosts video.
//
// A stat line is given only when the name resolves to exactly one athlete in
// the candidate's league. Anything ambiguous or unanswered says why, instead
// of guessing at a player.
const fs = require('node:fs');

const SEARCH = 'https://site.web.api.espn.com/apis/search/v2';
// byAbbr: ESPN's /teams/{x} takes the abbreviation (pro leagues); college needs
// the team id. endYear: ESPN labels the season by the year it ends (NBA's
// 2026-27 is season=2027, checked live 2026-12-06).
const LEAGUE = {
    nfl: { uid: 'l:28', path: 'football/nfl', seasonStartMonth: 9, byAbbr: true },
    ncaaf: { uid: 'l:23', path: 'football/college-football', seasonStartMonth: 8 },
    nba: { uid: 'l:46', path: 'basketball/nba', seasonStartMonth: 10, byAbbr: true, endYear: true, perGame: true },
};
const FAMILY = {
    google_news: 'Google News', espn: 'ESPN', yahoo: 'Yahoo Sports', cbs: 'CBS Sports',
    trends: 'Google Trends', shows: 'a show upload', reddit: 'Reddit',
};
const TIMEOUT_MS = 12000;

// Strong: three or more independent source families, or a show segment exists
// (the footage is already out there to cut).
const isStrong = c => (c.sourceCount || 0) >= 3 || (c.showUploads || []).some(u => u.namesEntity !== false);

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
const fmt = n => (Number.isInteger(n) ? n.toLocaleString('en-US') : String(Math.round(n * 10) / 10));

function etParts(now) {
    const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).format(now).split('-').map(Number);
    return { y, m };
}
function seasonFor(sport, now) {
    const { y, m } = etParts(now);
    const start = m >= LEAGUE[sport].seasonStartMonth ? y : y - 1;
    return LEAGUE[sport].endYear ? start + 1 : start;
}

// ---------- why it's spreading ----------

function whyLine(c) {
    const shows = [...new Set((c.showUploads || []).map(u => u.show))];
    const fams = (c.sourceFamilies || []).map(f => {
        if (f === 'trends') return 'Google Trends (a search spike)';
        if (f === 'shows') return shows.length ? `${shows.join(' and ')} (already on air)` : 'a show upload';
        return FAMILY[f] || f;
    });
    return `${c.sourceCount} independent source families within ${c.windowMinutes} minutes: ${fams.join(', ') || 'news feeds'}. ${c.mentionCount} mentions so far.`;
}

// ---------- footage ----------

// Only a clip whose title names the person is their footage. One that matched
// through its description alone (a Heyward segment that mentions McCarthy) is
// counted in `offTopic`, never linked.
function footage(c) {
    const all = c.showUploads || [];
    const onTopic = all.filter(u => u.namesEntity !== false);
    const uploads = onTopic.slice(0, 3).map(u => ({
        show: u.show, title: u.title, url: u.url,
        note: u.fullShow ? 'full show: find the moment in it' : 'segment upload',
    }));
    return { uploads, search: uploads.length ? [] : (c.searchHints || []), offTopic: all.length - onTopic.length };
}

// ---------- stat line ----------

async function getJson(fetchImpl, url) {
    const r = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (SportStrata heat monitor)' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) throw new Error(`${r.status} from ${new URL(url).hostname}`);
    return r.json();
}

// Exactly one athlete with this exact name in this league, or a reason.
async function findAthlete(fetchImpl, name, sport) {
    const j = await getJson(fetchImpl, `${SEARCH}?query=${encodeURIComponent(name)}&limit=10&type=player`);
    const all = (j.results || []).filter(r => r.type === 'player').flatMap(r => r.contents || []);
    const hits = all.filter(c => norm(c.displayName) === norm(name) && String(c.uid || '').split('~').includes(LEAGUE[sport].uid));
    const ids = [...new Set(hits.map(h => (/~a:(\d+)/.exec(h.uid) || [])[1]).filter(Boolean))];
    if (ids.length === 1) return { id: ids[0], team: hits[0].subtitle || '' };
    return { reason: ids.length ? `${ids.length} ${sport.toUpperCase()} athletes are named ${name}` : `no ${sport.toUpperCase()} athlete named ${name} in ESPN's search` };
}

// Counting stats only: a rate (completion %, rating, average) can't be summed.
const SUM = ['completions', 'passingAttempts', 'passingYards', 'passingTouchdowns', 'interceptions',
    'rushingAttempts', 'rushingYards', 'rushingTouchdowns', 'receptions', 'receivingYards', 'receivingTouchdowns',
    'totalTackles', 'sacks', 'passesDefended', 'fumblesForced',
    'points', 'totalRebounds', 'assists', 'steals', 'blocks'];

// Basketball reads as per-game averages over the season, and a box-score line
// for the last game.
function bballLine(t, games) {
    const avg = k => fmt(Math.round((t[k] || 0) / Math.max(1, games) * 10) / 10);
    return games === 1
        ? `${fmt(t.points || 0)} pts, ${fmt(t.totalRebounds || 0)} reb, ${fmt(t.assists || 0)} ast`
        : `${avg('points')} PPG, ${avg('totalRebounds')} RPG, ${avg('assists')} APG`;
}

function groupLine(t, isPasser) {
    const out = [];
    if (isPasser) {
        out.push(`${fmt(t.completions)}/${fmt(t.passingAttempts)}, ${fmt(t.passingYards)} pass yds, ${fmt(t.passingTouchdowns)} TD, ${fmt(t.interceptions)} INT`);
        if (t.rushingYards >= 100 || t.rushingTouchdowns > 0) out.push(`${fmt(t.rushingYards)} rush yds, ${fmt(t.rushingTouchdowns)} rush TD`);
        return out.join('; ');
    }
    if (t.rushingAttempts > 0) out.push(`${fmt(t.rushingAttempts)} car, ${fmt(t.rushingYards)} rush yds, ${fmt(t.rushingTouchdowns)} TD`);
    if (t.receptions > 0) out.push(`${fmt(t.receptions)} rec, ${fmt(t.receivingYards)} rec yds, ${fmt(t.receivingTouchdowns)} TD`);
    if (t.totalTackles > 0) out.push(`${fmt(t.totalTackles)} tackles, ${fmt(t.sacks)} sacks, ${fmt(t.interceptions)} INT`);
    return out.join('; ');
}

// The regular-season game log: games, summed counting stats, the last game.
function summarizeGamelog(g, sport = 'nfl') {
    const names = g.names || [];
    const events = g.events || {};
    const games = [];
    for (const st of g.seasonTypes || []) {
        if (!/regular/i.test(st.displayName || '')) continue;
        for (const cat of st.categories || []) {
            for (const ev of cat.events || []) {
                if (!Array.isArray(ev.stats) || !ev.stats.length) continue;
                const meta = events[ev.eventId || ev.id] || {};
                const row = {};
                names.forEach((n, i) => { if (SUM.includes(n) && row[n] === undefined) row[n] = num(ev.stats[i]); });
                games.push({ row, date: meta.gameDate || '', opp: (meta.opponent && meta.opponent.abbreviation) || '', atVs: meta.atVs || '', res: meta.gameResult || '', score: meta.score || '' });
            }
        }
    }
    if (!games.length) return null;
    games.sort((a, b) => (a.date < b.date ? -1 : 1));
    const total = Object.fromEntries(SUM.map(k => [k, games.reduce((s, x) => s + (x.row[k] || 0), 0)]));
    const last = games[games.length - 1];
    if (LEAGUE[sport] && LEAGUE[sport].perGame) {
        return { games: games.length, total, isPasser: false, season: bballLine(total, games.length), last: { ...last, line: bballLine(last.row, 1) } };
    }
    const isPasser = total.passingAttempts >= games.length * 5;
    return { games: games.length, total, isPasser, season: groupLine(total, isPasser), last: { ...last, line: groupLine(last.row, isPasser) } };
}

async function playerStat(fetchImpl, entity, now) {
    const league = LEAGUE[entity.sport];
    if (!league) return { reason: `no stat source for ${entity.sport || 'this sport'} yet` };
    const who = await findAthlete(fetchImpl, entity.name, entity.sport);
    if (!who.id) return { reason: who.reason };
    const season = seasonFor(entity.sport, now);
    const url = `https://site.web.api.espn.com/apis/common/v3/sports/${league.path}/athletes/${who.id}/gamelog?season=${season}`;
    const s = summarizeGamelog(await getJson(fetchImpl, url), entity.sport);
    const label = league.endYear ? `${season - 1}-${String(season).slice(2)}` : String(season);
    if (!s || !s.season) return { reason: `${entity.name} has no ${label} regular-season stats in ESPN's game log` };
    const lastWhen = s.last.date ? s.last.date.slice(0, 10) : '';
    return {
        line: `${label} regular season, ${s.games} game${s.games === 1 ? '' : 's'}: ${s.season}`,
        last: s.last.line ? `Last game${lastWhen ? ` (${lastWhen}` : ''}${s.last.opp ? `, ${s.last.atVs} ${s.last.opp}` : ''}${s.last.res ? `, ${s.last.res} ${s.last.score}` : ''}${lastWhen ? ')' : ''}: ${s.last.line}` : '',
        team: who.team,
        source: url,
        note: league.perGame ? 'Per-game averages from the game log\'s rows.' : 'Season totals summed from the per-game rows (counting stats only).',
    };
}

// NFL by abbreviation. College by ESPN team id: college abbreviations collide
// ("OSU" answers as Ohio State Newark, not Ohio State), so a college entry
// needs `teamId`, and the abbreviation ESPN returns must match the entry's.
async function teamStat(fetchImpl, abbr, sport, teamId) {
    const league = LEAGUE[sport];
    if (!league || !/^[A-Z]{2,5}$/.test(String(abbr || ''))) return { reason: 'no team to read a record for' };
    if (!league.byAbbr && !/^\d{1,6}$/.test(String(teamId || ''))) return { reason: `college team ${abbr} needs "teamId" in the watch list (abbreviations collide)` };
    const key = league.byAbbr ? abbr : teamId;
    const url = `https://site.api.espn.com/apis/site/v2/sports/${league.path}/teams/${key}`;
    const t = (await getJson(fetchImpl, url)).team || {};
    if (t.abbreviation && t.abbreviation !== abbr) return { reason: `ESPN team ${key} is ${t.abbreviation}, not ${abbr}; check the watch list` };
    const items = (t.record && t.record.items) || [];
    const pick = type => (items.find(i => i.type === type) || {}).summary;
    if (!pick('total')) return { reason: `ESPN has no record for ${abbr}` };
    const home = pick('home') && pick('road') ? ` (home ${pick('home')}, road ${pick('road')})` : '';
    return { line: `${t.displayName || abbr}: ${pick('total')}${home}`, source: url };
}

// Coaches and owners aren't players: their stat is their team's record.
const TEAM_KINDS = new Set(['coach', 'owner']);

async function statLine(c, { fetchImpl = fetch, now = new Date() } = {}) {
    const e = c.entity || {};
    try {
        if (e.kind === 'team') return await teamStat(fetchImpl, e.team, e.sport, e.teamId);
        if (TEAM_KINDS.has(e.kind)) return e.team ? await teamStat(fetchImpl, e.team, e.sport, e.teamId) : { reason: `${e.kind} with no team in the watch list (add "team" to the entry to get its record)` };
        return await playerStat(fetchImpl, e, now);
    } catch (err) {
        return { reason: `stat source didn't answer (${String(err && err.message || err).slice(0, 80)})` };
    }
}

async function briefFor(c, opts) {
    return {
        what: c.headline,
        why: whyLine(c),
        footage: footage(c),
        stat: await statLine(c, opts),
    };
}

async function addBriefs(report, opts = {}) {
    const out = [];
    for (const c of (report && report.candidates) || []) {
        if (!isStrong(c)) continue;
        c.brief = await briefFor(c, opts);
        out.push({ id: c.id, firedAt: c.firedAt, entity: c.entity, event: c.event, brief: c.brief });
    }
    return out;
}

module.exports = { isStrong, whyLine, footage, findAthlete, summarizeGamelog, statLine, teamStat, addBriefs, seasonFor, norm };

if (require.main === module) {
    (async () => {
        const argv = process.argv.slice(2);
        const file = argv.find(a => !a.startsWith('--'));
        const oi = argv.indexOf('--out');
        if (!file) { console.error('usage: clip-brief.cjs REPORT.json [--out BRIEFS.jsonl]'); process.exitCode = 1; return; }
        const report = JSON.parse(fs.readFileSync(file, 'utf8'));
        const briefs = await addBriefs(report);
        fs.writeFileSync(file, JSON.stringify(report, null, 2));
        if (oi >= 0 && argv[oi + 1] && briefs.length) fs.appendFileSync(argv[oi + 1], briefs.map(b => JSON.stringify(b)).join('\n') + '\n');
        console.error(`${briefs.length} clip brief(s)`);
    })().catch(e => { console.error(e.message); process.exitCode = 1; });
}
