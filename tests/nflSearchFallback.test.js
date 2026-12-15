// ============================================================
// NFL all-time search (⌘K) while ESPN blocks Cloudflare (D-176): /api/nflsearch
// answers {results:[], reason:'search failed'}, so _espnFetch searches ESPN from
// the browser and must return the proxy's exact shape.
// Run: node --test tests/nflSearchFallback.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const ORIGIN = 'https://sportstrata.test';
const ESPN = {
    results: [
        { type: 'team', contents: [{ uid: 's:20~l:28~t:8', displayName: 'Detroit Lions' }] },
        { type: 'player', contents: [
            { uid: 's:20~l:28~a:4421', displayName: 'Calvin Johnson', subtitle: 'Detroit Lions', image: { default: 'https://a.espncdn.com/x/4421.png' } },
            { uid: 's:40~l:46~a:9999', displayName: 'Calvin Johnson Jr.', subtitle: 'NBA' },
            { uid: 's:20~l:28~a:15', displayName: 'Johnson Bademosi', subtitle: '' },
        ] },
    ],
};

function load({ proxyBody }) {
    const noop = () => {};
    const calls = [];
    const ctx = {
        console, URL, URLSearchParams, Response, Headers, AbortController, setTimeout, clearTimeout, Promise,
        location: { origin: ORIGIN, href: ORIGIN + '/' },
        Logger: { warn: noop, info: noop, debug: noop, error: noop },
        document: { addEventListener: noop, querySelectorAll: () => [] }, navigator: {},
        localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
        sessionStorage: (() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })(),
        fetch: async u => {
            const url = String(u);
            calls.push(url);
            const body = url.startsWith(ORIGIN) ? proxyBody : ESPN;
            return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        },
    };
    ctx.window = ctx; ctx.globalThis = ctx;
    vm.createContext(ctx);
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'config.js'), 'utf8');
    vm.runInContext(`${src}\n;globalThis.__espnFetch = _espnFetch;`, ctx, { filename: 'config.js' });
    return { ctx, calls };
}

async function serverParse() {
    const mod = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'api', 'nflsearch.js')).href);
    const real = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify(ESPN), { status: 200 });
    try {
        const r = await mod.onRequest({ request: new Request(`${ORIGIN}/api/nflsearch?q=calvin%20johnson`) });
        return (await r.json()).results;
    } finally { globalThis.fetch = real; }
}

test('a failed search proxy falls back to ESPN direct with the proxy\'s exact results', async () => {
    const { ctx, calls } = load({ proxyBody: { results: [], reason: 'search failed' } });
    const r = await ctx.__espnFetch(`${ORIGIN}/api/nflsearch?q=calvin%20johnson`);
    const body = await r.json();
    assert.equal(calls.length, 2);
    assert.match(calls[1], /^https:\/\/site\.web\.api\.espn\.com\/apis\/search\/v2\?.*query=calvin%20johnson/);
    assert.deepEqual(body.results.map(p => p.id), ['4421', '15'], 'NFL players only');
    assert.deepEqual(JSON.parse(JSON.stringify(body.results)), await serverParse());
});

test('a healthy search proxy is used as is, even with zero results', async () => {
    const { ctx, calls } = load({ proxyBody: { results: [] } });
    const body = await (await ctx.__espnFetch(`${ORIGIN}/api/nflsearch?q=zzzz`)).json();
    assert.deepEqual(body, { results: [] });
    assert.equal(calls.length, 1);
});

test('⌘K asks for all-time players through _espnFetch, never a bare fetch', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'search.js'), 'utf8');
    assert.match(src, /_espnFetch\(`\/api\/nflsearch\?q=/);
    assert.doesNotMatch(src, /[^_a-zA-Z]fetch\(`\/api\/nflsearch/);
});
