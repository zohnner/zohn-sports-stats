// ============================================================
// Clip briefs (D-235): tools/heat/clip-brief.cjs and their block in the heat
// alert. No network: ESPN is a fake fetch.
// Run: node --test tests/clipBrief.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../tools/heat/clip-brief.cjs');
const { alertComment } = require('../tools/heat/heat-alert.cjs');

const NOW = new Date('2026-12-02T15:00:00Z');
const cand = (o = {}) => ({
    id: 'x', firedAt: '2026-12-02T14:50:00Z', entity: { name: 'Aaron Rodgers', kind: 'qb', sport: 'nfl', team: null },
    event: 'remarks', headline: 'Rodgers on the Steelers loss', sourceFamilies: ['google_news', 'cbs', 'shows'], sourceCount: 3,
    mentionCount: 7, windowMinutes: 25, firstSeenAt: '2026-12-02T14:30:00Z', score: 43,
    showUploads: [{ show: 'The Pat McAfee Show', title: 'Aaron Rodgers on the loss', url: 'https://www.youtube.com/watch?v=abc', fullShow: false }],
    sources: [], searchHints: ['Aaron Rodgers press conference'], ...o,
});

const NAMES = ['completions', 'passingAttempts', 'passingYards', 'completionPct', 'passingTouchdowns', 'interceptions', 'QBRating', 'rushingAttempts', 'rushingYards', 'rushingTouchdowns'];
const GAMELOG = {
    names: NAMES,
    events: {
        1: { gameDate: '2026-11-15T18:00Z', opponent: { abbreviation: 'CLE' }, atVs: 'vs', gameResult: 'W', score: '24-10' },
        2: { gameDate: '2026-11-22T18:00Z', opponent: { abbreviation: 'PHI' }, atVs: '@', gameResult: 'L', score: '19-16' },
        3: { gameDate: '2026-08-10T18:00Z', opponent: { abbreviation: 'BUF' }, atVs: 'vs', gameResult: 'W', score: '10-7' },
    },
    seasonTypes: [
        { displayName: '2026 Regular Season', categories: [{ events: [
            { eventId: '2', stats: ['30', '44', '227', '68.2', '1', '0', '88.1', '1', '2', '0'] },
            { eventId: '1', stats: ['20', '30', '1,210', '66.7', '3', '1', '120.0', '2', '5', '0'] },
        ] }] },
        { displayName: '2026 Preseason', categories: [{ events: [{ eventId: '3', stats: ['5', '6', '50', '83.3', '1', '0', '140', '0', '0', '0'] }] }] },
    ],
};

function fakeFetch(routes) {
    const calls = [];
    const f = async url => {
        calls.push(url);
        const hit = Object.entries(routes).find(([k]) => url.includes(k));
        if (!hit) return { ok: false, status: 404, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => hit[1] };
    };
    f.calls = calls;
    return f;
}
const search = (...contents) => ({ results: [{ type: 'player', contents }] });
const ROD = { displayName: 'Aaron Rodgers', subtitle: 'Pittsburgh Steelers', uid: 's:20~l:28~a:8439' };

test('strong means 3+ source families, or a show segment already exists', () => {
    assert.equal(B.isStrong(cand()), true);
    assert.equal(B.isStrong(cand({ sourceCount: 2, showUploads: [] })), false);
    assert.equal(B.isStrong(cand({ sourceCount: 2 })), true);
    assert.equal(B.isStrong(cand({ sourceCount: 3, showUploads: [] })), true);
});

test('why it is spreading names the families, the show and the pace', () => {
    const w = B.whyLine(cand({ sourceFamilies: ['google_news', 'cbs', 'trends', 'shows'], sourceCount: 4 }));
    assert.equal(w, '4 independent source families within 25 minutes: Google News, CBS Sports, Google Trends (a search spike), The Pat McAfee Show (already on air). 7 mentions so far.');
});

