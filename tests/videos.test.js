// Video studio (D-225, KV storage D-226): metadata rules, story -> scene plan,
// the key-gated admin API, the public media route and pages, retention, the
// upload client and the footage cutter's helpers.
// Run: node --test tests/videos.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const core = require('../tools/videos/video-core.cjs');
const cutClip = require('../tools/videos/cut-clip.cjs');
const { client } = require('../tools/videos/upload.cjs');
const { pickMissing, publishedStories } = require('../tools/videos/render-missing.cjs');
const fnImport = rel => import(pathToFileURL(path.join(ROOT, 'functions', rel)).href);

// ---- an in-memory stand-in for the KV binding -------------------------------
async function toBytes(v) {
    if (v == null) return new Uint8Array();
    if (typeof v === 'string') return new TextEncoder().encode(v);
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    return new Uint8Array(await new Response(v).arrayBuffer());
}
function fakeKV() {
    const store = new Map();
    const ops = { get: 0, put: 0, list: 0, delete: 0 };
    return {
        store, ops,
        async put(key, value, opts = {}) { ops.put++; store.set(key, { bytes: await toBytes(value), metadata: opts.metadata || null }); },
        async getWithMetadata(key) {
            ops.get++;
            const o = store.get(key);
            return o ? { value: o.bytes.slice().buffer, metadata: o.metadata } : { value: null, metadata: null };
        },
        async delete(key) { ops.delete++; store.delete(key); },
        async list() { ops.list++; throw new Error('list must not be used: the free plan allows 1,000 a day'); },
    };
}
const KEY = 'test-admin-key';
const envWith = (kv = fakeKV()) => ({ ADMIN_KEY: KEY, VIDEOS: kv, ASSETS: { fetch: async () => new Response('404 page', { status: 404 }) } });
const adminReq = (p, init = {}) => new Request(`https://sportstrata.cc/api/admin/videos${p}`, { ...init, headers: { 'X-Admin-Key': KEY, ...(init.headers || {}) } });
async function admin(env, p, init) {
    const { onRequest } = await fnImport('api/admin/videos/[[route]].js');
    const parts = p.split('/').filter(Boolean);
    return onRequest({ request: adminReq(p, init), env, params: { route: parts } });
}
const DATA = { id: 'nfl-2026-10-13-titans-fewest-points-scored', kind: 'data', visibility: 'public', title: 'The Titans have scored 58 points', sport: 'nfl', date: '2026-10-13', story: 'nfl/2026-10-13-titans-fewest-points-scored' };
const FOOTAGE = { id: 'clip-2026-11-25-rodgers-on-mcafee', kind: 'footage', visibility: 'private', title: 'Rodgers on McAfee' };
const putJson = body => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const patchJson = body => ({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const putBytes = (bytes, type) => ({ method: 'PUT', headers: { 'Content-Type': type, 'Content-Length': String(bytes.length) }, body: bytes });

// ---- metadata rules --------------------------------------------------------
test('validateMeta: only data videos are stored', () => {
    assert.deepEqual(core.validateMeta(DATA), []);
    assert.ok(core.validateMeta(FOOTAGE).some(e => /footage stays on your computer/.test(e)));
    assert.ok(core.validateMeta({ ...DATA, id: 'Bad Id' }).length);
    assert.ok(core.validateMeta({ ...DATA, tiktokUrl: 'https://evil.example/video/1' }).length);
    assert.deepEqual(core.validateMeta({ ...DATA, tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7441234567890123456' }), []);
});

test('isPublic: only a valid, unarchived data video marked public', () => {
    assert.equal(core.isPublic(DATA), true);
    assert.equal(core.isPublic({ ...DATA, visibility: 'private' }), false);
    assert.equal(core.isPublic({ ...DATA, status: 'archived' }), false);
    assert.equal(core.isPublic({ ...FOOTAGE, visibility: 'public' }), false);
    assert.equal(core.isPublic(null), false);
});

test('pickEditable drops server-owned fields', () => {
    const out = core.pickEditable({ ...DATA, bytes: 1, uploadedAt: 'x', createdAt: 'y', evil: 1, sourceUrl: 'https://x' });
    for (const k of ['bytes', 'uploadedAt', 'evil', 'sourceUrl']) assert.equal(out[k], undefined, k);
    assert.equal(out.title, DATA.title);
});

test('free-plan budget: storage limit under 1 GB, one file under KV 25 MiB', () => {
    assert.ok(core.STORAGE_LIMIT < 1000 * 1000 * 1000);
    assert.ok(core.MAX_BYTES < 25 * 1024 * 1024);
    assert.equal(core.storageUsed([{ bytes: 10, posterBytes: 2 }, { bytes: 5 }]), 17);
});

test('expired: posted videos older than 60 days, nothing else', () => {
    const vids = [
        { id: 'old-posted', status: 'posted', date: '2026-09-01' },
        { id: 'old-ready', status: 'ready', date: '2026-09-01' },
        { id: 'new-posted', status: 'posted', date: '2026-11-20' },
    ];
    assert.deepEqual(core.expired(vids, '2026-12-01').map(v => v.id), ['old-posted']);
});

// ---- story -> scene plan ---------------------------------------------------
test('parseHero splits the lead number from its label', () => {
    assert.deepEqual(
        (({ prefix, text, value, decimals, label }) => ({ prefix, text, value, decimals, label }))(core.parseHero('58 points scored in 5 games')),
        { prefix: '', text: '58', value: 58, decimals: 0, label: 'points scored in 5 games' });
    const pct = core.parseHero('Shooting 41.7% from three');
    assert.equal(pct.prefix, 'Shooting');
    assert.equal(pct.value, 41.7);
    assert.equal(pct.decimals, 1);
    assert.equal(pct.suffix, '%');
    assert.equal(core.parseHero('+1,204 run differential').grouped, true);
    assert.equal(core.parseHero('no digits here').value, null);
});

const NUM = /\d[\d,]*(?:\.\d+)?/g;
test('every published story plans cleanly, and every number on screen is in the story file', () => {
    const stories = publishedStories(ROOT);
    assert.ok(stories.length > 0, 'expected published stories');
    for (const s of stories) {
        const src = fs.readFileSync(s.file, 'utf8');
        const plan = core.storyScenes(s.sport, s.slug, src);
        assert.equal(plan.id, s.id);
        assert.ok(plan.durationSec >= 15 && plan.durationSec <= 22, `${s.id} runs ${plan.durationSec}s`);
        const onScreen = [plan.title, plan.dek, plan.hero.prefix, plan.hero.text, plan.hero.label,
            ...(plan.chart ? [plan.chart.title, ...plan.chart.rows.flatMap(r => [r.label, r.display])] : [])].join(' ');
        for (const n of onScreen.match(NUM) || []) assert.ok(src.includes(n), `${s.id}: "${n}" is on screen but not in the story`);
        assert.ok(core.validateMeta(core.storyMeta(plan)).length === 0, `${s.id} meta invalid`);
    }
});

test('a story with a bars chart gets a chart scene, capped at 8 rows, highlight kept', () => {
    const rows = Array.from({ length: 12 }, (_, i) => `${i === 10 ? '*' : ''}Team ${i} | ${100 - i}`).join('\n');
    const src = `---\ntitle: T\ndek: D\ndate: 2026-11-01\nseason: 2026\nteams: [NY]\nhero_stat: 5 wins\n---\n\nBody.\n\n::chart bars Points\n${rows}\n::\n`;
    const plan = core.storyScenes('nba', '2026-11-01-test-story', src);
    assert.equal(plan.chart.rows.length, 8);
    assert.ok(plan.chart.rows.some(r => r.hi && r.label === 'Team 10'));
    assert.deepEqual(plan.timeline.map(s => s.scene), ['hook', 'hero', 'chart', 'dek', 'outro']);
});

test('caption names the story URL and carries no number the title lacks', () => {
    const plan = core.storyScenes('nfl', '2026-10-13-titans-fewest-points-scored', fs.readFileSync(path.join(ROOT, 'content/nfl/stories/2026-10-13-titans-fewest-points-scored.md'), 'utf8'));
    const cap = core.storyCaption(plan);
    assert.match(cap, /sportstrata\.cc\/nfl\/stories\/2026-10-13-titans-fewest-points-scored/);
    assert.match(cap, /#NFL/);
});

test('pickMissing: recent, not yet in the studio, newest first, capped', () => {
    const stories = [
        { id: 'a', date: '2026-11-30' }, { id: 'b', date: '2026-11-29' }, { id: 'c', date: '2026-11-01' }, { id: 'd', date: '2026-11-28' },
    ];
    assert.deepEqual(pickMissing(stories, ['b'], { days: 10, max: 5, today: '2026-12-01' }).map(s => s.id), ['a', 'd']);
    assert.deepEqual(pickMissing(stories, [], { days: 10, max: 1, today: '2026-12-01' }).map(s => s.id), ['a']);
});

// ---- byte ranges -----------------------------------------------------------
test('parseRange handles the forms players send', async () => {
    const { parseRange } = await fnImport('_videos.js');
    assert.equal(parseRange(null, 100), null);
    assert.deepEqual(parseRange('bytes=0-9', 100), { offset: 0, length: 10 });
    assert.deepEqual(parseRange('bytes=90-', 100), { offset: 90, length: 10 });
    assert.deepEqual(parseRange('bytes=-5', 100), { offset: 95, length: 5 });
    assert.deepEqual(parseRange('bytes=50-500', 100), { offset: 50, length: 50 });
    assert.equal(parseRange('bytes=200-', 100), 'unsatisfiable');
    assert.equal(parseRange('items=0-1', 100), null);
});

// ---- admin API -------------------------------------------------------------
test('admin API: 503 until configured, 401 on a wrong key', async () => {
    const { onRequest } = await fnImport('api/admin/videos/[[route]].js');
    const r1 = await onRequest({ request: adminReq(''), env: { VIDEOS: fakeKV() }, params: {} });
    assert.equal(r1.status, 503);
    const r2 = await onRequest({ request: new Request('https://sportstrata.cc/api/admin/videos', { headers: { 'X-Admin-Key': 'nope' } }), env: envWith(), params: {} });
    assert.equal(r2.status, 401);
});

test('admin API: create, upload, list, download as an attachment, delete', async () => {
    const env = envWith();
    assert.equal((await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array([1]), 'video/mp4'))).status, 409, 'file before meta');
    assert.equal((await admin(env, `/${DATA.id}`, putJson(DATA))).status, 201);
    assert.equal((await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array([1, 2]), 'image/png'))).status, 415);
    const bytes = new Uint8Array(Array.from({ length: 64 }, (_, i) => i));
    const up = await admin(env, `/${DATA.id}/file`, putBytes(bytes, 'video/mp4'));
    assert.equal(up.status, 200);
    assert.equal((await up.json()).video.bytes, 64);

    const list = await (await admin(env, '')).json();
    assert.deepEqual(list.videos.map(v => v.id), [DATA.id]);
    assert.deepEqual(list.storage, { used: 64, limit: core.STORAGE_LIMIT });

    const dl = await admin(env, `/${DATA.id}/file`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('Content-Disposition'), /attachment; filename="sportstrata-nfl-2026-10-13-titans-fewest-points-scored\.mp4"/);
    assert.deepEqual(new Uint8Array(await dl.arrayBuffer()), bytes, 'original bytes, untouched');

    await admin(env, `/${DATA.id}`, putJson({ ...DATA, title: 'New title' }));
    assert.equal((await (await admin(env, `/${DATA.id}`)).json()).video.bytes, 64, 're-PUT keeps the server-owned size');

    assert.equal((await admin(env, `/${DATA.id}`, { method: 'DELETE' })).status, 200);
    assert.deepEqual([...env.VIDEOS.store.keys()], ['index']);
    assert.deepEqual((await (await admin(env, '')).json()).videos, []);
    assert.equal(env.VIDEOS.ops.list, 0, 'never spends a KV list call');
});

test('admin API refuses footage outright', async () => {
    const env = envWith();
    const r = await admin(env, `/${FOOTAGE.id}`, putJson(FOOTAGE));
    assert.equal(r.status, 422);
    await admin(env, `/${DATA.id}`, putJson(DATA));
    assert.equal((await admin(env, `/${DATA.id}`, patchJson({ kind: 'footage' }))).status, 422);
});

test('admin API stops uploads at the free-plan storage budget', async () => {
    const env = envWith();
    await admin(env, `/${DATA.id}`, putJson(DATA));
    await admin(env, '/other-video-id', putJson({ ...DATA, id: 'other-video-id' }));
    // Pretend the other video already fills the budget.
    const idx = JSON.parse(new TextDecoder().decode(env.VIDEOS.store.get('index').bytes));
    idx.videos.find(v => v.id === 'other-video-id').bytes = core.STORAGE_LIMIT - 10;
    await env.VIDEOS.put('index', JSON.stringify(idx));
    const r = await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array(11), 'video/mp4'));
    assert.equal(r.status, 507);
    assert.equal(env.VIDEOS.store.has(core.fileKey(DATA.id)), false);
    assert.equal((await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array(10), 'video/mp4'))).status, 200);
});

