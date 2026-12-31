// ============================================================
// Share cards (D-220): what a link preview shows for team and game pages.
// The 2026-11-30 audit found every team and game page sharing the static
// og-default.png, and a fail-safe game page titled with the site tagline.
// Run: node --test tests/shareCards.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function loadShell() {
    const src = fs.readFileSync(path.join(ROOT, 'functions', '_shell.js'), 'utf8').replace(/^export /gm, '');
    const ctx = { URL, URLSearchParams, Response };
    vm.createContext(ctx);
    vm.runInContext(`${src}\n;globalThis.__o = { ogCardUrl, setOgImage, failSafeHead, shell };`, ctx);
    return ctx.__o;
}
const S = loadShell();
const meta = (html, id) => (html.match(new RegExp(`<meta id="${id}"[^>]*content="([^"]*)"`)) || [])[1];

test('ogCardUrl builds an /api/og card, clips to the renderer caps, validates the accent', () => {
    const u = new URL(S.ogCardUrl({ eyebrow: 'SportStrata · NFL', title: 'x'.repeat(200), stat: 'Final 24–10', accent: '#E31837' }));
    assert.equal(u.origin + u.pathname, 'https://sportstrata.cc/api/og');
    assert.equal(u.searchParams.get('title').length, 80);
    assert.equal(u.searchParams.get('accent'), 'e31837');
    assert.equal(u.searchParams.get('stat'), 'Final 24–10');
    const bad = new URL(S.ogCardUrl({ title: 'A', accent: 'red;x' }));
    assert.equal(bad.searchParams.get('accent'), null);
    assert.equal(S.ogCardUrl({}), 'https://sportstrata.cc/assets/og-default.png');
});

test('setOgImage sets og:image, twitter:image and both alts, escaped', () => {
    const html = S.setOgImage(INDEX_HTML, 'https://sportstrata.cc/api/og?title=A&stat=B', 'Chiefs "on" SportStrata');
    assert.equal(meta(html, 'ogImage'), 'https://sportstrata.cc/api/og?title=A&amp;stat=B');
    assert.equal(meta(html, 'twImage'), 'https://sportstrata.cc/api/og?title=A&amp;stat=B');
    assert.equal(meta(html, 'ogImageAlt'), 'Chiefs &quot;on&quot; SportStrata');
    assert.equal(meta(html, 'twImageAlt'), 'Chiefs &quot;on&quot; SportStrata');
});

test('index.html carries the ids the edge templates rewrite', () => {
    for (const id of ['ogTitle', 'ogDescription', 'ogUrl', 'ogImage', 'ogImageAlt', 'twTitle', 'twDescription', 'twImage', 'twImageAlt']) {
        assert.ok(meta(INDEX_HTML, id) !== undefined, id);
    }
});

test('failSafeHead names the page kind for entity paths only', () => {
    assert.match(S.failSafeHead('/nfl/game/401873094').title, /^NFL Game Center — /);
    assert.match(S.failSafeHead('/nba/team/bos/boston-celtics').title, /^NBA Team — /);
    assert.match(S.failSafeHead('/ncaaf/player/123').title, /^College Football Player — /);
    for (const p of ['/', '/nfl', '/nfl/standings', '/stories', '/nfl/team']) assert.equal(S.failSafeHead(p), null, p);
});

test('a fail-safe game page previews as a game page, not the site tagline', async () => {
    const env = { ASSETS: { fetch: async () => new Response(INDEX_HTML) } };
    const html = await (await S.shell(env, 'https://sportstrata.cc/nfl/game/401873094')).text();
    assert.doesNotMatch(html, /<title>SportStrata — Serious Stats/);
    assert.match(meta(html, 'ogTitle'), /^NFL Game Center/);
    assert.match(meta(html, 'ogImage'), /\/api\/og\?/);
    assert.match(html, /window\.__SS_ROUTE="nfl-game-401873094"/);
    // A landing page keeps index.html's own head.
    const landing = await (await S.shell(env, 'https://sportstrata.cc/nfl')).text();
    assert.match(meta(landing, 'ogImage'), /og-default\.png$/);
});

test('every team and game template sets a per-page share card', () => {
    const files = [
        'functions/nfl/game/[id].js', 'functions/ncaaf/game/[id].js', 'functions/mlb/game/[pk].js', 'functions/_bballGame.js',
        'functions/nfl/team/[abbr]/[[slug]].js', 'functions/mlb/team/[abbr].js',
        'functions/nba/team/[abbr]/[[slug]].js', 'functions/ncaaf/team/[id]/[[slug]].js',
    ];
    for (const f of files) {
        const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
        assert.match(src, /html = setOgImage\(html, ogCardUrl\(/, f);
        assert.ok(src.indexOf('setOgImage(html') < src.lastIndexOf('return new Response(html'), f);
    }
});