test('footage: segment uploads first, a full show flagged; none means search hints', () => {
    const f = B.footage(cand({ showUploads: [{ show: 'S', title: 't', url: 'https://www.youtube.com/watch?v=1', fullShow: true }] }));
    assert.equal(f.uploads[0].note, 'full show: find the moment in it');
    assert.deepEqual(B.footage(cand({ showUploads: [] })).search, ['Aaron Rodgers press conference']);
});

test('the game log sums regular-season counting stats only, and reads the last game', () => {
    const s = B.summarizeGamelog(GAMELOG);
    assert.equal(s.games, 2, 'preseason is left out');
    assert.equal(s.total.passingYards, 1437, '"1,210" is read as 1210');
    assert.equal(s.total.completionPct, undefined, 'a rate is never summed');
    assert.equal(s.season, '50/74, 1,437 pass yds, 4 TD, 1 INT');
    assert.equal(s.last.opp, 'PHI');
    assert.equal(s.last.line, '30/44, 227 pass yds, 1 TD, 0 INT');
});

test('a player resolves to one athlete in the league and gets a sourced stat line', async () => {
    const f = fakeFetch({ 'search/v2': search(ROD, { displayName: 'Aaron Rodgers', subtitle: 'X U', uid: 's:20~l:23~a:9' }), 'athletes/8439/gamelog?season=2026': GAMELOG });
    const st = await B.statLine(cand(), { fetchImpl: f, now: NOW });
    assert.equal(st.line, '2026 regular season, 2 games: 50/74, 1,437 pass yds, 4 TD, 1 INT');
    assert.equal(st.last, 'Last game (2026-11-22, @ PHI, L 19-16): 30/44, 227 pass yds, 1 TD, 0 INT');
    assert.equal(st.source, 'https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/8439/gamelog?season=2026');
    assert.equal(st.team, 'Pittsburgh Steelers');
});

test('planted fault: two NFL athletes with the name, or none, gives no stat line instead of a guess', async () => {
    const two = fakeFetch({ 'search/v2': search(ROD, { ...ROD, uid: 's:20~l:28~a:99' }), gamelog: GAMELOG });
    const a = await B.statLine(cand(), { fetchImpl: two, now: NOW });
    assert.equal(a.line, undefined);
    assert.match(a.reason, /2 NFL athletes are named Aaron Rodgers/);
    assert.ok(!two.calls.some(u => u.includes('gamelog')), 'no game log is read for an ambiguous name');
    const none = fakeFetch({ 'search/v2': search({ ...ROD, uid: 's:20~l:23~a:5' }) });
    assert.match((await B.statLine(cand(), { fetchImpl: none, now: NOW })).reason, /no NFL athlete named/);
    const near = fakeFetch({ 'search/v2': search({ ...ROD, displayName: 'Aaron Rodgers Jr' }) });
    assert.match((await B.statLine(cand(), { fetchImpl: near, now: NOW })).reason, /no NFL athlete/, 'only an exact name counts');
});

