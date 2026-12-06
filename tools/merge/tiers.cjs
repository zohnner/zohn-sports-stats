// Which risk tier an agent PR is in (agent automation spec §1). Per file, the
// first match in protected → content → anytime → site wins; the PR takes its
// riskiest file's tier; anything unmatched is protected. A rename is classified
// by both its old and new path, so moving a file out of a protected place counts.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const TIERS = ['content', 'anytime', 'site', 'protected'];
const CHECK_ORDER = ['protected', 'content', 'anytime', 'site'];
const PLANTED = /test\(\s*['"`](planted fault[^'"`]*)/;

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

const changedLines = patch => patch.split('\n').filter(l => /^[+-]/.test(l));

function classify(files, policy, { branch }) {
    const reasons = [];
    let rank = 0;
    const raise = (tier, why) => { rank = Math.max(rank, TIERS.indexOf(tier)); if (why) reasons.push(why); };
    let siteLines = 0;
    const responder = branch.startsWith('responder/');
    for (const f of files) {
        const p = f.filename;
        const prev = f.previous_filename && f.previous_filename !== p ? f.previous_filename : null;
        const paths = prev ? [p, prev] : [p];
        if (prev && paths.includes('CLAUDE.md')) {
            raise('protected', `CLAUDE.md moved: ${prev} -> ${p}`);
            continue;
        }
        if (!prev && (policy.tableOnly || []).includes(p)) {
            if (typeof f.patch !== 'string') raise('protected', `${p}: no patch to check`);
            else if (changedLines(f.patch).every(l => /^\+\|/.test(l))) raise('anytime');
            else raise('protected', `${p}: changes other than added table rows`);
            continue;
        }
        let pairRank = 0;
        for (const q of paths) {
            const tier = fileTier(q, policy);
            raise(tier, tier === 'protected' ? `${q}: protected path` : null);
            pairRank = Math.max(pairRank, TIERS.indexOf(tier));
        }
        if (TIERS[pairRank] === 'site') siteLines += (f.additions || 0) + (f.deletions || 0);
        if (prev && prev.startsWith('tests/') && !p.startsWith('tests/')) {
            raise('protected', 'test file moved out of tests/');
        }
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
        if (responder) {
            if (paths.includes('tools/contract-lib.cjs')) raise('protected', 'responder changed the contract helpers');
            if (paths.some(q => q.startsWith('tools/contracts/'))) {
                const movedOut = prev && prev.startsWith('tools/contracts/') && !p.startsWith('tools/contracts/');
                const edited = typeof f.patch !== 'string' || changedLines(f.patch).some(l => l[0] === '-');
                if (movedOut || edited) raise('protected', 'responder removed or edited contract lines');
            }
        }
    }
    if (TIERS[rank] === 'site' && siteLines > policy.siteMaxLines) {
        raise('protected', `site change of ${siteLines} lines is over ${policy.siteMaxLines}`);
    }
    return { tier: TIERS[rank], reasons };
}

module.exports = { TIERS, loadPolicy, fileTier, classify, globToRe };
