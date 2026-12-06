#!/usr/bin/env node
// Waits for Cloudflare Pages to finish deploying a commit and prints its deploy
// URL. The git integration reports each deploy as a "Cloudflare Pages" check run
// whose summary carries the URL (verified 2026-12-05).
//   node tools/merge/wait-deploy.cjs <sha> [--timeout-min 20]
'use strict';
const { execFileSync } = require('node:child_process');

function previewUrl(summary) {
    const m = /https:\/\/[a-z0-9-]+\.zohn-sports-stats\.pages\.dev/.exec(summary || '');
    return m ? m[0] : null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitDeploy(sha, timeoutMin) {
    const repo = process.env.GITHUB_REPOSITORY;
    const until = Date.now() + timeoutMin * 60e3;
    while (Date.now() < until) {
        let runs;
        try {
            runs = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`, '--jq', '.check_runs'], { encoding: 'utf8' }));
        } catch (e) {
            console.error(`check-runs lookup failed, still polling: ${e.message}`);
            await sleep(30000);
            continue;
        }
        const cf = runs.filter(r => r.name === 'Cloudflare Pages').sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))[0];
        if (cf && cf.status === 'completed') {
            if (cf.conclusion !== 'success') throw new Error(`Cloudflare Pages deploy ${cf.conclusion}`);
            const url = previewUrl(cf.output && cf.output.summary);
            if (!url) throw new Error('deploy finished but its summary has no URL');
            return url;
        }
        await sleep(30000);
    }
    throw new Error(`no finished Cloudflare Pages deploy for ${sha} within ${timeoutMin} minutes`);
}

module.exports = { previewUrl, waitDeploy };

if (require.main === module) {
    const argv = process.argv.slice(2);
    const t = argv.indexOf('--timeout-min');
    waitDeploy(argv[0], t >= 0 ? Number(argv[t + 1]) : 20)
        .then(url => console.log(url), e => { console.error(e.message); process.exitCode = 2; });
}