test('a failing source is a reason, never a throw', async () => {
    const st = await B.statLine(cand(), { fetchImpl: async () => { throw new Error('timeout'); }, now: NOW });
    assert.match(st.reason, /stat source didn't answer \(timeout\)/);
});

test('teams get their record; a coach needs a team in the watch list', async () => {
    const f = fakeFetch({ 'teams/PIT': { team: { displayName: 'Pittsburgh Steelers', record: { items: [{ type: 'total', summary: '7-4' }, { type: 'home', summary: '5-0' }, { type: 'road', summary: '2-4' }] } } } });
    const t = await B.statLine(cand({ entity: { name: 'Pittsburgh Steelers', kind: 'team', sport: 'nfl', team: 'PIT' } }), { fetchImpl: f, now: NOW });
    assert.equal(t.line, 'Pittsburgh Steelers: 7-4 (home 5-0, road 2-4)');
    const c = await B.statLine(cand({ entity: { name: 'Mike McCarthy', kind: 'coach', sport: 'nfl' } }), { fetchImpl: f, now: NOW });
    assert.match(c.reason, /coach with no team/);
    const c2 = await B.statLine(cand({ entity: { name: 'Mike McCarthy', kind: 'coach', sport: 'nfl', team: 'PIT' } }), { fetchImpl: f, now: NOW });
    assert.match(c2.line, /7-4/);
});

test('a college coach reads its team by ESPN id; without an id it says why', async () => {
    const f = fakeFetch({ 'college-football/teams/194': { team: { abbreviation: 'OSU', displayName: 'Ohio State Buckeyes', record: { items: [{ type: 'total', summary: '12-0' }] } } } });
    const day = { name: 'Ryan Day', kind: 'coach', sport: 'ncaaf', team: 'OSU', teamId: 194 };
    const st = await B.statLine(cand({ entity: day }), { fetchImpl: f, now: NOW });
    assert.equal(st.line, 'Ohio State Buckeyes: 12-0');
    assert.equal(st.source, 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams/194');
    const noId = await B.statLine(cand({ entity: { ...day, teamId: null } }), { fetchImpl: f, now: NOW });
    assert.match(noId.reason, /needs "teamId"/);
    assert.equal(f.calls.length, 1, 'no lookup by a college abbreviation');
});

test('planted fault: a team id that answers as another team gives no record', async () => {
    const f = fakeFetch({ 'college-football/teams/3161': { team: { abbreviation: 'OSU', displayName: 'Ohio State Newark Titans', record: { items: [] } } },
        'college-football/teams/99': { team: { abbreviation: 'LSU', displayName: 'LSU Tigers', record: { items: [{ type: 'total', summary: '7-5' }] } } } });
    const wrong = await B.statLine(cand({ entity: { name: 'Lane Kiffin', kind: 'coach', sport: 'ncaaf', team: 'UGA', teamId: 99 } }), { fetchImpl: f, now: NOW });
    assert.match(wrong.reason, /ESPN team 99 is LSU, not UGA/);
});

test('every coach in the watch list with a team carries an ESPN id when it is a college team', () => {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'heat', 'watchlist.json'), 'utf8')).names;
    const coaches = list.filter(n => n.kind === 'coach' && n.team);
    assert.ok(coaches.length >= 9);
    for (const c of coaches) {
        assert.match(c.team, /^[A-Z]{2,5}$/, c.name);
        if (c.sport !== 'nfl') assert.ok(Number.isInteger(c.teamId), `${c.name}: college needs teamId`);
    }
});

test('seasons: NFL from September, college football from August, Eastern time', () => {
    assert.equal(B.seasonFor('nfl', new Date('2027-01-10T12:00:00Z')), 2026);
    assert.equal(B.seasonFor('nfl', new Date('2026-08-20T12:00:00Z')), 2025);
    assert.equal(B.seasonFor('ncaaf', new Date('2026-08-20T12:00:00Z')), 2026);
});

