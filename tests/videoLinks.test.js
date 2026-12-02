// ============================================================
// Video short links (D-233): sportstrata.cc/v/<code> on every video's end
// card and caption, and behind the /follow cards. functions/v/[code].js logs
// one tap and forwards to the story tagged as a TikTok visit.
// Run: node --test tests/videoLinks.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const core = require('../tools/videos/video-core.cjs');
const { publishedStories } = require('../tools/videos/render-missing.cjs');

const ROOT = path.join(__dirname, '..');
const route = () => import(pathToFileURL(path.join(ROOT, 'functions', 'v', '[code].js')).href);

const V = { id: 'nba-2026-12-02-bucks-132-most-spurs-allowed', kind: 'data', visibility: 'public', status: 'ready', title: 'T', sport: 'nba', date: '2026-12-02', story: 'nba/2026-12-02-bucks-132-most-spurs-allowed' };

function env({ videos = [V], ua } = {}) {
    const rows = [];
    const bytes = new TextEncoder().encode(JSON.stringify({ videos }));
    return {
        rows,
        env: {
            VIDEOS: { getWithMetadata: async () => ({ value: bytes.buffer, metadata: { type: 'application/json' } }) },
            USER_DB: { prepare: sql => ({ bind: (...args) => ({ run: async () => { rows.push({ sql, args }); } }) }) },
        },
        ua,
    };
}

async function get(code, { query = '', ua = 'Mozilla/5.0 (iPhone) TikTok', videos } = {}) {
    const { onRequestGet } = await route();
    const e = env({ videos });
    const waits = [];
    const res = await onRequestGet({
        request: new Request(`https://sportstrata.cc/v/${code}${query}`, { headers: { 'User-Agent': ua } }),
        env: e.env, params: { code }, waitUntil: p => waits.push(p),
    });
    await Promise.all(waits);
    return { res, rows: e.rows };
}

test('a link code is 6 lowercase base-36 characters, the same every time', () => {
    const c = core.linkCode(V.id);
    assert.match(c, core.LINK_CODE_RE);
    assert.equal(core.linkCode(V.id), c);
    assert.notEqual(core.linkCode(`${V.id}x`), c);
    assert.equal(core.linkUrl(V.id), `sportstrata.cc/v/${c}`);
});

test('no two published stories share a link code', () => {
    const ids = publishedStories(ROOT).map(s => s.id);
    assert.ok(ids.length > 20);
    const seen = new Map();
    for (const id of ids) {
        const c = core.linkCode(id);
        assert.ok(!seen.has(c), `${id} and ${seen.get(c)} share ${c}`);
        seen.set(c, id);
    }
});

test('a new render puts the short link on the end card and in the caption', () => {
    const plan = require('../tools/videos/video-plan.cjs');
    const s = publishedStories(ROOT)[0];
    const p = plan.planForStory(s.sport, s.slug, ROOT);
    assert.equal(p.url, core.linkUrl(p.id));
    assert.ok(plan.planMeta(p).caption.includes(core.linkUrl(p.id)));
    assert.match(fs.readFileSync(path.join(ROOT, 'tools', 'videos', 'template.html'), 'utf8'), /mk\('div', 'u', P\.url\)/);
});

test('a tap is logged once, then forwards to the story tagged as a TikTok visit', async () => {
    const code = core.linkCode(V.id);
    const { res, rows } = await get(code);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), `/nba/stories/2026-12-02-bucks-132-most-spurs-allowed?utm_source=tiktok&utm_medium=video&utm_content=${code}`);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(rows.length, 1);
    assert.match(rows[0].sql, /^INSERT INTO page_views \(sport, view, created_at\)/);
    assert.deepEqual(rows[0].args.slice(0, 2), ['nba', `vlink:${code}`]);
});

test('a tap from the /follow page is told apart from a typed link', async () => {
    const code = core.linkCode(V.id);
    const { res, rows } = await get(code, { query: '?from=bio' });
    assert.match(res.headers.get('Location'), /utm_medium=bio&utm_content=/);
    assert.equal(rows[0].args[1], `vlink:${code}:bio`);
});

test('a hidden video still forwards to its public story', async () => {
    const hidden = { ...V, visibility: 'private' };
    const { res } = await get(core.linkCode(V.id), { videos: [hidden] });
    assert.match(res.headers.get('Location'), /^\/nba\/stories\//);
});

test('planted fault: an unknown or malformed code goes to /videos and logs nothing', async () => {
    for (const code of ['zzzzzz', 'ABC123', '../etc', 'a'.repeat(7)]) {
        const { res, rows } = await get(code);
        assert.equal(res.headers.get('Location'), '/videos', code);
        assert.equal(rows.length, 0, code);
    }
});

test('planted fault: a bot or link preview is forwarded but never counted', async () => {
    for (const ua of ['Googlebot/2.1', 'facebookexternalhit/1.1', 'curl/8.0', '']) {
        const { res, rows } = await get(core.linkCode(V.id), { ua });
        if (ua) assert.equal(rows.length, 0, ua);
        assert.equal(res.status, 302);
    }
});

test('/v/* is routed to Functions and kept out of search', () => {
    assert.ok(JSON.parse(fs.readFileSync(path.join(ROOT, '_routes.json'), 'utf8')).include.includes('/v/*'));
    assert.match(fs.readFileSync(path.join(ROOT, 'robots.txt'), 'utf8'), /^Disallow: \/v\/$/m);
});
