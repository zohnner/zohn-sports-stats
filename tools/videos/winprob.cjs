#!/usr/bin/env node
// Win-probability video beat data (primetime videos, 2026-12-03).
//
//   node tools/videos/winprob.cjs <espnEventId> [--sport nfl]
//
// Prints the game's biggest win-probability swings, each with the script
// moment and the .facts.json entries it needs, so a story script can cite
// them. The renderer calls hydrate() to draw the full curve from the same
// ESPN summary and refuses to render when a script's numbers disagree with it.
//
// Swing rules mirror js/nflLiveGame.js _nlgWpSwings: |delta home WP| between
// consecutive points joined on playId; administrative plays (timeouts, period
// ends, the two-minute warning: ESPN re-scores WP on them) and ***notices***
// are skipped, so the video and the site's Key Plays list agree.

const SUMMARY_URL = {
    nfl: id => `https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`,
    ncaaf: id => `https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=${id}`,
};
// The route a story's facts cite (matches the nfl-summary contract's sources).
const FACT_ROUTE = {
    nfl: id => `site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`,
    ncaaf: id => `site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=${id}`,
};
const QUARTER_SEC = { nfl: 900, ncaaf: 900 };
const OT_SEC = { nfl: 600, ncaaf: 900 };

const isAdmin = p => /timeout|end period|end of (half|game|regulation)|two-minute warning/i.test((p.type && p.type.text) || '');
const isNotice = p => /^\s*\*{3}.*\*{3}\s*$/.test(p.text || '');

function clockSec(display) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(display || '').trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

// Seconds of game time elapsed at a play, from its period and clock.
function elapsed(period, clockDisplay, sport = 'nfl') {
    const q = QUARTER_SEC[sport], ot = OT_SEC[sport];
    const left = clockSec(clockDisplay);
    if (!period || left == null) return null;
    if (period <= 4) return (period - 1) * q + (q - left);
    return 4 * q + (period - 5) * ot + (ot - left);
}

function allPlays(summary) {
    const out = [];
    const seen = new Set();
    const d = summary.drives || {};
    for (const drive of [...(d.previous || []), ...(d.current ? [d.current] : [])]) {
        for (const p of drive.plays || []) {
            const id = String(p.id);
            if (seen.has(id)) continue;
            seen.add(id);
            out.push(p);
        }
    }
    return out;
}

function teams(summary) {
    const cs = (((summary.header || {}).competitions || [])[0] || {}).competitors || [];
    const side = h => {
        const c = cs.find(x => x.homeAway === h) || {};
        const t = c.team || {};
        return { abbr: t.abbreviation || '', name: t.displayName || t.name || '', score: c.score == null ? null : Number(c.score) };
    };
    return { away: side('away'), home: side('home') };
}

// [{t, home, playId, period, clock, text, away, homeScore, awayScore, admin}]
// home is the home team's win probability, 0-1. The first point is kickoff.
function series(summary, sport = 'nfl') {
    const wp = summary.winprobability || [];
    const byId = new Map(allPlays(summary).map(p => [String(p.id), p]));
    const pts = [];
    for (const w of wp) {
        const p = byId.get(String(w.playId));
        if (!p) continue;
        const period = p.period && p.period.number;
        const t = elapsed(period, p.clock && p.clock.displayValue, sport);
        if (t == null || typeof w.homeWinPercentage !== 'number') continue;
        pts.push({
            t, home: w.homeWinPercentage, playId: String(w.playId), period,
            clock: (p.clock && p.clock.displayValue) || '', text: p.text || '',
            homeScore: p.homeScore, awayScore: p.awayScore,
            skip: isAdmin(p) || isNotice(p) || !p.text,
        });
    }
    // Plays share a clock reading (an extra point, a challenge); keep order but
    // never let time run backwards.
    for (let i = 1; i < pts.length; i++) if (pts[i].t < pts[i - 1].t) pts[i].t = pts[i - 1].t;
    return pts;
}

function gameLength(pts, sport = 'nfl') {
    const reg = 4 * QUARTER_SEC[sport];
    const last = pts.length ? pts[pts.length - 1] : null;
    if (!last || last.period <= 4) return reg;
    return reg + (last.period - 4) * OT_SEC[sport];
}

