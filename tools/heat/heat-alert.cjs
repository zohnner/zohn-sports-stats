#!/usr/bin/env node
// Heat alerts (D-223). Turns one heat-monitor run's report into the comment the
// workflow posts on the pinned "Heat alerts" issue, so the owner gets a phone
// push for every new candidate without waiting on Muse.
//
//   node tools/heat/heat-alert.cjs REPORT.json [--mention LOGIN] > comment.md
//   prints nothing (exit 0) when the run fired no candidates.
//
// Headlines and titles come from news feeds, so they are data: one line each,
// @-mentions defused (no stranger gets pinged), markdown link syntax broken,
// and only http(s) links are kept.
const fs = require('node:fs');

const MAX_SOURCES = 4;
const MAX_UPLOADS = 2;

function clean(s, max = 200) {
    return String(s == null ? '' : s)
        .replace(/\s+/g, ' ')
        .replace(/@/g, '@​')
        .replace(/[[\]<>`|]/g, c => '\\' + c)
        .trim()
        .slice(0, max);
}

function safeUrl(u) {
    try {
        const url = new URL(String(u));
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.replace(/[()\s]/g, c => ({ '(': '%28', ')': '%29' })[c] || '%20') : null;
    } catch (_) { return null; }
}

function link(title, url) {
    const u = safeUrl(url);
    return u ? `[${clean(title, 120)}](${u})` : clean(title, 120);
}

function etTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET';
}

function candidateBlock(c) {
    const e = c.entity || {};
    const who = [e.team, e.sport && String(e.sport).toUpperCase()].filter(Boolean).map(x => clean(x, 20)).join(' · ');
    const lines = [
        `### ${clean(e.name, 80)}: ${clean(c.event, 30)}${c.update ? ' (update)' : ''}`,
        `> ${clean(c.headline, 240)}`,
        '',
        `${who ? who + ' · ' : ''}${c.sourceCount} sources (${(c.sourceFamilies || []).map(f => clean(f, 20)).join(', ')}) · ${c.mentionCount} mentions in ${c.windowMinutes} min · first seen ${etTime(c.firstSeenAt)} · score ${c.score}`,
    ];
    const uploads = (c.showUploads || []).slice(0, MAX_UPLOADS);
    if (uploads.length) {
        lines.push('', '**Show segments:**');
        for (const u of uploads) lines.push(`- ${clean(u.show, 40)}: ${link(u.title, u.url)}${u.fullShow ? ' (full show)' : ''}`);
    }
    const sources = (c.sources || []).slice(0, MAX_SOURCES);
    if (sources.length) {
        lines.push('', '**Sources:**');
        for (const s of sources) lines.push(`- ${clean(s.family, 20)}: ${link(s.title, s.url)}`);
    }
    if ((c.searchHints || []).length) lines.push('', `Search: ${c.searchHints.map(h => '`' + String(h).replace(/[`\n]/g, '').slice(0, 80) + '`').join(' · ')}`);
    return lines.join('\n');
}

// The comment body for one run, or '' when nothing fired.
function alertComment(report, { mention } = {}) {
    const cands = (report && report.candidates) || [];
    if (!cands.length) return '';
    const head = `🔥 **${cands.length} new ${cands.length === 1 ? 'story' : 'stories'}**${mention ? ` for @${mention}` : ''} · ${etTime(report.ranAt)}`;
    return [head, '', cands.map(candidateBlock).join('\n\n---\n\n')].join('\n') + '\n';
}

module.exports = { alertComment, clean, safeUrl };

if (require.main === module) {
    const argv = process.argv.slice(2);
    const file = argv.find(a => !a.startsWith('--'));
    const mi = argv.indexOf('--mention');
    const mention = mi >= 0 ? argv[mi + 1] : undefined;
    if (!file) { console.error('usage: heat-alert.cjs REPORT.json [--mention LOGIN]'); process.exitCode = 1; }
    else process.stdout.write(alertComment(JSON.parse(fs.readFileSync(file, 'utf8')), { mention }));
}
