// ============================================================
// Boot-time TDZ guard. Classic scripts run top to bottom, so a top-level
// call (setupNavigation(), an IIFE) that synchronously reaches a top-level
// const/let/class declared further down the SAME file throws "Cannot access
// 'X' before initialization" and stops the rest of the file. That took Home
// down on 2026-08-02 and again on 2026-12-01 (_HOME_TAB_SPORTS, reached via
// setupNavigation -> ... -> loadHome -> _syncHomeScoresLink).
//
// Static, not run: from every load-time statement it follows direct calls to
// top-level functions across the whole index.html chain. Callbacks are
// followed only when they run on the spot (IIFEs, forEach/map/find/...,
// new Promise); listeners, .then, timers and anything after an `await` run
// once the files have loaded, so they are skipped. All branches count, so a
// route that is not Home is covered too.
// Run: node --test tests/bootTdz.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// Comments and '...'/"..." strings become spaces (line numbers kept);
// template literal text is kept so ${...} calls still count.
function strip(src) {
    let out = '';
    let i = 0;
    const n = src.length;
    while (i < n) {
        const c = src[i];
        if (c === '/' && src[i + 1] === '/') {
            let j = src.indexOf('\n', i);
            if (j < 0) j = n;
            out += ' '.repeat(j - i);
            i = j;
        } else if (c === '/' && src[i + 1] === '*') {
            let j = src.indexOf('*/', i + 2);
            j = j < 0 ? n : j + 2;
            out += src.slice(i, j).replace(/[^\n]/g, ' ');
            i = j;
        } else if (c === "'" || c === '"') {
            let j = i + 1;
            while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
            out += ' '.repeat(Math.min(j + 1, n) - i);
            i = j + 1;
        } else {
            out += c;
            i++;
        }
    }
    return out;
}

const OPEN = '([{';
const CLOSE = ')]}';

function closer(t, i) {
    let d = 0;
    for (let j = i; j < t.length; j++) {
        if (OPEN.includes(t[j])) d++;
        else if (CLOSE.includes(t[j]) && --d === 0) return j;
    }
    return t.length - 1;
}

function exprEnd(t, i) {
    let d = 0;
    for (let j = i; j < t.length; j++) {
        const c = t[j];
        if (OPEN.includes(c)) d++;
        else if (CLOSE.includes(c)) { if (d === 0) return j; d--; }
        else if ((c === ',' || c === ';') && d === 0) return j;
    }
    return t.length;
}

const isSpace = c => c === ' ' || c === '\n' || c === '\t' || c === '\r';
const isWord = c => /[\w$]/.test(c);

function wordBefore(t, k) {
    let e = k;
    while (e > 0 && isSpace(t[e - 1])) e--;
    let s = e;
    while (s > 0 && isWord(t[s - 1])) s--;
    return { word: t.slice(s, e), start: s };
}

