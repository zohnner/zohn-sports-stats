#!/usr/bin/env node
// Pregame matchup video beat data (primetime previews, 2026-12-03).
//
//   node tools/videos/matchup.cjs <espnEventId> [--sport nfl|ncaaf]
//
// Prints a ready `matchup` beat for an upcoming game (records, home/road
// splits, last 5, the per-game averages, ESPN's Matchup Predictor) and the
// .facts.json entries its numbers need. The renderer calls hydrate() to check
// the script against the same ESPN summary and skips a game that has started.

const { SUMMARY_URL, FACT_ROUTE, fetchSummary } = require('./winprob.cjs');

// Per-game averages ESPN's pregame summary carries for each team, by its own
// stat name. better: which way is good, so the template colors the edge.
const STATS = {
    totalPointsPerGame: { label: 'Points per game', better: 'high' },
    totalPointsPerGameAllowed: { label: 'Points allowed', better: 'low' },
    yardsPerGame: { label: 'Yards per game', better: 'high' },
    yardsPerGameAllowed: { label: 'Yards allowed', better: 'low' },
    passingYardsPerGame: { label: 'Passing yards', better: 'high' },
    rushingYardsPerGame: { label: 'Rushing yards', better: 'high' },
    passingYardsPerGameAllowed: { label: 'Pass yards allowed', better: 'low' },
    rushingYardsPerGameAllowed: { label: 'Rush yards allowed', better: 'low' },
};

// Beat timing, seconds: the face-off, then each optional panel in turn.
// Slowed to the reading pace (D-NEXT) after the owner found the HOU at PIT
// sample "a little fast": each tape row holds long enough to read its label
// and both values, and every panel holds a second after its last motion.
const T = { HEAD: 4.6, FORM: 4.0, TAPE_IN: 0.5, ROW: 2.0, TAPE_HOLD: 0.7, PRED: 4.2 };

function sections(b) {
    const out = [{ kind: 'head', len: T.HEAD }];
    if (b.form) out.push({ kind: 'form', len: T.FORM });
    if (b.rows && b.rows.length) out.push({ kind: 'tape', len: T.TAPE_IN + b.rows.length * T.ROW + T.TAPE_HOLD, rowIn: T.TAPE_IN, row: T.ROW });
    if (b.predictor) out.push({ kind: 'pred', len: T.PRED });
    let t = 0;
    return out.map(s => { const r = { ...s, l0: +t.toFixed(2), l1: +(t + s.len).toFixed(2) }; t += s.len; return r; });
}
const beatSeconds = b => { const s = sections(b); return s[s.length - 1].l1; };

// What a summary says, in the script's terms.
function data(summary) {
    const comp = ((summary.header || {}).competitions || [])[0] || {};
    const side = ha => {
        const c = (comp.competitors || []).find(x => x.homeAway === ha) || {};
        const abbr = (c.team || {}).abbreviation || '';
        const rec = type => ((c.record || []).find(r => r.type === type) || {}).summary || null;
        const five = ((summary.lastFiveGames || []).find(x => (x.team || {}).abbreviation === abbr) || {}).events || [];
        const box = ((summary.boxscore || {}).teams || []).find(x => (x.team || {}).abbreviation === abbr) || {};
        const stats = {};
        for (const s of box.statistics || []) if (STATS[s.name]) stats[s.name] = String(s.displayValue);
        return { abbr, id: (c.team || {}).id, record: rec('total'), split: rec(ha === 'home' ? 'home' : 'road'), form: five.map(e => e.gameResult).join(''), stats };
    };
    const away = side('away'), home = side('home');
    const p = summary.predictor || {};
    const proj = t => (t && t.gameProjection != null ? String(t.gameProjection) : null);
    const byId = id => [p.homeTeam, p.awayTeam].find(t => t && String(t.id) === String(id));
    return {
        state: ((comp.status || {}).type || {}).state || null,
        away, home,
        predictor: proj(byId(away.id)) && proj(byId(home.id)) ? { away: proj(byId(away.id)), home: proj(byId(home.id)) } : null,
    };
}

class SkipError extends Error { constructor(m) { super(m); this.skip = true; } }

// ESPN updates its projection through the day; a script written that morning
// may be off by a little by render time. Anything further is a wrong script.
const PRED_TOL = 2;