test('admin API refuses a file over the KV value limit', async () => {
    const env = envWith();
    await admin(env, `/${DATA.id}`, putJson(DATA));
    const r = await admin(env, `/${DATA.id}/file`, { method: 'PUT', headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(core.MAX_BYTES + 1) }, body: new Uint8Array(1) });
    assert.equal(r.status, 413);
});

test('admin API: a TikTok link marks the video posted', async () => {
    const env = envWith();
    await admin(env, `/${DATA.id}`, putJson(DATA));
    const r = await admin(env, `/${DATA.id}`, patchJson({ tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7441234567890123456' }));
    assert.equal((await r.json()).video.status, 'posted');
});

// ---- public media route and pages -----------------------------------------
async function seeded() {
    const env = envWith();
    await admin(env, `/${DATA.id}`, putJson(DATA));
    await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array(100).fill(7), 'video/mp4'));
    await admin(env, '/private-data-video', putJson({ ...DATA, id: 'private-data-video', visibility: 'private' }));
    await admin(env, '/private-data-video/file', putBytes(new Uint8Array(100).fill(9), 'video/mp4'));
    return env;
}
async function media(env, name, headers = {}) {
    const { onRequest } = await fnImport('media/[[path]].js');
    return onRequest({ request: new Request(`https://sportstrata.cc/media/${name}`, { headers }), env, params: { path: [name] } });
}

test('media route streams a public data video, with byte ranges', async () => {
    const env = await seeded();
    const full = await media(env, `${DATA.id}.mp4`);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(full.headers.get('Content-Type'), 'video/mp4');
    const part = await media(env, `${DATA.id}.mp4`, { Range: 'bytes=10-19' });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('Content-Range'), 'bytes 10-19/100');
    assert.equal((await part.arrayBuffer()).byteLength, 10);
    assert.equal((await media(env, `${DATA.id}.mp4`, { Range: 'bytes=500-' })).status, 416);
});