// Swings, biggest first: {i, playId, delta (signed, home), team, from, to, ...}.
// team/from/to are from the side that gained, in whole percent.
function swings(pts, abbrs) {
    const out = [];
    for (let i = 1; i < pts.length; i++) {
        if (pts[i].skip) continue;
        const delta = pts[i].home - pts[i - 1].home;
        if (!delta) continue;
        const homeGained = delta > 0;
        const pct = v => Math.round((homeGained ? v : 1 - v) * 100);
        out.push({
            i, playId: pts[i].playId, delta,
            team: homeGained ? abbrs.home : abbrs.away,
            from: pct(pts[i - 1].home), to: pct(pts[i].home),
            period: pts[i].period, clock: pts[i].clock, text: pts[i].text,
        });
    }
    return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

const periodLabel = n => (n <= 4 ? `Q${n}` : n === 5 ? 'OT' : `${n - 4}OT`);
const whenOf = x => `${periodLabel(x.period)} ${x.clock}`;

// Beat timing, seconds. The line draws the whole game in TRAVEL seconds of
// travel, stops at each moment for DWELL (the first JUMP of it is the swing
// itself), then holds the final for FINAL.
const T = { INTRO: 0.7, TRAVEL: 3.4, JUMP: 0.5, DWELL: 1.9, FINAL: 2.0 };
const beatSeconds = n => +(T.INTRO + T.TRAVEL + n * T.DWELL + T.FINAL).toFixed(2);

// A moment as a script writes it, and the facts entries that back its numbers.
function momentFor(s, eventId, sport = 'nfl') {
    const route = FACT_ROUTE[sport](eventId);
    return {
        moment: { play: s.playId, when: whenOf(s), team: s.team, from: s.from, to: s.to, label: '<6 words, e.g. "Allen 41-yd TD">' },
        facts: [
            { key: `wp_${s.playId}_from`, value: s.from, label: `${s.team} win probability before the play (${whenOf(s)})`, source: route },
            { key: `wp_${s.playId}_to`, value: s.to, label: `${s.team} win probability after: ${s.text.slice(0, 80)}`, source: route },
            ...s.clock.split(':').map((v, i) => ({ key: `wp_${s.playId}_clock_${i ? 'sec' : 'min'}`, value: Number(v), label: `game clock ${i ? 'seconds' : 'minutes'} at the play (${whenOf(s)})`, source: route })),
        ],
    };
}

// Problems with a winprob beat against the game's real data. Empty = renders.
function verify(beat, summary, sport = 'nfl') {
    const p = [];
    const pts = series(summary, sport);
    const tm = teams(summary);
    if (pts.length < 20) return [`event ${beat.event}: only ${pts.length} win-probability points`];
    const state = ((((summary.header || {}).competitions || [])[0] || {}).status || {}).type || {};
    if (state.state && state.state !== 'post') p.push(`event ${beat.event} is not final (${state.state})`);
    if (tm.away.abbr !== beat.away || tm.home.abbr !== beat.home) p.push(`teams are ${tm.away.abbr} at ${tm.home.abbr}, script says ${beat.away} at ${beat.home}`);
    const final = `${tm.away.score}-${tm.home.score}`;
    if (beat.final !== final) p.push(`final is ${final} (away-home), script says ${beat.final}`);
    const byId = new Map(pts.map((x, i) => [x.playId, i]));
    for (const m of beat.moments || []) {
        const i = byId.get(String(m.play));
        if (i == null || i === 0) { p.push(`moment play ${m.play} is not in the win-probability series`); continue; }
        const homeGained = m.team === beat.home;
        const pct = v => Math.round((homeGained ? v : 1 - v) * 100);
        const from = pct(pts[i - 1].home), to = pct(pts[i].home);
        if (Math.abs(from - m.from) > 1 || Math.abs(to - m.to) > 1) p.push(`moment ${m.play}: data says ${m.team} ${from}% -> ${to}%, script says ${m.from}% -> ${m.to}%`);
        if (m.team !== beat.home && m.team !== beat.away) p.push(`moment ${m.play}: team ${m.team} is not in the game`);
        else if (!(to > from)) p.push(`moment ${m.play}: ${m.team} lost win probability on this play`);
        if (m.when !== whenOf(pts[i])) p.push(`moment ${m.play}: data says ${whenOf(pts[i])}, script says ${m.when}`);
    }
    return p;
}

// What the template draws: the curve thinned to <= 240 points (every moment
// and the point before it kept), moments placed on it by curve index, game
// length, period count, and the timeline.
function chartData(beat, summary, sport = 'nfl') {
    const pts = series(summary, sport);
    const len = gameLength(pts, sport);
    const keep = new Set((beat.moments || []).map(m => String(m.play)));
    const step = Math.max(1, Math.ceil(pts.length / 240));
    const curve = [{ t: 0, h: pts.length ? pts[0].home : 0.5 }];
    const at = new Map();
    pts.forEach((x, i) => {
        const before = i + 1 < pts.length && keep.has(pts[i + 1].playId);
        if (i % step === 0 || keep.has(x.playId) || before || i === pts.length - 1) {
            at.set(i, curve.length);
            curve.push({ t: x.t, h: +x.home.toFixed(4) });
        }
    });
    const idx = new Map(pts.map((x, i) => [x.playId, i]));
    const moments = (beat.moments || []).map(m => {
        const i = idx.get(String(m.play));
        return { ci: at.get(i), cp: at.get(i - 1), t: pts[i].t, when: m.when, label: m.label, team: m.team, from: m.from, to: m.to, home: m.team === beat.home };
    }).sort((a, b) => a.ci - b.ci).map((m, k) => ({ ...m, n: k + 1 }));
    const periods = Math.max(4, pts.length ? pts[pts.length - 1].period : 4);
    const chart = { curve, moments, len, periods, final: beat.final, homeWon: pts.length ? pts[pts.length - 1].home > 0.5 : null };
    chart.timeline = timeline(chart);
    return chart;
}

// Keyframes from beat-local seconds to a float index into the curve:
// [{l0, l1, u0, u1, kind}] where kind is travel, jump or hold. Travel speed is
// even in game time, so a quiet quarter passes as fast as its clock does.
function timeline(chart) {
    const { curve, moments, len } = chart;
    const keys = [];
    let l = T.INTRO, u = 0;
    const travelTo = target => {
        if (target <= u) return;
        const sec = Math.max(0.05, (curve[target].t - curve[Math.floor(u)].t) / len * T.TRAVEL);
        keys.push({ l0: +l.toFixed(3), l1: +(l + sec).toFixed(3), u0: u, u1: target, kind: 'travel' });
        l += sec; u = target;
    };
    const arrive = [];
    for (const m of moments) {
        travelTo(m.cp);
        keys.push({ l0: +l.toFixed(3), l1: +(l + T.JUMP).toFixed(3), u0: u, u1: m.ci, kind: 'jump' });
        arrive.push(+(l + T.JUMP).toFixed(3));
        keys.push({ l0: +(l + T.JUMP).toFixed(3), l1: +(l + T.DWELL).toFixed(3), u0: m.ci, u1: m.ci, kind: 'hold' });
        l += T.DWELL; u = m.ci;
    }
    travelTo(curve.length - 1);
    const finalAt = +l.toFixed(3);
    keys.push({ l0: finalAt, l1: +(l + T.FINAL).toFixed(3), u0: u, u1: u, kind: 'hold' });
    // Travel never takes more than TRAVEL in all, so the beat length is fixed
    // by the moment count alone; any slack goes to the final hold.
    const total = beatSeconds(moments.length);
    keys[keys.length - 1].l1 = total;
    return { keys, arrive, finalAt, total };
}

async function fetchSummary(eventId, sport = 'nfl', fetchImpl = fetch) {
    const r = await fetchImpl(SUMMARY_URL[sport](eventId), { headers: { 'User-Agent': 'Mozilla/5.0 (SportStrata video render)' } });
    if (!r.ok) throw new Error(`ESPN summary ${eventId}: HTTP ${r.status}`);
    return r.json();
}

// Fills each winprob beat with chart data; throws on any verify problem.
async function hydrate(plan, { fetchImpl = fetch } = {}) {
    for (const b of plan.beats) {
        if (b.type !== 'winprob') continue;
        const sport = plan.sport === 'ncaaf' ? 'ncaaf' : 'nfl';
        const summary = await fetchSummary(b.event, sport, fetchImpl);
        const problems = verify(b, summary, sport);
        if (problems.length) throw new Error(`${plan.id} winprob: ${problems.join('; ')}`);
        b.chart = chartData(b, summary, sport);
    }
    return plan;
}

module.exports = { T, beatSeconds, timeline, whenOf, elapsed, series, swings, teams, verify, chartData, momentFor, hydrate, fetchSummary, gameLength, periodLabel, SUMMARY_URL, FACT_ROUTE };

if (require.main === module) {
    const args = process.argv.slice(2);
    const id = args.find(a => /^\d+$/.test(a));
    const si = args.indexOf('--sport');
    const sport = si >= 0 ? args[si + 1] : 'nfl';
    if (!id || !SUMMARY_URL[sport]) { console.error('usage: winprob.cjs <espnEventId> [--sport nfl|ncaaf]'); process.exitCode = 2; }
    else fetchSummary(id, sport).then(summary => {
        const tm = teams(summary);
        const pts = series(summary, sport);
        console.log(`${tm.away.abbr} ${tm.away.score} at ${tm.home.abbr} ${tm.home.score} · final "${tm.away.score}-${tm.home.score}" · ${pts.length} points`);
        for (const s of swings(pts, { away: tm.away.abbr, home: tm.home.abbr }).slice(0, 6)) {
            console.log(`\n${periodLabel(s.period)} ${s.clock}  ${s.team} ${s.from}% -> ${s.to}%  ${s.text.slice(0, 110)}`);
            console.log(JSON.stringify(momentFor(s, id, sport), null, 1));
        }
    }).catch(e => { console.error(e.message); process.exitCode = 1; });
}
