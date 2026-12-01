#!/usr/bin/env node
// Heat monitor (D-220). Polls free public news signals, fires when a watched
// name and an event co-spike in 2+ source families within 30 minutes, and
// writes candidate stories as JSON for the clip pipeline. It never posts.
//
//   node tools/heat/heat-monitor.cjs                 one run; writes state + candidates
//   node tools/heat/heat-monitor.cjs --dry-run       fetch and detect; write nothing
//   node tools/heat/heat-monitor.cjs --fixtures DIR  read feeds from DIR instead of the network
//   options: --state FILE (default tools/heat/heat-state.local.json)
//            --out FILE   (default tools/heat/candidates.local.json; also appends .jsonl)
//            --no-primetime   don't add this week's primetime NFL teams
//            --min-families N (default 2)   --now ISO (for replays)
// Exit code 0 on a clean run, also when some sources failed (their status is in
// the output's `health`); 2 only when every source failed.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./heat-core.cjs');
const shows = require('../scan-registry/shows.json');

const DIR = __dirname;
// No URL in the UA: ESPN's edge answers 403 to one (checked 2026-11-30).
const UA = 'SportStrata-heat-monitor/1.0';

function args(argv) {
    const o = { 'min-families': 2 };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i];
        if (!k.startsWith('--')) continue;
        const key = k.slice(2);
        if (['dry-run', 'no-primetime'].includes(key)) o[key] = true;
        else o[key] = argv[++i];
    }
    return o;
}

const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return fallback; } };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// One fetch, never throws: { ok, status, body } or { ok:false, error }.
async function get(url, { json = false, headers = {} } = {}) {
    try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 20000);
        const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) return { ok: false, status: res.status };
        return { ok: true, status: res.status, body: json ? await res.json() : await res.text() };
    } catch (e) {
        return { ok: false, error: String(e && e.message || e) };
    }
}

let redditToken = null;
async function redditAuth() {
    const id = process.env.REDDIT_CLIENT_ID, secret = process.env.REDDIT_CLIENT_SECRET;
    if (!id || !secret) return null;
    if (redditToken) return redditToken;
    try {
        const res = await fetch('https://www.reddit.com/api/v1/access_token', {
            method: 'POST',
            headers: { 'User-Agent': UA, Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'grant_type=client_credentials',
        });
        const j = res.ok ? await res.json() : null;
        redditToken = j && j.access_token ? j.access_token : null;
    } catch (_) { redditToken = null; }
    return redditToken;
}

// Fixture mode reads <DIR>/<source id>.(xml|json); a missing file is a failed source.
function fixtureReader(dir) {
    return async (id, json) => {
        const f = path.join(dir, `${id}.${json ? 'json' : 'xml'}`);
        if (!fs.existsSync(f)) return { ok: false, status: 'no fixture' };
        const text = fs.readFileSync(f, 'utf8');
        return { ok: true, status: 200, body: json ? JSON.parse(text) : text };
    };
}

function googleQueries(names, per) {
    const out = [];
    for (let i = 0; i < names.length; i += per) out.push(names.slice(i, i + per));
    return out;
}

// Collect every source; returns { items, health }.
async function collect(cfg, watchlist, read) {
    const items = [], health = [];
    const run = async (id, family, json, fetcher, parse) => {
        const r = await fetcher();
        health.push({ id, family, ok: r.ok, status: r.status || r.error || null });
        if (r.ok) { try { items.push(...parse(r.body)); } catch (e) { health[health.length - 1].ok = false; health[health.length - 1].status = 'parse error'; } }
    };
    const gn = cfg.sources.googleNews;
    const groups = googleQueries(watchlist.map(w => w.name), gn.namesPerQuery || 6);
    for (const [i, g] of groups.entries()) {
        const q = encodeURIComponent(g.map(n => `"${n}"`).join(' OR '));
        const id = `google-news-${i + 1}`;
        await run(id, gn.family, false, () => read(id, false, gn.urlTemplate.replace('{query}', q)), x => core.parseRss(x, 'google_news'));
    }
    for (const f of cfg.sources.feeds) {
        const json = f.format === 'espn-json' || f.format === 'reddit';
        let url = f.url, headers = {};
        if (f.format === 'reddit' && !cfg.fixtures) {
            const tok = await redditAuth();
            if (tok && f.oauthUrl) { url = f.oauthUrl; headers = { Authorization: `Bearer ${tok}` }; }
        }
        const parse = { 'espn-json': core.parseEspnNews, rss: x => core.parseRss(x, f.family), trends: core.parseTrends, reddit: x => core.parseReddit(x) }[f.format];
        await run(f.id, f.family, json, () => read(f.id, json, url, headers), parse);
    }
    for (const s of cfg.shows) {
        const id = `show-${slug(s.name)}`;
        const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${s.youtube.channelId}`;
        await run(id, 'shows', false, () => read(id, false, url), x => core.parseYouTube(x, s.name));
    }
    return { items, health };
}

async function main() {
    const o = args(process.argv.slice(2));
    const now = o.now ? Date.parse(o.now) : Date.now();
    const statePath = o.state || path.join(DIR, 'heat-state.local.json');
    const outPath = o.out || path.join(DIR, 'candidates.local.json');
    const sources = readJson(path.join(DIR, 'sources.json'));
    const wl = readJson(path.join(DIR, 'watchlist.json'), { names: [] });
    const cfg = { sources, shows: (shows.sources || []).filter(s => s.youtube && s.youtube.channelId), fixtures: o.fixtures };

    const read = o.fixtures ? fixtureReader(path.resolve(o.fixtures))
        : (id, json, url, headers) => get(url, { json, headers });

    let watchlist = wl.names.slice();
    let liveWindows = [];
    const sb = await read('espn-nfl-scoreboard', true, 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard');
    if (sb.ok) liveWindows = core.liveWindows(sb.body);
    if (!o['no-primetime']) {
        if (sb.ok) {
            const have = new Set(watchlist.map(w => w.name));
            for (const t of core.primetimeTeams(sb.body)) if (!have.has(t.name)) { watchlist.push(t); have.add(t.name); }
        }
    }

    const { items, health } = await collect(cfg, watchlist, read);
    const prev = readJson(statePath, core.emptyState());
    const { candidates, state } = core.detect(items, prev, now, { watchlist, liveWindows, minFamilies: Number(o['min-families']) || 2 });
    const report = {
        ranAt: new Date(now).toISOString(), dryRun: !!o['dry-run'], itemCount: items.length,
        watching: watchlist.length, health, candidates,
    };

    if (!o['dry-run']) {
        fs.writeFileSync(statePath, JSON.stringify(state));
        fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
        if (candidates.length) fs.appendFileSync(outPath.replace(/\.json$/, '.jsonl'), candidates.map(c => JSON.stringify(c)).join('\n') + '\n');
    }
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    process.exitCode = health.length && health.every(h => !h.ok) ? 2 : 0;
}

if (require.main === module) main();
module.exports = { googleQueries, fixtureReader, collect };
