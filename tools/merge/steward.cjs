#!/usr/bin/env node
// The merge steward's GitHub side (spec §2). Gathers PRs, the queue, the pause
// flag and the game window, asks pick.cjs what to do, and does the housekeeping
// that needs no PR code: stale closes, owner hand-offs, deadline alerts.
//   node tools/merge/steward.cjs decide | housekeep <plan.json> | fail <pr> <msg> | ok <pr>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadPolicy } = require('./tiers.cjs');
const { decide, linkedIssue } = require('./pick.cjs');
const { readWindow, fetchJsonLive } = require('./windows.cjs');
const { parseQueue, atRisk } = require('./queue.cjs');

const ROOT = path.join(__dirname, '..', '..');
const repo = () => process.env.GITHUB_REPOSITORY;
const owner = () => process.env.GITHUB_REPOSITORY_OWNER;
const gh = (...a) => execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const ghJson = (...a) => JSON.parse(gh(...a) || 'null');

// A stamped head carries the steward's own `merge-steward/tested` status: its
// test job ran on that exact commit, and CI never runs on a GITHUB_TOKEN push.
function prFromApi(api, files, checkRuns, behindBy, headCommit, statuses = []) {
    return {
        number: api.number,
        branch: api.head.ref,
        draft: Boolean(api.draft),
        headSha: api.head.sha,
        headDate: Date.parse(headCommit.commit.committer.date),
        ciGreen: checkRuns.some(r => r.name === 'checks' && r.conclusion === 'success')
            || statuses.some(st => st.context === 'merge-steward/tested' && st.state === 'success'),
        labels: (api.labels || []).map(l => l.name),
        files,
        body: api.body || '',
        current: behindBy === 0,
    };
}

function ghPages(base) {
    const sep = base.includes('?') ? '&' : '?';
    const all = [];
    for (let page = 1; ; page++) {
        const rows = ghJson(`${base}${sep}per_page=100&page=${page}`);
        all.push(...rows);
        if (rows.length < 100) return all;
    }
}

// GitHub caps a PR file list; a short list must not let a protected path slip through unclassified.
function completeFiles(files, changedFiles) {
    if (files.length >= changedFiles) return files;
    return [...files, { filename: '<incomplete file list>', status: 'modified', additions: 0, deletions: 0, patch: '' }];
}

// Before post-deploy.yml reaches main the runs lookup 404s; that means none is running.
function postDeployRuns(r) {
    let n = 0;
    for (const status of ['in_progress', 'queued']) {
        try {
            n += ghJson(`repos/${r}/actions/workflows/post-deploy.yml/runs?status=${status}&per_page=1`).total_count || 0;
        } catch (e) {
            if (!/HTTP 404|Not Found/.test(`${e.message}${e.stderr || ''}`)) throw e;
        }
    }
    return n;
}

const etToday = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(now));

// CI runs on stacked PRs too, so green checks don't mean the PR is aimed at main.
const isAgentPr = (p, policy, r) => p.base.ref === 'main'
    && policy.branches.some(b => p.head.ref.startsWith(b))
    && Boolean(p.head.repo) && p.head.repo.full_name === r;

async function cmdDecide() {
    const policy = loadPolicy();
    const now = Date.now();
    const today = etToday(now);
    const r = repo();
    const open = ghPages(`repos/${r}/pulls?state=open`);
    const agent = open.filter(p => isAgentPr(p, policy, r));
    const prs = agent.map(p => prFromApi(
        p,
        completeFiles(ghPages(`repos/${r}/pulls/${p.number}/files`), ghJson(`repos/${r}/pulls/${p.number}`).changed_files),
        ghJson(`repos/${r}/commits/${p.head.sha}/check-runs?per_page=100`).check_runs,
        ghJson(`repos/${r}/compare/main...${p.head.sha}`).behind_by,
        ghJson(`repos/${r}/commits/${p.head.sha}`),
        ghJson(`repos/${r}/commits/${p.head.sha}/status`).statuses,
    ));
    const reverts = ghJson(`repos/${r}/issues?state=open&labels=auto-revert&per_page=50`)
        .filter(i => !(i.labels || []).some(l => l.name === 'revert-confirmed'));
    const { items, errors } = parseQueue(fs.readFileSync(path.join(ROOT, 'GOALS.md'), 'utf8'));
    errors.forEach(e => console.log(`queue: ${e}`));
    const nums = [...new Set(items.flatMap(i => (i.after ? [i.issue, i.after] : [i.issue])))];
    const closed = new Set(nums.filter(n => ghJson(`repos/${r}/issues/${n}`).state === 'closed'));
    const window = prs.length ? await readWindow(fetchJsonLive, now, policy.gameLeadMinutes) : { blocked: false, reason: 'no agent PRs' };
    const deployCheckRunning = postDeployRuns(r) > 0;
    const actions = decide(prs, { policy, now, today, queueItems: items, paused: reverts[0] ? reverts[0].number : null, window, deployCheckRunning });
    const linked = new Set(open.map(p => linkedIssue(p.body)).filter(Boolean));
    const plan = { actions, window, atRisk: atRisk(items, { today, closed, linked }).map(i => i.issue) };
    fs.writeFileSync('plan.json', JSON.stringify(plan, null, 2));
    console.log(JSON.stringify(plan, null, 2));
    const land = actions.find(a => a.type === 'land');
    if (land && process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, [`land_pr=${land.pr}`, `land_branch=${land.branch}`, `land_sha=${land.headSha}`,
            `land_tier=${land.tier}`, `land_auto=${land.auto}`].join('\n') + '\n');
    }
}

