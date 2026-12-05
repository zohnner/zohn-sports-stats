// Which risk tier an agent PR is in (agent automation spec §1). Per file, the
// first match in protected → content → anytime → site wins; the PR takes its
// riskiest file's tier; anything unmatched is protected.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const TIERS = ['content', 'anytime', 'site', 'protected'];
const CHECK_ORDER = ['protected', 'content', 'anytime', 'site'];
const PLANTED = /test\(\s*['"`](planted fault[^'"`]*)/;
const CONTRACT_SHAPE = /\b(paths|invariants)\s*:|L\.(predicate|minCount|exactCount|deepCount|completedScores)\(/;

function loadPolicy() {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'policy.json'), 'utf8'));
}

function globToRe(glob) {
    const re = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*\*\//g, '\u0001').replace(/\*\*/g, '\u0002').replace(/\*/g, '[^/]*')
        .replace(/\u0001/g, '(?:.*/)?').replace(/\u0002/g, '.*');
    return new RegExp(`^${re}$`);
}

function fileTier(file, policy) {
    for (const tier of CHECK_ORDER) {
        if ((policy.tiers[tier] || []).some(g => globToRe(g).test(file))) return tier;
    }
    return 'protected';
}

const changedLines = patch => patch.split('\n').filter(l => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l));

function classify(files, policy, { branch }) {
    const reasons = [];
    let rank = 0;
    const raise = (tier, why) => { rank = Math.max(rank, TIERS.indexOf(tier)); if (why) reasons.push(why); };
    let siteLines = 0;
    for (const f of files) {
        const p = f.filename;
        if ((policy.tableOnly || []).includes(p)) {
            if (typeof f.patch !== 'string') raise('protected', `${p}: no patch to check`);
            else if (changedLines(f.patch).every(l => /^[+-]\|/.test(l))) raise('anytime');
            else raise('protected', `${p}: changes outside table rows`);
            continue;
        }
        const tier = fileTier(p, policy);
        raise(tier, tier === 'protected' ? `${p}: protected path` : null);
        if (tier === 'site') siteLines += (f.additions || 0) + (f.deletions || 0);
        if (p === 'index.html') {
            if (typeof f.patch !== 'string') raise('protected', 'index.html: no patch to check');
            else if (changedLines(f.patch).some(l => l.includes('Content-Security-Policy'))) raise('protected', 'index.html: CSP changed');
        }
        if (p.startsWith('tests/')) {
            if (f.status === 'removed') raise('protected', `${p}: test file deleted`);
            else if (typeof f.patch !== 'string') raise('protected', `${p}: no patch to check`);
            else {
                const titles = sign => new Set(changedLines(f.patch).filter(l => l[0] === sign)
                    .map(l => (PLANTED.exec(l) || [])[1]).filter(Boolean));
                const added = titles('+');
                const lost = [...titles('-')].filter(t => !added.has(t));
                if (lost.length) raise('protected', `${p}: planted-fault test removed: ${lost.join('; ')}`);
            }
        }
        if (branch.startsWith('responder/') && p.startsWith('tools/contracts/')) {
            if (typeof f.patch !== 'string' || changedLines(f.patch).some(l => CONTRACT_SHAPE.test(l))) {
                raise('protected', `${p}: responder changed a contract's paths or invariants`);
            }
        }
    }
    if (TIERS[rank] === 'site' && siteLines > policy.siteMaxLines) {
        raise('protected', `site change of ${siteLines} lines is over ${policy.siteMaxLines}`);
    }
    return { tier: TIERS[rank], reasons };
}

module.exports = { TIERS, loadPolicy, fileTier, classify, globToRe };