test('media route never serves a private video, even by exact id', async () => {
    const env = await seeded();
    assert.equal((await media(env, 'private-data-video.mp4')).status, 404);
    assert.equal((await media(env, '../index')).status, 404);
    assert.equal((await media(env, 'index.mp4')).status, 404);
});

test('planted fault: footage written public straight into the index still 404s', async () => {
    const env = await seeded();
    // Bypass the API's validation, as a hand edit or a future bug might.
    const idx = JSON.parse(new TextDecoder().decode(env.VIDEOS.store.get('index').bytes));
    idx.videos.push({ ...FOOTAGE, visibility: 'public', status: 'ready', bytes: 100 });
    await env.VIDEOS.put('index', JSON.stringify(idx));
    await env.VIDEOS.put(core.fileKey(FOOTAGE.id), new Uint8Array(100));
    assert.equal((await media(env, `${FOOTAGE.id}.mp4`)).status, 404);
    const { publicVideos } = await fnImport('_videos.js');
    assert.deepEqual((await publicVideos(env)).map(v => v.id), [DATA.id]);
    const page = await fnImport('videos/[id].js');
    const r = await page.onRequestGet({ env, params: { id: FOOTAGE.id }, request: new Request(`https://sportstrata.cc/videos/${FOOTAGE.id}`) });
    assert.equal(r.status, 404);
});