function verify(beat, summary) {
    const d = data(summary);
    const p = [];
    if (d.away.abbr !== beat.away || d.home.abbr !== beat.home) return [`teams are ${d.away.abbr} at ${d.home.abbr}, script says ${beat.away} at ${beat.home}`];
    for (const ha of ['away', 'home']) {
        const s = d[ha], who = s.abbr;
        if (beat.records[ha] !== s.record) p.push(`${who} record is ${s.record}, script says ${beat.records[ha]}`);
        if (beat.splits && beat.splits[ha] !== s.split) p.push(`${who} ${ha === 'home' ? 'home' : 'road'} record is ${s.split}, script says ${beat.splits[ha]}`);
        if (beat.form && beat.form[ha] !== s.form) p.push(`${who} last 5 is ${s.form || 'missing'}, script says ${beat.form[ha]}`);
        for (const r of beat.rows || []) if (r[ha] !== s.stats[r.stat]) p.push(`${who} ${r.stat} is ${s.stats[r.stat]}, script says ${r[ha]}`);
        if (beat.predictor) {
            const live = d.predictor && Number(d.predictor[ha]);
            if (!d.predictor) p.push('ESPN has no Matchup Predictor for this game');
            else if (Math.abs(live - Number(beat.predictor[ha])) > PRED_TOL) p.push(`${who} projection is ${d.predictor[ha]}, script says ${beat.predictor[ha]}`);
        }
    }
    return p;
}

// The beat and facts a script needs, from a summary.
function draft(summary, eventId, sport = 'nfl', { rows = ['totalPointsPerGame', 'totalPointsPerGameAllowed', 'rushingYardsPerGame', 'passingYardsPerGame'] } = {}) {
    const d = data(summary);
    const route = `https://${FACT_ROUTE[sport](eventId)}`;
    const facts = [];
    const fact = (key, value, label) => { if (Number.isFinite(Number(value))) facts.push({ key, value: Number(value), label, source: route }); };
    const recFacts = (key, rec, label) => String(rec || '').split('-').forEach((v, i) => fact(`${key}_${['w', 'l', 't'][i]}`, v, `${label} ${['wins', 'losses', 'ties'][i]}`));
    for (const ha of ['away', 'home']) {
        const s = d[ha];
        recFacts(`${s.abbr.toLowerCase()}_record`, s.record, `${s.abbr} record before the game,`);
        recFacts(`${s.abbr.toLowerCase()}_${ha === 'home' ? 'home' : 'road'}`, s.split, `${s.abbr} ${ha === 'home' ? 'home' : 'road'} record before the game,`);
        for (const r of rows) fact(`${s.abbr.toLowerCase()}_${r}`, s.stats[r], `${s.abbr} ${STATS[r].label.toLowerCase()}, season average before the game`);
        if (d.predictor) fact(`${s.abbr.toLowerCase()}_espn_projection`, d.predictor[ha], `${s.abbr} win chance, ESPN Matchup Predictor`);
    }
    const beat = {
        type: 'matchup', event: String(eventId), away: d.away.abbr, home: d.home.abbr, kicker: '<when and where, no digits, e.g. "Sunday night in Pittsburgh">',
        records: { away: d.away.record, home: d.home.record },
        splits: { away: d.away.split, home: d.home.split },
        form: d.away.form.length === 5 && d.home.form.length === 5 ? { away: d.away.form, home: d.home.form } : undefined,
        rows: rows.filter(r => d.away.stats[r] && d.home.stats[r]).map(r => ({ stat: r, away: d.away.stats[r], home: d.home.stats[r] })),
        predictor: d.predictor || undefined,
    };
    return { state: d.state, beat, facts };
}

// Checks each matchup beat against ESPN. A game that has started is skipped
// (SkipError): a preview after kickoff has nothing left to preview.
async function hydrate(plan, { fetchImpl = fetch } = {}) {
    for (const b of plan.beats) {
        if (b.type !== 'matchup') continue;
        const sport = plan.sport === 'ncaaf' ? 'ncaaf' : 'nfl';
        const summary = await fetchSummary(b.event, sport, fetchImpl);
        const d = data(summary);
        if (d.state && d.state !== 'pre') throw new SkipError(`${plan.id}: game ${b.event} has started (${d.state}); preview videos are made before kickoff only`);
        const problems = verify(b, summary);
        if (problems.length) throw new Error(`${plan.id} matchup: ${problems.join('; ')}`);
        b.sections = sections(b);
        b.labels = (b.rows || []).map(r => STATS[r.stat]);
    }
    return plan;
}

module.exports = { STATS, T, sections, beatSeconds, data, verify, draft, hydrate, SkipError, PRED_TOL };

if (require.main === module) {
    const args = process.argv.slice(2);
    const id = args.find(a => /^\d+$/.test(a));
    const si = args.indexOf('--sport');
    const sport = si >= 0 ? args[si + 1] : 'nfl';
    if (!id || !SUMMARY_URL[sport]) { console.error('usage: matchup.cjs <espnEventId> [--sport nfl|ncaaf]'); process.exitCode = 2; }
    else fetchSummary(id, sport).then(summary => {
        const out = draft(summary, id, sport);
        if (out.state !== 'pre') console.log(`note: game state is ${out.state}; a preview renders only before kickoff`);
        console.log(JSON.stringify(out, null, 1));
    }).catch(e => { console.error(e.message); process.exitCode = 1; });
}
