#!/usr/bin/env node
// Insider watch replacement fetch (D-220). Prints { ranAt, health, posts } where
// posts are { author, text, timestamp, url, source, insider }, newest first.
//
//   node tools/insiders/fetch-insiders.cjs [--since-minutes 120] [--only rapoport,thamel]
//                                          [--fixtures DIR] [--now ISO]
// Order per insider: Threads (only with THREADS_ACCESS_TOKEN, an owner token on
// an approved Meta app), Bluesky (only accounts marked active in insiders.json),
// Google News RSS (always). Read-only; posts nothing.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./insiders-core.cjs');

const UA = 'SportStrata-insider-watch/1.0';

function args(argv) {
    const o = {};
    for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[++i];
    return o;
}

async function get(url, json) {
    try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 20000);
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) return { ok: false, status: res.status };
        return { ok: true, body: json ? await res.json() : await res.text() };
    } catch (e) {
        return { ok: false, status: String(e && e.message || e) };
    }
}

function fixtureGet(dir) {
    return async (key, json) => {
        const f = path.join(dir, `${key}.${json ? 'json' : 'xml'}`);
        if (!fs.existsSync(f)) return { ok: false, status: 'no fixture' };
        const t = fs.readFileSync(f, 'utf8');
        return { ok: true, body: json ? JSON.parse(t) : t };
    };
}

// Never log the token: Threads URLs carry it, so health records the platform only.
async function run({ registry, now, sinceMinutes, only, read, threadsToken }) {
    const health = [], posts = [];
    const days = registry.dormantAfterDays || 21;
    for (const ins of registry.insiders) {
        if (only && !only.includes(ins.id)) continue;
        if (ins.threads && ins.threads.username && ins.threads.active !== false) {
            if (!threadsToken) health.push({ insider: ins.id, source: 'threads', state: 'skipped', status: 'no THREADS_ACCESS_TOKEN' });
            else {
                const r = await read(`threads-${ins.id}`, true, core.threadsUrl(ins.threads.username, threadsToken));
                const got = r.ok ? core.parseThreads(r.body, ins) : [];
                const state = r.ok ? core.activity(got, now, days) : 'failed';
                health.push({ insider: ins.id, source: 'threads', state, status: r.ok ? got.length : r.status });
                if (state === 'active') posts.push(...got);
            }
        }
        if (ins.bluesky && ins.bluesky.handle && ins.bluesky.active) {
            const r = await read(`bluesky-${ins.id}`, true, core.blueskyUrl(ins.bluesky.handle));
            const got = r.ok ? core.parseBluesky(r.body, ins) : [];
            const state = r.ok ? core.activity(got, now, days) : 'failed';
            health.push({ insider: ins.id, source: 'bluesky', state, status: r.ok ? got.length : r.status });
            if (state === 'active') posts.push(...got);
        }
        const r = await read(`gnews-${ins.id}`, false, core.googleNewsUrl(ins.name));
        const got = r.ok ? core.parseGoogleNews(r.body, ins) : [];
        health.push({ insider: ins.id, source: 'google_news', state: r.ok ? (got.length ? 'active' : 'empty') : 'failed', status: r.ok ? got.length : r.status });
        posts.push(...got);
    }
    return { ranAt: new Date(now).toISOString(), health, posts: core.merge(posts, { sinceMs: now - sinceMinutes * 60000 }) };
}

async function main() {
    const o = args(process.argv.slice(2));
    const registry = JSON.parse(fs.readFileSync(path.join(__dirname, 'insiders.json'), 'utf8'));
    const now = o.now ? Date.parse(o.now) : Date.now();
    const read = o.fixtures ? fixtureGet(path.resolve(o.fixtures)) : (key, json, url) => get(url, json);
    const out = await run({
        registry, now, sinceMinutes: Number(o['since-minutes']) || 120,
        only: o.only ? o.only.split(',') : null, read, threadsToken: process.env.THREADS_ACCESS_TOKEN || null,
    });
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    process.exitCode = out.health.every(h => h.state === 'failed' || h.state === 'skipped') ? 2 : 0;
}

if (require.main === module) main();
module.exports = { run, fixtureGet };