const comment = (pr, body) => gh('-X', 'POST', `repos/${repo()}/issues/${pr}/comments`, '-f', `body=${body}`);
const label = (pr, name) => gh('-X', 'POST', `repos/${repo()}/issues/${pr}/labels`, '-f', `labels[]=${name}`);
const unlabel = (pr, name) => { try { gh('-X', 'DELETE', `repos/${repo()}/issues/${pr}/labels/${name}`); } catch (_) { /* already gone */ } };

const hasOpenIssue = (issues, title) => issues.some(i => i.title === title);

function openIssue(title, body, labels = []) {
    const args = ['-X', 'POST', `repos/${repo()}/issues`, '-f', `title=${title}`, '-f', `body=${body}`];
    labels.forEach(l => args.push('-f', `labels[]=${l}`));
    gh(...args);
}

function cmdHousekeep(planPath) {
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    for (const a of plan.actions) {
        if (a.type === 'stale') {
            comment(a.pr, 'Closed by the merge steward: no new commits in 5 days. The work goes back to the queue; a later run can start it again on a fresh branch.');
            gh('-X', 'PATCH', `repos/${repo()}/pulls/${a.pr}`, '-f', 'state=closed');
        } else if (a.type === 'owner') {
            label(a.pr, 'needs-owner');
            comment(a.pr, `Left for @${owner()} (protected tier):\n\n${a.reasons.map(x => `- ${x}`).join('\n')}`);
        } else if (a.type === 'unlabel') {
            unlabel(a.pr, a.label);
        } else if (a.type === 'wait') {
            console.log(`#${a.pr} waits: ${a.reason}`);
        }
    }
    const existing = ghJson(`repos/${repo()}/issues?state=open&labels=deadline-at-risk&per_page=100`);
    for (const n of plan.atRisk) {
        const title = `deadline-at-risk: #${n}`;
        if (!hasOpenIssue(existing, title)) openIssue(title, `@${owner()} #${n} has a queue deadline within 48 hours and no open PR.`, ['deadline-at-risk']);
    }
}

function cmdFail(pr, msg) {
    const labels = ghJson(`repos/${repo()}/issues/${pr}`).labels.map(l => l.name);
    if (labels.includes('steward-error')) {
        const title = `merge steward failed twice on #${pr}`;
        if (!hasOpenIssue(ghPages(`repos/${repo()}/issues?state=open`), title)) {
            openIssue(title, `@${owner()} The steward failed two passes in a row on #${pr}.\n\n${msg}`);
        }
    } else {
        label(pr, 'steward-error');
        comment(pr, `Merge steward pass failed; not merged.\n\n${msg}`);
    }
}

module.exports = { isAgentPr, prFromApi, completeFiles, hasOpenIssue, etToday };

if (require.main === module) {
    const [cmd, a, b] = process.argv.slice(2);
    const run = { decide: () => cmdDecide(), housekeep: () => cmdHousekeep(a), fail: () => cmdFail(a, b || ''), ok: () => unlabel(a, 'steward-error') }[cmd];
    if (!run) { console.error('usage: steward.cjs decide | housekeep <plan.json> | fail <pr> <msg> | ok <pr>'); process.exitCode = 2; }
    else Promise.resolve().then(run).catch(e => { console.error(e.message); process.exitCode = 1; });
}
