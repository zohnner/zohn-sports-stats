#!/usr/bin/env node
/**
 * Regenerate sitemap.xml from live data (D-045 P2 — discovery for the edge-render
 * path URLs). Run from the repo root; needs outbound network (ESPN / MLB Stats API /
 * the live site's /api). The sandbox can't reach those, so this is owner/CI-run,
 * like tools/join-health.cjs.
 *
 *   node tools/gen-sitemap.cjs            # writes sitemap.xml
 *   node tools/gen-sitemap.cjs --dry      # prints the url count, writes nothing
 *
 * Only lists paths that have a real edge-render template today:
 *   landings /mlb /nfl /ncaaf /ncaab /wnba /nba · the 5 static stubs (mock-draft/
 *   draft-kit/playoff-odds/ask/pickem) · /mlb/standings
 *   /mlb/leaders · /nfl/leaders · /nfl/pickem · /nfl/standings · /nfl/playoff-path(/{abbr}) · /ncaaf/standings · /ncaaf/rankings · /ncaaf/playoff · /ncaaf/leaders
 *   /ncaab/standings · /ncaab/leaders · /wnba/standings · /wnba/leaders · /nba/standings · /nba/leaders ·
 *   /glossary · /nfl/glossary · /about · /<sport>/stories · /<sport>/stories/{slug} (from content/<sport>/stories/index.json;
 *   a sport's index page is listed only once it has a story)
 *   /mlb/team/{abbr} · /mlb/player/{id}/{slug} · /mlb/game/{pk} (rolling window)
 *   /ncaaf/team/{id}/{slug} · /ncaaf/player/{id}/{slug}
 *   /nfl/team/{abbr}/{slug} · /nfl/player/{sleeperId}/{slug} · /nfl/game/{id} (rolling window)
 *   /wnba/player/{espnId}/{slug} · /nba/player/{espnId}/{slug} · /nba/team/{abbr}/{slug}
 *
 * NCAAB and WNBA deliberately have no /team/ entries, and NCAAB has no
 * /player/ entries either — neither has a client-side team-detail route yet,
 * and NCAAB has no player-detail view at all (confirmed against
 * js/ncaab.js/js/wnba.js's _render*View dispatch during the 2026-08-31 SEO
 * audit, DECISIONS.md D-121). NBA's team page shipped with parity #87.
 * Don't add those sections here until the underlying SPA views exist —
 * a sitemap entry with nothing real to hydrate into is worse than no entry.
 *
 * D-056: /mlb/game/{pk} pages (D-050) previously had zero lasting discovery path —
 * the home page only links each day's games while they're on it (~1 day), so a
 * finished game became an orphan with no owned link back to it. This generator now
 * covers the last GAME_WINDOW_DAYS as a rolling discovery net; it's still supplementary
 * to the home snapshot, not a replacement — same "don't churn on live state" posture,
 * since this only runs when the owner regenerates, not continuously.
 *
 * D-056 (timing follow-up): /nfl/leaders, /nfl/game/{id}, /ncaaf/standings and
 * /ncaaf/rankings ship the same pattern for NFL/NCAAF ahead of the NFL season
 * and CFB's Aug-Jan window, rather than after — see ISSUES.md D-056.
 */
const fs = require('fs');
const path = require('path');

const BASE = 'https://sportstrata.cc';
const now = new Date();
// MLB season from statsapi's calendar, the same resolve the site uses (D-206).
// functions/_mlbSeason.js is ESM and this workflow's Node may predate loading
// it from CommonJS, so evaluate its import-free source the way the tests do.
let MLB_SEASON;
async function resolveMlbSeason() {
    const src = fs.readFileSync(path.join(__dirname, '..', 'functions', '_mlbSeason.js'), 'utf8').replace(/^export /gm, '');
    const { mlbSeason } = new Function(src + '\nreturn { mlbSeason };')();
    return (await mlbSeason(now)).season;
}
const CFB_SEASON  = (now.getUTCMonth() + 1 >= 8) ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
const DRY = process.argv.includes('--dry');
const GAME_WINDOW_DAYS = 14;

function isoDate(d) { return d.toISOString().slice(0, 10); }