test('only strong candidates get a brief; the alert shows it and never offers a download', async () => {
    const f = fakeFetch({ 'search/v2': search(ROD), 'athletes/8439/gamelog': GAMELOG });
    const report = { ranAt: '2026-12-02T15:00:00Z', candidates: [cand(), cand({ id: 'weak', sourceCount: 2, showUploads: [] })] };
    const out = await B.addBriefs(report, { fetchImpl: f, now: NOW });
    assert.equal(out.length, 1);
    assert.ok(report.candidates[0].brief && !report.candidates[1].brief);
    const md = alertComment(report);
    assert.match(md, /\*\*🎬 Clip brief\*\*/);
    assert.match(md, /\*\*The stat:\*\* 2026 regular season, 2 games: 50\/74, 1,437 pass yds/);
    assert.match(md, /Source: \[ESPN\]\(https:\/\/site\.web\.api\.espn\.com\//);
    assert.match(md, /\[Aaron Rodgers on the loss\]\(https:\/\/www\.youtube\.com\/watch\?v=abc\) \(segment upload\)/);
    assert.match(md, /never download or re-upload/);
    assert.doesNotMatch(md, /yt-dlp|youtube-dl|savefrom|download the video/i);
});

test('feed text in a brief is defused like the rest of the alert', async () => {
    const report = { ranAt: '2026-12-02T15:00:00Z', candidates: [cand({ headline: '@someone [x](javascript:alert(1)) <img>' })] };
    await B.addBriefs(report, { fetchImpl: async () => { throw new Error('off'); }, now: NOW });
    const md = alertComment(report);
    assert.doesNotMatch(md, /@someone/);
    assert.doesNotMatch(md, /(?<!\\)\]\(javascript:/, 'the bracket is escaped, so no link forms');
    assert.doesNotMatch(md, /<img>/);
});

test('the heat workflow builds briefs before the alert and never fails on them', () => {
    const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'heat-monitor.yml'), 'utf8');
    const step = wf.indexOf('- name: Add clip briefs');
    assert.ok(step > 0 && step < wf.indexOf('- name: Alert the owner'));
    const block = wf.slice(step, wf.indexOf('- name:', step + 10));
    assert.match(block, /continue-on-error: true/);
    assert.match(block, /clip-brief\.cjs \.heat\/report\.json --out \.heat\/briefs\.jsonl/);
    assert.match(wf, /cat \.heat\/briefs\.jsonl >> "\$FEED\/briefs\.jsonl"/);
});

test('an owner with a team gets its record, like a coach', async () => {
    const f = fakeFetch({ 'teams/DAL': { team: { abbreviation: 'DAL', displayName: 'Dallas Cowboys', record: { items: [{ type: 'total', summary: '5-7' }] } } } });
    const st = await B.statLine(cand({ entity: { name: 'Jerry Jones', kind: 'owner', sport: 'nfl', team: 'DAL' } }), { fetchImpl: f, now: NOW });
    assert.equal(st.line, 'Dallas Cowboys: 5-7');
    const none = await B.statLine(cand({ entity: { name: 'Jerry Jones', kind: 'owner', sport: 'nfl' } }), { fetchImpl: f, now: NOW });
    assert.match(none.reason, /owner with no team/);
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, '../tools/heat/watchlist.json'), 'utf8')).names;
    for (const o of list.filter(n => n.kind === 'owner')) assert.ok(o.team, `${o.name} needs a team`);
});

test('planted fault: a show clip that names the person only in its description is not their footage', () => {
    const offTopic = { show: 'The Rich Eisen Show', title: 'Cam Heyward on the Rodgers release', url: 'https://www.youtube.com/shorts/x', fullShow: false, namesEntity: false };
    const c = cand({ entity: { name: 'Mike McCarthy', kind: 'coach', sport: 'nfl', team: 'PIT' }, showUploads: [offTopic], searchHints: ['Mike McCarthy press conference'], sourceCount: 2 });
    const f = B.footage(c);
    assert.deepEqual(f.uploads, []);
    assert.equal(f.offTopic, 1);
    assert.deepEqual(f.search, ['Mike McCarthy press conference']);
    assert.equal(B.isStrong(c), false, 'an off-topic clip is not footage, so it does not make a candidate strong');
    const body = alertComment({ candidates: [{ ...c, sourceCount: 3, brief: { what: 'w', why: 'y', footage: f, stat: { reason: 'r' } } }] });
    assert.doesNotMatch(body, /shorts\/x/);
    assert.match(body, /1 show clip mentions them only in the description/);
    assert.doesNotMatch(alertComment({ candidates: [c] }), /shorts\/x/, 'nor in an alert without a brief');
});

