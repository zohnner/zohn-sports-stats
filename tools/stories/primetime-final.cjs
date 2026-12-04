#!/usr/bin/env node
// Finds NFL night games that have gone final, so a postgame story run can start
// right after the game instead of waiting for the 02:00 ET desk run.
//
//   node tools/stories/primetime-final.cjs [--json]
//
// Prints one line per night final: "<eventId>\t<issue title>\t<final line>".
// .github/workflows/postgame-trigger.yml opens one `postgame-run` issue per game;
// that issue's `issues.opened` event starts the story desk routine (DESK.md,
// *Postgame run*).

const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';

// A night game kicks off at 7 PM Eastern or later. Thursday, Sunday and Monday
// night games kick off 8:15-8:20; Christmas and late-season Saturday games too.
const NIGHT_HOUR_ET = 19;
// Only games that finished recently: a final from last week is old news.
const MAX_AGE_MS = 12 * 3600 * 1000;

function etHour(iso) {
    const h = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso));
    return Number(h);
}

function nightFinals(scoreboard, now = Date.now()) {
    const out = [];
    for (const e of (scoreboard && scoreboard.events) || []) {
        const comp = (e.competitions || [])[0] || {};
        const state = ((e.status || {}).type || {}).state;
        if (state !== 'post' || !e.date) continue;
        const kick = Date.parse(e.date);
        if (!(now - kick >= 0 && now - kick <= MAX_AGE_MS)) continue;
        if (etHour(e.date) < NIGHT_HOUR_ET) continue;
        const side = ha => (comp.competitors || []).find(c => c.homeAway === ha) || {};
        const away = side('away'), home = side('home');
        const ab = c => (c.team || {}).abbreviation || '?';
        if (((e.status || {}).type || {}).name === 'STATUS_POSTPONED' || ((e.status || {}).type || {}).name === 'STATUS_CANCELED') continue;
        out.push({
            id: String(e.id),
            away: ab(away), home: ab(home),
            final: `${ab(away)} ${away.score} - ${ab(home)} ${home.score}`,
            title: `[postgame] ${ab(away)} at ${ab(home)} · ${e.id}`,
        });
    }
    return out;
}

module.exports = { SCOREBOARD, NIGHT_HOUR_ET, MAX_AGE_MS, etHour, nightFinals };

if (require.main === module) {
    fetch(SCOREBOARD, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SportStrata/1.0)' } })
        .then(r => { if (!r.ok) throw new Error(`scoreboard ${r.status}`); return r.json(); })
        .then(sb => {
            const games = nightFinals(sb);
            if (process.argv.includes('--json')) console.log(JSON.stringify(games));
            else for (const g of games) console.log(`${g.id}\t${g.title}\t${g.final}`);
        })
        .catch(e => { console.error(e.message); process.exitCode = 1; });
}