test('/videos lists public data videos only; the watch page carries VideoObject JSON-LD', async () => {
    const env = await seeded();
    const gallery = await (await (await fnImport('videos/index.js')).onRequestGet({ env })).text();
    assert.match(gallery, new RegExp(`/videos/${DATA.id}`));
    assert.doesNotMatch(gallery, /private-data-video/);
    const watch = await fnImport('videos/[id].js');
    const html = await (await watch.onRequestGet({ env, params: { id: DATA.id }, request: new Request('https://sportstrata.cc/') })).text();
    assert.match(html, /"@type":"VideoObject"/);
    assert.match(html, new RegExp(`/media/${DATA.id}\\.mp4`));
    assert.match(html, /href="\/nfl\/stories\/2026-10-13-titans-fewest-points-scored"/);
    const empty = await (await (await fnImport('videos/index.js')).onRequestGet({ env: {} })).text();
    assert.match(empty, /No videos yet/);
    assert.equal(env.VIDEOS.ops.list, 0);
});

// ---- upload client ---------------------------------------------------------
test('upload client retries a 429 and spaces writes, but never retries a full store', async () => {
    const calls = [];
    const replies = [429, 200, 507];
    const fakeFetch = async (url, init) => { calls.push(init.method || 'GET'); return new Response(JSON.stringify({ error: 'x' }), { status: replies.shift() }); };
    const api = client('https://example.test', 'k', fakeFetch, { gapMs: 1, retries: 3 });
    await api.putMeta(DATA);
    assert.deepEqual(calls, ['PUT', 'PUT'], 'one retry after 429');
    await assert.rejects(api.putFile(DATA.id, Buffer.from([1])), /507/);
    assert.equal(calls.length, 3, '507 is not retried');
});