function slug(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
// lastmod only where a real date exists: a story's publish date and a game's
// date (a finished game page never changes). Live-data pages (standings, leaders,
// teams, players) are re-rendered on every request, so they carry none rather
// than a fake "today" that would teach crawlers to ignore every lastmod here.
function urlTag(loc, changefreq = 'weekly', priority = '0.6', lastmod = null) {
    const lm = /^\d{4}-\d{2}-\d{2}$/.test(lastmod || '') && lastmod <= isoDate(now) ? `<lastmod>${lastmod}</lastmod>` : '';
    return `    <url><loc>${BASE}${loc}</loc>${lm}<changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
}
async function jget(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`${url} -> ${r.status}`);
    return r.json();
}
function idFromRef(ref) { const m = /\/athletes\/(\d+)/.exec(ref || ''); return m ? m[1] : null; }

// Same 32 codes as functions/_nflTeams.js (tests/playoffPathPage).
const NFL_ABBRS = ('ari atl bal buf car chi cin cle dal den det gb hou ind jax kc lac lar lv mia min ne no nyg nyj phi pit sea sf tb ten wsh').split(' ');

async function main() {
    MLB_SEASON = await resolveMlbSeason();
    const urls = [];
    const seen = new Set();
    const add = (tag) => { if (!seen.has(tag)) { seen.add(tag); urls.push(tag); } };

    // 1) static / landings / stubs
    add(urlTag('/', 'daily', '1.0'));
    for (const s of ['mlb', 'nfl', 'ncaaf', 'ncaab', 'wnba', 'nba']) add(urlTag('/' + s, 'daily', '0.9'));
    for (const s of ['mock-draft', 'draft-kit', 'playoff-odds', 'ask', 'pickem']) add(urlTag('/' + s, 'weekly', '0.7'));
    add(urlTag('/mlb/standings', 'daily', '0.7'));
    add(urlTag('/mlb/leaders', 'daily', '0.7'));
    add(urlTag('/nfl/leaders', 'daily', '0.7'));
    add(urlTag('/nfl/pickem', 'daily', '0.7'));
    add(urlTag('/nfl/standings', 'daily', '0.7'));
    add(urlTag('/nfl/playoff-path', 'daily', '0.8'));
    for (const abbr of NFL_ABBRS) add(urlTag(`/nfl/playoff-path/${abbr}`, 'daily', '0.7'));
    add(urlTag('/ncaaf/standings', 'daily', '0.7'));
    add(urlTag('/ncaaf/rankings', 'weekly', '0.7'));
    add(urlTag('/ncaaf/playoff', 'daily', '0.8'));
    add(urlTag('/ncaaf/leaders', 'daily', '0.7'));
    add(urlTag('/ncaab/standings', 'daily', '0.7'));
    add(urlTag('/ncaab/leaders', 'daily', '0.7'));
    add(urlTag('/wnba/standings', 'daily', '0.7'));
    add(urlTag('/wnba/leaders', 'daily', '0.7'));
    add(urlTag('/nba/standings', 'daily', '0.7'));
    add(urlTag('/nba/leaders', 'daily', '0.7'));
    add(urlTag('/glossary', 'monthly', '0.6'));
    add(urlTag('/about', 'monthly', '0.5'));
    add(urlTag('/nfl/glossary', 'monthly', '0.6'));
    let newestStory = '';
    for (const sport of Object.keys(require('./stories/story-core.cjs').STORY_SPORTS)) {
        try {
            const idx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'content', sport, 'stories', 'index.json'), 'utf8'));
            const stories = idx.stories || [];
            const newest = stories.map(s => s.date).sort().pop();
            if (stories.length) add(urlTag(`/${sport}/stories`, 'daily', '0.7', newest));
            if (newest && newest > newestStory) newestStory = newest;
            for (const s of stories) add(urlTag(s.url, 'monthly', '0.6', s.date));
        } catch (e) {
            console.warn(`${sport} stories index unreadable, skipping story URLs: ${e.message}`);
        }
    }
    if (newestStory) add(urlTag('/stories', 'daily', '0.7', newestStory));
    add(urlTag('/videos', 'daily', '0.5'));

    // 2) MLB teams
    try {
        const mt = await jget(`https://statsapi.mlb.com/api/v1/teams?sportId=1&season=${MLB_SEASON}`);
        for (const t of (mt.teams || [])) {
            if (t.abbreviation) add(urlTag(`/mlb/team/${t.abbreviation.toLowerCase()}`, 'daily', '0.6'));
        }
    } catch (e) { console.error('MLB teams:', e.message); }

    // 3) MLB players (top hitting + pitching qualifiers, names inline)
    for (const group of ['hitting', 'pitching']) {
        try {
            const st = await jget(`https://statsapi.mlb.com/api/v1/stats?stats=season&season=${MLB_SEASON}&group=${group}&sportId=1&limit=80`);
            const splits = (st.stats && st.stats[0] && st.stats[0].splits) || [];
            for (const sp of splits) {
                const p = sp.player;
                if (p && p.id && p.fullName) add(urlTag(`/mlb/player/${p.id}/${slug(p.fullName)}`, 'weekly', '0.5'));
            }
        } catch (e) { console.error(`MLB ${group}:`, e.message); }
    }

    // 3b) MLB games — rolling discovery window (D-056). D-050's edge-render template
    // (functions/mlb/game/[pk].js) has existed since 2026-07-26 with no sitemap entry
    // by design (discovery was home-snapshot-only); this closes that gap for anything
    // older than ~1 day without turning the sitemap into a live/churning feed — it's a
    // point-in-time snapshot of the last GAME_WINDOW_DAYS, same as every other section
    // here, only as fresh as the last time this script was run.
    try {
        const end = now;
        const start = new Date(now.getTime() - GAME_WINDOW_DAYS * 86400000);
        const sc = await jget(`https://statsapi.mlb.com/api/v1/schedule?sportId=1&startDate=${isoDate(start)}&endDate=${isoDate(end)}`);
        for (const d of (sc.dates || [])) {
            for (const g of (d.games || [])) {
                if (g.gamePk) add(urlTag(`/mlb/game/${g.gamePk}`, 'never', '0.4', d.date));
            }
        }
    } catch (e) { console.error('MLB games:', e.message); }

    // 4) NCAAF teams: FBS only, from the committed snapshot the team page itself
    // renders from (tools/ncaaf-teams.cjs). ESPN's all-teams list put ~260 FCS and
    // Division II pages in the sitemap that never had anything to show.
    try {
        const snap = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'content', 'ncaaf', 'teams.json'), 'utf8'));
        for (const [id, t] of Object.entries(snap.teams || {})) {
            add(urlTag(`/ncaaf/team/${id}/${slug(t.name)}`, 'weekly', '0.6'));
        }
    } catch (e) { console.error('NCAAF teams:', e.message); }

    // 5) NCAAF players — the site's own compact leaders endpoint (names+ids in one call)
    try {
        const cl = await jget(`${BASE}/api/ncaafstats?season=${CFB_SEASON}`);
        for (const cat of (cl.categories || [])) {
            for (const l of (cat.leaders || [])) {
                if (l.id && l.name) add(urlTag(`/ncaaf/player/${l.id}/${slug(l.name)}`, 'weekly', '0.5'));
            }
        }
    } catch (e) {
        // fallback: ESPN core leaders (ids only; canonical adds the slug)
        try {
            const cl = await jget(`https://sports.core.api.espn.com/v2/sports/football/leagues/college-football/seasons/${CFB_SEASON}/types/2/leaders?lang=en&region=us`);
            for (const cat of (cl.categories || [])) {
                for (const l of (cat.leaders || []).slice(0, 5)) {
                    const id = idFromRef(l.athlete && l.athlete.$ref);
                    if (id) add(urlTag(`/ncaaf/player/${id}`, 'weekly', '0.5'));
                }
            }
        } catch (e2) { console.error('NCAAF players:', e.message, '/', e2.message); }
    }

    // 5b) NCAAF games — rolling discovery window (D-132), same rationale as 3b's
    // MLB and 6b's NFL games sections: functions/ncaaf/game/[id].js (D-132) has
    // no other lasting discovery path once a game rolls off any weekly scores
    // view. Same dates=YYYYMMDD-YYYYMMDD range against site.api.espn.com NFL/MLB
    // already use here — this script runs outside Cloudflare (GitHub Actions),
    // so it isn't subject to the Cloudflare-egress block (D-062) that made the
    // Pages Functions switch to site.web.api.espn.com; matching the working
    // NFL/MLB pattern in this file, not the Functions convention. Live-checked
    // (via the production /api/ncaaf proxy) that a plain dates= range already
    // returns the full event set (91 events for a real week) — extra groups=/
    // limit= params were tried and made no measurable difference, so left out
    // rather than added speculatively.
    try {
        const end = now;
        const start = new Date(now.getTime() - GAME_WINDOW_DAYS * 86400000);
        const range = `${isoDate(start).replace(/-/g, '')}-${isoDate(end).replace(/-/g, '')}`;
        const sb = await jget(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=${range}`);
        for (const ev of (sb.events || [])) {
            if (ev.id) add(urlTag(`/ncaaf/game/${ev.id}`, 'never', '0.4', String(ev.date || '').slice(0, 10)));
        }
    } catch (e) { console.error('NCAAF games:', e.message); }

    // 6) NFL teams
    try {
        const nt = await jget('https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams');
        const teams = (nt.sports && nt.sports[0] && nt.sports[0].leagues && nt.sports[0].leagues[0] && nt.sports[0].leagues[0].teams) || [];
        for (const w of teams) {
            const t = w.team;
            if (t && t.abbreviation) add(urlTag(`/nfl/team/${t.abbreviation.toLowerCase()}/${slug(t.displayName || t.name)}`, 'daily', '0.6'));
        }
    } catch (e) { console.error('NFL teams:', e.message); }

    // 6b) NFL games — rolling discovery window, same rationale as 3b's MLB
    // games section: functions/nfl/game/[id].js has no other lasting discovery
    // path once a game rolls off any weekly scores view. ESPN's NFL scoreboard
    // accepts a date-range `dates=YYYYMMDD-YYYYMMDD` query the same way MLB's
    // schedule endpoint does; this section fails open (try/catch, logged) like
    // every other section if that assumption is ever wrong.
    try {
        const end = now;
        const start = new Date(now.getTime() - GAME_WINDOW_DAYS * 86400000);
        const range = `${isoDate(start).replace(/-/g, '')}-${isoDate(end).replace(/-/g, '')}`;
        const sb = await jget(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${range}`);
        for (const ev of (sb.events || [])) {
            if (ev.id) add(urlTag(`/nfl/game/${ev.id}`, 'never', '0.4', String(ev.date || '').slice(0, 10)));
        }
    } catch (e) { console.error('NFL games:', e.message); }

    // 7) NFL players (top fantasy-relevant by Sleeper search_rank)
    try {
        const players = await jget('https://api.sleeper.app/v1/players/nfl');
        const rows = Object.values(players)
            .filter(p => p && p.player_id && p.full_name && p.search_rank && p.search_rank < 400 && p.position && p.position !== 'DEF')
            .sort((a, b) => a.search_rank - b.search_rank);
        for (const p of rows) add(urlTag(`/nfl/player/${p.player_id}/${slug(p.full_name)}`, 'weekly', '0.5'));
    } catch (e) { console.error('NFL players:', e.message); }

    // 8) WNBA players — the site's own compact leaders endpoint (names+ids in one call)
    try {
        const wl = await jget(`${BASE}/api/wnbastats`);
        for (const cat of (wl.categories || [])) {
            for (const l of (cat.leaders || [])) {
                if (l.id && l.name) add(urlTag(`/wnba/player/${l.id}/${slug(l.name)}`, 'weekly', '0.5'));
            }
        }
    } catch (e) { console.error('WNBA players:', e.message); }

    // 9) NBA players (D-161) — same compact leaders endpoint pattern as WNBA
    try {
        const nl = await jget(`${BASE}/api/nbastats`);
        for (const cat of (nl.categories || [])) {
            for (const l of (cat.leaders || [])) {
                if (l.id && l.name) add(urlTag(`/nba/player/${l.id}/${slug(l.name)}`, 'weekly', '0.5'));
            }
        }
    } catch (e) { console.error('NBA players:', e.message); }

    // 10) NBA teams (parity #87) — ESPN's abbreviations, the key
    // functions/nba/team/[abbr]/[[slug]].js serves under.
    try {
        const bt = await jget('https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba/teams');
        const teams = (bt.sports && bt.sports[0] && bt.sports[0].leagues && bt.sports[0].leagues[0] && bt.sports[0].leagues[0].teams) || [];
        for (const w of teams) {
            const t = w.team;
            if (t && t.abbreviation) add(urlTag(`/nba/team/${t.abbreviation.toLowerCase()}/${slug(t.displayName || t.name)}`, 'daily', '0.6'));
        }
    } catch (e) { console.error('NBA teams:', e.message); }

    const xml =`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
    if (DRY) { console.log(`[dry] ${urls.length} urls (nothing written)`); return; }
    const out = path.join(process.cwd(), 'sitemap.xml');
    fs.writeFileSync(out, xml);
    console.log(`wrote ${out} — ${urls.length} urls (MLB season ${MLB_SEASON}, CFB ${CFB_SEASON})`);
}

main().catch(e => { console.error('gen-sitemap failed:', e); process.exit(1); });
