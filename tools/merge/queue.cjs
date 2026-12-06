// The owner's work order (spec §4): a fenced block in GOALS.md. Build runs,
// the steward and the desk brief all read it, so ranking lives in one place.
'use strict';
const BLOCK = /<!-- queue:start -->([\s\S]*?)<!-- queue:end -->/;
const ITEM = /^\d+\.\s+#(\d+)\s+([a-z]+)((?:\s+[a-z]+:\S+)*)$/;

const days = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

function parseQueue(md) {
    const block = BLOCK.exec(md);
    const items = [], errors = [];
    if (!block) return { items, errors };
    const lines = block[1].split('\n').map(l => l.trim()).filter(Boolean);
    lines.forEach((line, i) => {
        const m = ITEM.exec(line);
        if (!m) { errors.push(`line ${i + 1}: "${line}"`); return; }
        const item = { issue: Number(m[1]), lane: m[2] };
        for (const [, k, v] of m[3].matchAll(/([a-z]+):(\S+)/g)) {
            if (k === 'deadline' && /^\d{4}-\d{2}-\d{2}$/.test(v)) item.deadline = v;
            else if (k === 'after' && /^#\d+$/.test(v)) item.after = Number(v.slice(1));
            else errors.push(`line ${i + 1}: unknown "${k}:${v}"`);
        }
        item.pos = items.length;
        items.push(item);
    });
    return { items, errors };
}

const due = (item, today) => Boolean(item.deadline) && days(today, item.deadline) <= 7;

function ordered(items, today) {
    return [...items].sort((a, b) => {
        const da = due(a, today), db = due(b, today);
        if (da !== db) return da ? -1 : 1;
        if (da && db && a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
        return a.pos - b.pos;
    });
}

function next(items, { lane, today, closed }) {
    return ordered(items, today).find(i => i.lane === lane && !closed.has(i.issue)
        && (i.after == null || closed.has(i.after))) || null;
}

function rank(issue, items, today) {
    const i = ordered(items, today).findIndex(x => x.issue === issue);
    return i < 0 ? Infinity : i;
}

function atRisk(items, { today, closed, linked }) {
    return items.filter(i => i.deadline && days(today, i.deadline) <= 2 && !closed.has(i.issue) && !linked.has(i.issue));
}

module.exports = { parseQueue, ordered, next, rank, atRisk };