const FN = /\b(async\s+)?function\b[\s*]*[\w$]*\s*\(|(?:\basync\s+)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/g;

function* nestedFns(t) {
    for (const m of t.matchAll(FN)) {
        const s = m.index;
        const isAsync = /^async\b/.test(t.slice(s, s + 6));
        if (m[0].trimEnd().endsWith('(')) {
            const b = t.indexOf('{', closer(t, s + m[0].length - 1));
            if (b < 0) continue;
            yield { s, b, e: closer(t, b), isAsync };
        } else {
            let k = s + m[0].length;
            while (k < t.length && isSpace(t[k])) k++;
            if (t[k] === '{') yield { s, b: k, e: closer(t, k), isAsync };
            else yield { s, b: k, e: exprEnd(t, k) - 1, isAsync };
        }
    }
}

const SYNC_CALLEES = new Set(['forEach', 'map', 'filter', 'find', 'findIndex', 'findLast', 'some', 'every',
    'reduce', 'reduceRight', 'sort', 'flatMap', 'Promise']);

function runsNow(t, s, e) {
    let j = e + 1;
    while (j < t.length && (isSpace(t[j]) || t[j] === ')')) j++;
    if (t[j] === '(') {
        let k = s;
        const w = wordBefore(t, k);
        if (w.word === 'async') k = w.start;
        while (k > 0 && isSpace(t[k - 1])) k--;
        if (t[k - 1] === '(') return true;
    }
    let d = 0;
    for (let k = s - 1; k >= 0; k--) {
        const c = t[k];
        if (CLOSE.includes(c)) d++;
        else if (OPEN.includes(c)) {
            if (d === 0) return c === '(' && SYNC_CALLEES.has(wordBefore(t, k).word);
            d--;
        }
    }
    return false;
}

// The code that runs synchronously when `t` runs: deferred callbacks blanked,
// async bodies cut at their first await.
function syncText(t, isAsync = false) {
    let src = t;
    if (isAsync) {
        const m = /\bawait\b/.exec(src);
        if (m) src = src.slice(0, m.index);
    }
    const out = src.split('');
    const blank = (from, to) => { for (let k = from; k <= to && k < out.length; k++) if (out[k] !== '\n') out[k] = ' '; };
    const spans = [];
    for (const { s, b, e, isAsync: a } of nestedFns(src)) {
        if (spans.some(([x, y]) => x <= s && e <= y)) continue;
        if (!runsNow(src, s, e)) {
            spans.push([s, e]);
            blank(b, e);
        } else if (a) {
            const m = /\bawait\b/.exec(src.slice(b, e + 1));
            if (m) { spans.push([b + m.index, e]); blank(b + m.index, e); }
        }
    }
    return out.join('');
}

const DECL = /^(?:const|let|class)\s+([A-Za-z_$][\w$]*)/;
const FUNC = /^(async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/;
const IDENT = /(?<![\w$.])[A-Za-z_$][\w$]*/g;
const CALL = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g;

// A top-level statement starts at a column-0 line that isn't a closer.
function statements(src) {
    const lines = strip(src).split('\n');
    const starts = [];
    lines.forEach((l, i) => { if (l && !isSpace(l[0]) && !CLOSE.includes(l[0])) starts.push(i); });
    return starts.map((a, k) => ({ line: a + 1, text: lines.slice(a, starts[k + 1] ?? lines.length).join('\n') }));
}

// scripts: [{ file, src }] in load order.
function analyze(scripts) {
    const funcs = new Map();
    const files = scripts.map(({ file, src }) => {
        const stmts = statements(src);
        for (const { text } of stmts) {
            const m = FUNC.exec(text);
            if (!m) continue;
            const b = text.indexOf('{', closer(text, m[0].length - 1));
            if (b >= 0) funcs.set(m[2], syncText(text.slice(b), Boolean(m[1])));
        }
        return { file, stmts };
    });
    const reach = code => {
        const names = new Set(code.match(IDENT) || []);
        const fns = new Set();
        const todo = [...code.matchAll(CALL)].map(m => m[1]);
        while (todo.length) {
            const x = todo.pop();
            if (fns.has(x) || !funcs.has(x)) continue;
            fns.add(x);
            const body = funcs.get(x);
            for (const id of body.match(IDENT) || []) names.add(id);
            for (const m of body.matchAll(CALL)) todo.push(m[1]);
        }
        return { names, fns };
    };
    const findings = [];
    const reached = new Map();
    for (const { file, stmts } of files) {
        const decls = new Map();
        for (const { line, text } of stmts) {
            const m = DECL.exec(text);
            if (m && !decls.has(m[1])) decls.set(m[1], line);
        }
        const fileReached = new Set();
        for (const { line, text } of stmts) {
            if (DECL.test(text) || FUNC.test(text) || text.startsWith('var ')) continue;
            const { names, fns } = reach(syncText(text));
            fns.forEach(f => fileReached.add(f));
            for (const [name, declLine] of decls) {
                if (declLine <= line || !names.has(name)) continue;
                const via = [...fns].filter(f => new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(funcs.get(f)));
                findings.push(`${file}:${line} runs at load and reaches \`${name}\` (declared ${file}:${declLine})${via.length ? ` in ${via.sort().join(', ')}()` : ''}`);
            }
        }
        reached.set(file, fileReached);
    }
    return { findings, reached };
}

function chain() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    return [...html.matchAll(/<script[^>]*\ssrc="(js\/[^"?]+)/g)]
        .map(m => ({ file: m[1], src: fs.readFileSync(path.join(ROOT, m[1]), 'utf8') }));
}

test('no load-time statement reaches a top-level const/let/class declared below it in the same file', () => {
    const scripts = chain();
    assert.ok(scripts.length > 40, 'found the script chain');
    const { findings, reached } = analyze(scripts);
    // If the walk ever stops seeing Home's boot path, this test would pass on nothing.
    for (const fn of ['_loadFromHash', 'navigateTo', 'loadHome', '_syncHomeScoresLink', '_homeScoresSport']) {
        assert.ok(reached.get('js/app.js').has(fn), `boot walk no longer reaches ${fn}()`);
    }
    assert.deepEqual(findings, [], 'Boot-time TDZ: make the value a function (hoisted) or declare it above the '
        + 'load-time call, as the notes above loadHome()\'s helpers in js/app.js describe.\n' + findings.join('\n'));
});

const one = src => analyze([{ file: 'a.js', src }]).findings;

test('planted fault: a boot call reaching a later const is reported', () => {
    const src = 'boot();\nfunction boot() {\n    go();\n}\nfunction go() {\n    return `n=${LATE.length}`;\n}\nconst LATE = [1];\n';
    assert.equal(one(src).length, 1);
    assert.match(one(src)[0], /a\.js:1 runs at load and reaches `LATE` \(declared a\.js:8\) in go\(\)/);
});

test('planted fault: a later const reached through an IIFE and a forEach callback is reported', () => {
    const src = '(function () {\n    [1].forEach(x => use(x));\n})();\nfunction use(x) {\n    return LATE[x];\n}\nlet LATE = [];\n';
    assert.equal(one(src).length, 1);
});

test('planted fault: an async function before its first await is reported', () => {
    const src = 'start();\nasync function start() {\n    const a = LATE;\n    await a;\n}\nconst LATE = 1;\n';
    assert.equal(one(src).length, 1);
});

test('code that runs after load is not reported: listeners, timers, .then, after await', () => {
    const src = [
        'document.addEventListener("x", () => late());',
        'setTimeout(function () { late(); }, 0);',
        'Promise.resolve().then(() => late());',
        'boot();',
        'async function boot() {',
        '    await null;',
        '    late();',
        '}',
        'function late() {',
        '    return LATE;',
        '}',
        'const LATE = 1;',
    ].join('\n');
    assert.deepEqual(one(src), []);
});

test('a const declared above the load-time call is not reported', () => {
    assert.deepEqual(one('const EARLY = 1;\nboot();\nfunction boot() {\n    return EARLY;\n}\n'), []);
});
