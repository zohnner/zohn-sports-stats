// One steward pass (spec §2): which agent PR lands, which wait, which go to the
// owner, which are stale. Pure; tools/merge/steward.cjs gathers the inputs.
'use strict';
const { classify } = require('./tiers.cjs');
const { rank } = require('./queue.cjs');

const LINK = /\b(?:refs|close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i;

function linkedIssue(body) {
    const m = LINK.exec(body || '');
    return m ? Number(m[1]) : null;
}

function decide(prs, ctx) {
    const { policy, now, today, queueItems, paused, window, deployCheckRunning } = ctx;
    const actions = [], candidates = [];
    let held = null;
    const agent = p => policy.branches.some(b => p.branch.startsWith(b));
    for (const p of prs) {
        if (!agent(p) || p.draft) continue;
        const handed = p.labels.includes('needs-owner') || p.labels.includes('ready-to-merge');
        if (!handed && now - p.headDate > policy.staleDays * 86400e3) { actions.push({ type: 'stale', pr: p.number }); continue; }
        if (p.labels.includes('needs-rebase')) {
            if (!p.current) continue;
            actions.push({ type: 'unlabel', pr: p.number, label: 'needs-rebase' });
        }
        if (!p.ciGreen || p.labels.includes('needs-owner')) continue;
        const { tier, reasons } = classify(p.files, policy, { branch: p.branch });
        if (tier === 'protected') { actions.push({ type: 'owner', pr: p.number, reasons }); continue; }
        const auto = policy.mode === 'auto' && policy.autoTiers.includes(tier);
        if (p.labels.includes('ready-to-merge')) {
            if (p.current && !auto) { held = held || p.number; continue; }
            if (!p.current) actions.push({ type: 'unlabel', pr: p.number, label: 'ready-to-merge' });
        }
        if (tier === 'site' && paused) { actions.push({ type: 'wait', pr: p.number, reason: `site merges paused: open auto-revert #${paused}` }); continue; }
        if (tier === 'site' && window.blocked) { actions.push({ type: 'wait', pr: p.number, reason: window.reason }); continue; }
        candidates.push({ p, tier, auto, r: rank(linkedIssue(p.body), queueItems, today) });
    }
    candidates.sort((a, b) => a.r - b.r || a.p.headDate - b.p.headDate);
    // A second held PR would be stamped with the same version as the first.
    if (held) {
        for (const c of candidates.filter(c => !c.auto)) actions.push({ type: 'wait', pr: c.p.number, reason: `#${held} is ready to merge; merge it first` });
        candidates.splice(0, candidates.length, ...candidates.filter(c => c.auto));
    }
    if (candidates.length && deployCheckRunning) {
        actions.push({ type: 'wait', pr: candidates[0].p.number, reason: 'previous merge still being checked' });
    } else if (candidates.length) {
        const { p, tier, auto } = candidates[0];
        actions.push({ type: 'land', pr: p.number, tier, auto, branch: p.branch, headSha: p.headSha });
    }
    return actions;
}

module.exports = { decide, linkedIssue };