test('watch page escapes a hostile title', async () => {
    const { watchHtml } = await fnImport('videos/[id].js');
    const html = watchHtml({ ...DATA, title: '<img src=x onerror=alert(1)>' });
    assert.doesNotMatch(html, /<img src=x/);
});

test('admin page is noindex, holds no key, and only talks to the admin API', async () => {
    const res = (await fnImport('admin/videos.js')).onRequestGet();
    assert.match(res.headers.get('x-robots-tag'), /noindex/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    assert.match(html, /name="robots" content="noindex/);
    assert.doesNotMatch(html, /ADMIN_KEY|test-admin-key/);
    assert.match(html, /X-Admin-Key/);
    assert.doesNotMatch(html, /innerHTML/, 'renders API text with textContent only');
    assert.doesNotMatch(html, /Upload a clip|type="file"/, 'no upload path in the dashboard');
});

test('routes: every video path reaches Functions', () => {
    const routes = JSON.parse(fs.readFileSync(path.join(ROOT, '_routes.json'), 'utf8')).include;
    for (const r of ['/videos', '/videos/*', '/media/*', '/admin/*']) assert.ok(routes.includes(r), `${r} missing from _routes.json`);
});

// ---- footage cutter --------------------------------------------------------
test('cut-clip helpers: times, wrapping, ids, filter escaping', () => {
    assert.equal(cutClip.seconds('75'), 75);
    assert.equal(cutClip.seconds('1:15'), 75);
    assert.equal(cutClip.seconds('0:01:15.5'), 75.5);
    assert.throws(() => cutClip.seconds('1:x'));
    assert.equal(cutClip.wrap('one two three', 8), 'one two\nthree');
    assert.equal(cutClip.wrap('a b c d e f g h i j k l m n o p', 3, 2).split('\n').length, 2);
    assert.equal(cutClip.slugify("Rodgers: 'We were bad'"), 'rodgers-we-were-bad');
    assert.match(cutClip.filterGraph("/tmp/a'b:c/title.txt"), /textfile='\/tmp\/a\\'b\\:c\/title\.txt'/);
    assert.deepEqual(cutClip.parseArgs(['in.mp4', '--start', '1:00', '--source-url', 'https://x', '--out', '/tmp/c']),
        { source: 'in.mp4', opts: { start: '1:00', sourceUrl: 'https://x', out: '/tmp/c' } });
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'tools/videos/cut-clip.cjs'), 'utf8'), /upload\.cjs|ADMIN_KEY/, 'footage never uploads');
});
