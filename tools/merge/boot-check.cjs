#!/usr/bin/env node
// Does the site boot? Home and each sport landing, in a real browser. The
// cheapest check that catches a TDZ or syntax error taking a page down (the
// 2026-08-02 and 2026-12-01 Home outages). Needs playwright (installed by the
// workflow).
//   node tools/merge/boot-check.cjs <base-url>     exit 0 ok, 2 failing
'use strict';
const { blockTracking } = require('../audit/no-track.cjs');

const LANDINGS = ['/', '/mlb', '/nfl', '/ncaaf', '/ncaab', '/wnba', '/nba'];
const MIN_TEXT = 200;

function judgeBoot(visits) {
    const problems = [];
    for (const v of visits) {
        for (const e of v.errors) problems.push(`${v.path}: page error: ${e}`);
        if (v.textLength < MIN_TEXT) problems.push(`${v.path}: content area nearly empty (${v.textLength} chars)`);
    }
    return { ok: problems.length === 0, problems };
}

// Preview deploys are behind Cloudflare Access; the merge workflow passes a service token.
function accessHeaders(env) {
    const id = env.CF_ACCESS_CLIENT_ID;
    const secret = env.CF_ACCESS_CLIENT_SECRET;
    return id && secret ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret } : {};
}

// Playwright's extraHTTPHeaders go to every origin a page requests, and the
// page is PR code, so the token is attached to same-origin requests only.
function headersFor(requestUrl, base, env) {
    try {
        return new URL(requestUrl).origin === new URL(base).origin ? accessHeaders(env) : {};
    } catch { return {}; }
}

async function visitAll(base) {
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    const visits = [];
    try {
        const context = await browser.newContext();
        if (Object.keys(accessHeaders(process.env)).length) {
            await context.route('**/*', route => {
                const h = headersFor(route.request().url(), base, process.env);
                return Object.keys(h).length ? route.continue({ headers: { ...route.request().headers(), ...h } }) : route.continue();
            });
        }
        for (const path of LANDINGS) {
            const page = await context.newPage();
            await blockTracking(page);
            const errors = [];
            page.on('pageerror', e => errors.push(String(e.message || e).slice(0, 200)));
            try {
                await page.goto(base + path, { waitUntil: 'load', timeout: 45000 });
                await page.waitForTimeout(5000);
            } catch (e) { errors.push(`navigation: ${String(e.message).slice(0, 200)}`); }
            const textLength = await page.evaluate(() => (document.querySelector('#playersGrid')?.innerText || '').trim().length).catch(() => 0);
            visits.push({ path, errors, textLength });
            await page.close();
        }
    } finally { await browser.close(); }
    return visits;
}

module.exports = { judgeBoot, visitAll, accessHeaders, headersFor, LANDINGS };

if (require.main === module) {
    const base = (process.argv[2] || '').replace(/\/$/, '');
    if (!base) { console.error('usage: node tools/merge/boot-check.cjs <base-url>'); process.exitCode = 2; }
    else visitAll(base).then(v => {
        const r = judgeBoot(v);
        r.problems.forEach(p => console.log('❌ ' + p));
        if (r.ok) console.log(`✅ ${LANDINGS.length} pages booted`);
        process.exitCode = r.ok ? 0 : 2;
    }, e => { console.error(e.message); process.exitCode = 2; });
}