// ---- NBA (2026-12-06: NBA is the focus sport, D-243) ----------------------
const NBA_NAMES = ['minutes', 'fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct', 'totalRebounds', 'assists', 'blocks', 'steals', 'fouls', 'turnovers', 'points'];
const NBA_GAMELOG = {
    names: NBA_NAMES,
    events: {
        1: { gameDate: '2026-11-28T01:00Z', opponent: { abbreviation: 'PHX' }, atVs: 'vs', gameResult: 'W', score: '120-101' },
        2: { gameDate: '2026-11-30T01:00Z', opponent: { abbreviation: 'DAL' }, atVs: '@', gameResult: 'W', score: '118-110' },
        3: { gameDate: '2026-10-10T01:00Z', opponent: { abbreviation: 'GS' }, atVs: 'vs', gameResult: 'L', score: '99-104' },
    },
    seasonTypes: [
        { displayName: '2026-27 Regular Season', categories: [{ events: [
            { eventId: '1', stats: ['25', '15-22', '68.2', '11', '3', '9', '1', '2', '3', '40'] },
            { eventId: '2', stats: ['34', '9-20', '45.0', '13', '4', '4', '2', '3', '2', '25'] },
        ] }] },
        { displayName: '2026-27 Preseason', categories: [{ events: [{ eventId: '3', stats: ['20', '5-9', '55.6', '6', '1', '2', '0', '1', '1', '12'] }] }] },
    ],
};
const WEMBY = { displayName: 'Victor Wembanyama', subtitle: 'San Antonio Spurs', uid: 's:40~l:46~a:5104157' };

test('NBA seasons are labeled by the year they end, from October', () => {
    assert.equal(B.seasonFor('nba', new Date('2026-12-06T12:00:00Z')), 2027);
    assert.equal(B.seasonFor('nba', new Date('2026-09-20T12:00:00Z')), 2026);
});

test('an NBA player gets per-game averages over the regular season and a last-game box line', async () => {
    const f = fakeFetch({ 'search/v2': search(WEMBY), 'basketball/nba/athletes/5104157/gamelog?season=2027': NBA_GAMELOG });
    const st = await B.statLine(cand({ entity: { name: 'Victor Wembanyama', kind: 'player', sport: 'nba', team: null } }), { fetchImpl: f, now: NOW });
    assert.equal(st.line, '2026-27 regular season, 2 games: 32.5 PPG, 12 RPG, 3.5 APG', 'preseason game excluded');
    assert.equal(st.last, 'Last game (2026-11-30, @ DAL, W 118-110): 25 pts, 13 reb, 4 ast');
    assert.match(st.note, /Per-game averages/);
});

test('planted fault: an NFL athlete with the same name never answers for an NBA entry', async () => {
    const f = fakeFetch({ 'search/v2': search({ ...WEMBY, uid: 's:20~l:28~a:77' }) });
    const st = await B.statLine(cand({ entity: { name: 'Victor Wembanyama', kind: 'player', sport: 'nba', team: null } }), { fetchImpl: f, now: NOW });
    assert.equal(st.line, undefined);
    assert.match(st.reason, /no NBA athlete named Victor Wembanyama/);
});

test('an NBA team reads its record by abbreviation, like the NFL', async () => {
    const f = fakeFetch({ 'basketball/nba/teams/SA': { team: { abbreviation: 'SA', displayName: 'San Antonio Spurs', record: { items: [{ type: 'total', summary: '19-5' }, { type: 'home', summary: '10-3' }, { type: 'road', summary: '9-2' }] } } } });
    const st = await B.teamStat(f, 'SA', 'nba');
    assert.equal(st.line, 'San Antonio Spurs: 19-5 (home 10-3, road 9-2)');
});

test('the watch list and sources cover the NBA', () => {
    const wl = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'heat', 'watchlist.json'), 'utf8'));
    const nba = wl.names.filter(n => n.sport === 'nba');
    assert.ok(nba.length >= 20, `${nba.length} NBA names`);
    assert.equal(new Set(wl.names.map(n => n.name)).size, wl.names.length, 'no duplicate names');
    const src = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tools', 'heat', 'sources.json'), 'utf8'));
    for (const fam of ['espn', 'yahoo', 'cbs']) assert.ok(src.feeds.some(f => f.family === fam && /nba/.test(f.url)), `an NBA ${fam} feed`);
});
