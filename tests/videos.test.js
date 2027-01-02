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
const { pickMissing, publishedStories, pickStale, keepOwnerFields } = require('../tools/videos/render-missing.cjs');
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
    assert.equal(core.validateMeta({ ...DATA, tiktokUrl: 'https://www.tiktok.com/@checkthetape_/video/7441234567890123456' }).length, 1, 'only SportStrata\'s own account');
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

test('expired: data videos by status from their date: ready 14 days, archived 7, posted 14', () => {
    const d = (id, status, date, x) => ({ id, kind: 'data', status, date, ...x });
    const vids = [
        d('ready-15', 'ready', '2026-11-16'),
        d('ready-14', 'ready', '2026-11-17'),
        d('archived-8', 'archived', '2026-11-23'),
        d('archived-7', 'archived', '2026-11-24'),
        d('posted-15', 'posted', '2026-11-16'),
        d('posted-10', 'posted', '2026-11-21'),
        d('no-status-old', undefined, '2026-11-01'),
        d('already-expired', 'ready', '2026-09-01', { expiredAt: '2026-10-01T00:00:00Z' }),
        d('no-date', 'ready', undefined),
        d('no-date-old-created', 'ready', undefined, { createdAt: '2026-10-01T00:00:00Z' }),
    ];
    assert.deepEqual(core.expired(vids, '2026-12-01').map(v => v.id), ['ready-15', 'archived-8', 'posted-15', 'no-status-old', 'no-date-old-created']);
});

test('expired: an unposted or archived clip goes 14 days after upload, never by its packet date', () => {
    const c = (id, status, x) => ({ id, kind: 'clip', status, date: '2026-09-01', ...x });
    const vids = [
        c('clip-2026-09-01-up-15', 'ready', { uploadedAt: '2026-11-16T12:00:00Z' }),
        c('clip-2026-09-01-up-14', 'ready', { uploadedAt: '2026-11-17T12:00:00Z' }),
        c('clip-2026-09-01-archived', 'archived', { uploadedAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z' }),
        c('clip-2026-09-01-created-only', 'ready', { createdAt: '2026-11-01T00:00:00Z' }),
        c('clip-2026-09-01-no-time', 'ready', {}),
    ];
    assert.deepEqual(core.expired(vids, '2026-12-01').map(v => v.id), ['clip-2026-09-01-up-15', 'clip-2026-09-01-archived', 'clip-2026-09-01-created-only']);
});

test('isPublic: an expired video (a tombstone) is never public', () => {
    assert.equal(core.isPublic({ ...DATA, expiredAt: '2026-12-01T00:00:00Z' }), false);
});

test('storageBreakdown: bytes by kind, status and age; tombstones count with no bytes', () => {
    const rows = core.storageBreakdown([
        { id: 'a', kind: 'data', status: 'ready', date: '2026-11-28', bytes: 5, posterBytes: 1 },
        { id: 'b', kind: 'data', status: 'ready', date: '2026-11-27', bytes: 4 },
        { id: 'c', kind: 'data', status: 'ready', date: '2026-10-01', bytes: 7 },
        { id: 'd', kind: 'data', status: 'posted', date: '2026-10-01', expiredAt: 'x' },
        { id: 'clip-2026-11-30-e', kind: 'clip', status: 'ready', date: '2026-11-30', uploadedAt: '2026-11-30T00:00:00Z', bytes: 9 },
    ], '2026-12-01');
    assert.deepEqual(rows.map(r => [r.kind, r.status, r.age, r.count, r.bytes]), [
        ['clip', 'ready', '0-7 days', 1, 9],
        ['data', 'expired', '-', 1, 0],
        ['data', 'ready', '0-7 days', 2, 10],
        ['data', 'ready', 'over 60 days', 1, 7],
    ]);
});

test('expired: a clip goes 14 days after it was posted, never by its packet date (D-272)', () => {
    const clip = (id, x) => ({ id, kind: 'clip', status: 'posted', date: '2026-10-01', ...x });
    const vids = [
        clip('posted-15-days-ago', { postedAt: '2026-11-16T12:00:00Z' }),
        clip('posted-14-days-ago', { postedAt: '2026-11-17T12:00:00Z' }),
        clip('old-packet-posted-today', { postedAt: '2026-12-01T01:00:00Z', updatedAt: '2026-12-01T01:00:00Z' }),
        clip('before-postedAt-existed', { updatedAt: '2026-11-01T00:00:00Z' }),
        clip('no-time-at-all', {}),
        clip('never-posted', { status: 'ready', updatedAt: '2026-10-01T00:00:00Z', uploadedAt: '2026-11-25T00:00:00Z' }),
        { id: 'data-10-days', kind: 'data', status: 'posted', date: '2026-11-21', updatedAt: '2026-11-21T00:00:00Z' },
    ];
    assert.deepEqual(core.expired(vids, '2026-12-01').map(v => v.id), ['posted-15-days-ago', 'before-postedAt-existed']);
});

// ---- story -> video plan ---------------------------------------------------
const videoPlan = require('../tools/videos/video-plan.cjs');
const { checkFile, allScripts } = require('../tools/videos/check-scripts.cjs');
const TITANS = ['nfl', '2026-10-13-titans-fewest-points-scored'];

test('heroBeat keeps records and scores whole (the 7-1 split bug)', () => {
    const rec = videoPlan.heroBeat('No unbeaten team remains; best records are 7-1');
    assert.equal(rec.value, '7-1');
    assert.equal(rec.kicker, 'No unbeaten team remains; best records are');
    assert.equal(videoPlan.heroBeat('Won 26-13 at home').value, '26-13');
    const n = videoPlan.heroBeat('58 points scored in 5 games', 'Titans');
    assert.deepEqual([n.value, n.label, n.kicker], ['58', 'points scored in 5 games', 'Titans']);
    assert.equal(videoPlan.heroBeat("184 rushing yards, Corum's season high by 84; Rams' 241 rushing yards").label, "rushing yards, Corum's season high by 84");
    assert.equal(videoPlan.heroBeat('no digits').type, 'text');
});

test('displayValue counts numbers up and shows records as one unit', () => {
    assert.equal(videoPlan.displayValue('58').count, 58);
    assert.equal(videoPlan.displayValue('41.7%').decimals, 1);
    assert.equal(videoPlan.displayValue('+1,204').grouped, true);
    assert.equal(videoPlan.displayValue('7-1').count, null);
    assert.equal(videoPlan.displayValue('135-134').count, null);
});

test('team colors come from the site tables and always read on the dark background', () => {
    for (const sport of ['nfl', 'nba', 'mlb']) {
        const table = videoPlan.teamColors(sport);
        assert.ok(Object.keys(table).length >= 30, `${sport} table read`);
        for (const [abbr, c] of Object.entries(table)) {
            const a = videoPlan.readableAccent(c.primary, c.secondary);
            assert.ok(videoPlan.contrast(a, '#070b16') >= 4, `${sport} ${abbr} accent ${a}`);
        }
    }
    assert.equal(videoPlan.teamColors('nba').PHI.name, 'Philadelphia 76ers');
    assert.match(videoPlan.readableAccent('#006BB6', '#ED174C'), /^#1a7abd$/i, '76ers stay blue, not red');
});

test('every published story plans cleanly; unscripted plans put no number on screen the story lacks', () => {
    const NUM = /\d[\d,]*(?:\.\d+)?/g;
    for (const s of publishedStories(ROOT)) {
        const plan = videoPlan.planForStory(s.sport, s.slug, ROOT);
        assert.equal(plan.id, s.id);
        assert.ok(plan.durationSec >= 8 && plan.durationSec <= videoPlan.LIMITS.maxSeconds, `${s.id} runs ${plan.durationSec}s`);
        assert.equal(plan.beats[plan.beats.length - 1].type, 'outro');
        assert.equal(core.validateMeta(videoPlan.planMeta(plan)).length, 0, `${s.id} meta`);
        if (plan.scripted) continue;
        const src = fs.readFileSync(s.file, 'utf8');
        const text = plan.beats.map(b => [b.text, b.value, b.label, b.kicker, b.title, ...(b.rows || []).flatMap(r => [r.label, r.display])].join(' ')).join(' ');
        for (const n of text.match(NUM) || []) assert.ok(src.includes(n), `${s.id}: "${n}" on screen but not in the story`);
    }
});

test('every committed video script passes the number check', () => {
    const files = allScripts(ROOT);
    assert.ok(files.length >= 4);
    for (const f of files) {
        const r = checkFile(f, ROOT);
        assert.notEqual(r.status, 'bad', `${path.relative(ROOT, f)}: ${r.problems.join('; ')}`);
    }
});

test('planted fault: a script number missing from the facts file is refused', () => {
    const f = videoPlan.storyFiles(...TITANS, ROOT);
    const bad = JSON.parse(JSON.stringify(f.script));
    bad.beats[0].text = 'Every one of *31* other NFL teams has scored more.';
    const problems = videoPlan.checkScript(bad, f.storyText, f.factsDoc, 'nfl');
    assert.ok(problems.some(p => /^31:/.test(p)), problems.join('; '));
    assert.throws(() => videoPlan.buildPlan({ sport: 'nfl', slug: TITANS[1], storyText: f.storyText, factsDoc: f.factsDoc, script: bad }), /31/);
    const bars = JSON.parse(JSON.stringify(f.script));
    bars.beats[2].rows[0].value = 24.1;
    assert.ok(videoPlan.checkScript(bars, f.storyText, f.factsDoc, 'nfl').some(p => /24\.1/.test(p)), 'chart values are checked too');
    const rank = JSON.parse(JSON.stringify(f.script));
    rank.beats[4].rank = 9;
    assert.ok(videoPlan.checkScript(rank, f.storyText, f.factsDoc, 'nfl').some(p => /^9:/.test(p)), 'ranks are checked too');
});

test('script shape rules', () => {
    const p = videoPlan.scriptShapeProblems;
    assert.ok(p({ beats: [{ type: 'text', text: 'x' }] }).some(e => /first beat must be a hook/.test(e)));
    assert.ok(p({ beats: [{ type: 'hook', text: Array(20).fill('word').join(' ') }] }).some(e => /14 words/.test(e)));
    assert.ok(p({ beats: [{ type: 'hook', text: 'a' }, { type: 'video', src: 'x' }] }).some(e => /type must be/.test(e)));
    assert.ok(p({ beats: [{ type: 'hook', text: 'a' }, { type: 'rank', rank: 40, of: 32, label: 'x' }] }).some(e => /rank must be/.test(e)));
    assert.deepEqual(p({ beats: [{ type: 'hook', text: 'Hi *there*' }] }), []);
});

test('a scripted plan uses the script, its team color and a source line', () => {
    const plan = videoPlan.planForStory(...TITANS, ROOT);
    assert.equal(plan.scripted, true);
    assert.deepEqual(plan.beats.map(b => b.type), ['hook', 'stat', 'bars', 'text', 'rank', 'outro']);
    assert.equal(plan.accent, '#4B92DB');
    assert.match(plan.source, /^Data: ESPN/);
    assert.equal(videoPlan.planMeta(plan).caption, "The Tennessee Titans have scored 58 points through Week 5, the fewest in the NFL. Their defense? Top 10.\nSave this stat for the next argument.\nvia ESPN\n#NFL #TennesseeTitans #NFLStats");
    assert.doesNotMatch(videoPlan.planMeta(plan).caption, /sportstrata\.cc|https?:/, 'no link in a TikTok caption (D-233)');
    for (let i = 1; i < plan.beats.length; i++) assert.equal(plan.beats[i].start, plan.beats[i - 1].end, 'beats are back to back');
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

test('admin API: postedAt is stamped once, survives later edits and clears when unposted (D-272)', async () => {
    const env = envWith();
    const get = async () => (await (await admin(env, `/${DATA.id}`)).json()).video;
    await admin(env, `/${DATA.id}`, putJson({ ...DATA, postedAt: '2020-01-01T00:00:00Z' }));
    assert.equal((await get()).postedAt, undefined, 'a client cannot set it');
    await admin(env, `/${DATA.id}`, patchJson({ status: 'posted' }));
    const at = (await get()).postedAt;
    assert.match(at, /^20\d\d-/);
    await new Promise(r => setTimeout(r, 5));
    await admin(env, `/${DATA.id}`, patchJson({ tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7441234567890123456' }));
    assert.equal((await get()).postedAt, at, 'adding the link later keeps the day it was posted');
    await admin(env, `/${DATA.id}`, patchJson({ status: 'ready' }));
    assert.equal((await get()).postedAt, undefined);
});

test('admin API: expire deletes the file and poster and keeps the meta as a tombstone', async () => {
    const env = envWith();
    const post = body => admin(env, '', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await admin(env, `/${DATA.id}`, putJson(DATA));
    await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array(40), 'video/mp4'));
    await admin(env, `/${DATA.id}/poster`, putBytes(new Uint8Array(5), 'image/jpeg'));
    assert.equal((await post({ expire: [] })).status, 400);
    assert.equal((await post({ expire: Array.from({ length: core.EXPIRE_BATCH + 1 }, (_, i) => `id-${i}x`) })).status, 400, 'one batch at most');
    const writes = env.VIDEOS.ops.put;
    const res = await (await post({ expire: [DATA.id, 'not-in-the-studio'] })).json();
    assert.deepEqual([res.expired, res.skipped, res.freed], [[DATA.id], ['not-in-the-studio'], 45]);
    assert.equal(env.VIDEOS.ops.put - writes, 1, 'one index write for the batch');
    assert.deepEqual([...env.VIDEOS.store.keys()], ['index'], 'file and poster gone');
    const get = async () => (await (await admin(env, `/${DATA.id}`)).json()).video;
    const t = await get();
    assert.match(t.expiredAt, /^20\d\d-/);
    assert.equal(t.bytes, undefined);
    assert.equal(t.title, DATA.title, 'meta kept');
    assert.equal((await (await admin(env, '')).json()).storage.used, 0);
    assert.deepEqual((await (await post({ expire: [DATA.id] })).json()).expired, [], 'expiring twice is a no-op');

    await admin(env, `/${DATA.id}`, patchJson({ status: 'archived', expiredAt: null }));
    assert.equal((await get()).expiredAt, t.expiredAt, 'an edit keeps the tombstone; a client cannot clear it');
    const { publicVideos } = await fnImport('_videos.js');
    await admin(env, `/${DATA.id}`, patchJson({ status: 'ready' }));
    assert.deepEqual(await publicVideos(env), [], 'a tombstone is off every public surface');
    await admin(env, `/${DATA.id}/file`, putBytes(new Uint8Array(8), 'video/mp4'));
    assert.equal((await get()).expiredAt, undefined, 'a new upload brings it back');
});

test('render job: expireDue expires in batches, reports the MB freed, and a dry run changes nothing', async () => {
    const rm = require('../tools/videos/render-missing.cjs');
    const mk = (i, x) => ({ id: `nfl-2026-10-${String(i).padStart(2, '0')}-v`, kind: 'data', status: 'ready', date: '2026-10-01', bytes: 1048576, ...x });
    const all = [...Array.from({ length: 12 }, (_, i) => mk(i + 1)), mk(20, { date: '2026-11-30' }), mk(21, { kind: 'clip', id: 'clip-2026-09-01-keep', uploadedAt: '2026-11-28T00:00:00Z' })];
    const calls = [];
    const api = { expire: async ids => { calls.push(ids); return { expired: ids, freed: ids.length * 1048576 }; } };
    const lines = [];
    const dry = await rm.expireDue(api, all, '2026-12-01', { dry: true, log: l => lines.push(l) });
    assert.equal(calls.length, 0, 'dry run calls nothing');
    assert.equal(dry.filter(core.isExpired).length, 12);
    assert.ok(lines.some(l => /would expire 12 videos, freeing 12\.0 MB/.test(l)), lines.join('\n'));
    assert.ok(lines.some(l => /^Studio storage by kind, status and age/.test(l)));
    const out = await rm.expireDue(api, all, '2026-12-01', { log: l => lines.push(l) });
    assert.deepEqual(calls.map(c => c.length), [10, 2]);
    assert.equal(core.storageUsed(out), 2 * 1048576);
    assert.ok(lines.some(l => /^expired 12 videos, freed 12\.0 MB/.test(l)));
    assert.deepEqual(rm.pickMissing([{ id: all[0].id, date: '2026-12-01' }], out.map(v => v.id), { days: 10, max: 6, today: '2026-12-01' }), [], 'a tombstone is never rendered again');
});

test('planted fault: an unreadable index is a 503, never an empty list written back (D-272)', async () => {
    const env = envWith();
    await admin(env, `/${DATA.id}`, putJson(DATA));
    const good = env.VIDEOS.getWithMetadata;
    env.VIDEOS.getWithMetadata = async () => { throw new Error('KV down'); };
    assert.equal((await admin(env, '/other-video-id', putJson({ ...DATA, id: 'other-video-id' }))).status, 503);
    env.VIDEOS.getWithMetadata = good;
    assert.deepEqual((await (await admin(env, '')).json()).videos.map(v => v.id), [DATA.id], 'the index is untouched');
    await env.VIDEOS.put('index', '{"broken"');
    assert.equal((await admin(env, '')).status, 503);
    const { publicVideos } = await fnImport('_videos.js');
    assert.deepEqual(await publicVideos(env), [], 'public pages still fall back to nothing');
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

test('media route: ?download=1 saves a public video as a file, and still never serves a private one (D-234)', async () => {
    const env = await seeded();
    const { onRequest } = await fnImport('media/[[path]].js');
    const get = name => onRequest({ request: new Request(`https://sportstrata.cc/media/${name}?download=1`), env, params: { path: [name] } });
    const res = await get(`${DATA.id}.mp4`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Disposition'), `attachment; filename="sportstrata-${DATA.id}.mp4"`);
    assert.equal((await res.arrayBuffer()).byteLength, 100);
    assert.equal((await media(env, `${DATA.id}.mp4`)).headers.get('Content-Disposition'), null, 'plays inline without the flag');
    assert.equal((await get('private-data-video.mp4')).status, 404);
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

test('watch feed escapes a hostile title', async () => {
    const { feedHtml } = await fnImport('_videoFeed.js');
    const html = feedHtml([{ id: 'nfl-x-1', sport: 'nfl', date: '2026-11-26', title: '<img src=x onerror=alert(1)>', poster: true }]);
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

test('pickStale: re-render only a ready video older than its script (D-229)', () => {
    const stories = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, sport: 'nfl', slug: id }));
    const cap = 'T\n\n#nfl #sportsstats #sportstrata';
    const videos = [
        { id: 'a', status: 'ready', uploadedAt: '2026-12-01T10:00:00Z', caption: cap },
        { id: 'b', status: 'ready', uploadedAt: '2026-12-01T10:00:00Z', caption: cap },
        { id: 'c', status: 'posted', uploadedAt: '2026-12-01T10:00:00Z', caption: cap },
        { id: 'd', status: 'archived', uploadedAt: '2026-12-01T10:00:00Z', caption: cap },
    ];
    const times = { a: '2026-12-02T09:00:00Z', b: '2026-11-30T09:00:00Z', c: '2026-12-02T09:00:00Z', d: '2026-12-02T09:00:00Z', e: '2026-12-02T09:00:00Z' };
    assert.deepEqual(pickStale(stories, videos, s => times[s.id], { max: 6 }).map(s => s.id), ['a'], 'b: script older; c: posted; d: archived; e: no video yet (pickMissing handles it)');
    assert.deepEqual(pickStale(stories, videos, () => null, { max: 6 }), [], 'no script, nothing to redo');
    assert.deepEqual(pickStale(stories, videos, s => times[s.id], { max: 0 }), []);
});

test('pickStale: a ready video whose caption carries a URL is redone once; a posted one never (D-233)', () => {
    const stories = ['a', 'b', 'c'].map(id => ({ id, sport: 'nfl', slug: id }));
    const old = 'T\n\nFull breakdown: sportstrata.cc/nfl/stories/2026-12-01-x';
    const videos = [
        { id: 'a', status: 'ready', uploadedAt: '2026-12-01T10:00:00Z', caption: old },
        { id: 'b', status: 'posted', uploadedAt: '2026-12-01T10:00:00Z', caption: old },
        { id: 'c', status: 'ready', uploadedAt: '2026-12-01T10:00:00Z', caption: 'T\n\n#nfl #sportstrata' },
    ];
    assert.deepEqual(pickStale(stories, videos, () => null, { max: 6 }).map(s => s.id), ['a']);
});

test('a re-render keeps the owner\'s visibility and notes', () => {
    const fresh = { id: 'a', visibility: 'public', status: 'ready', title: 'New' };
    assert.deepEqual(keepOwnerFields(fresh, { visibility: 'private', notes: 'hold for Sunday' }), { ...fresh, visibility: 'private', notes: 'hold for Sunday' });
    assert.deepEqual(keepOwnerFields(fresh, undefined), fresh);
});

test('planted fault: a script naming an off-limits topic is refused, like a story', () => {
    const f = videoPlan.storyFiles(...TITANS, ROOT);
    const bad = JSON.parse(JSON.stringify(f.script));
    bad.beats[3].text = 'The defense is fine despite the injury report.';
    assert.ok(videoPlan.checkScript(bad, f.storyText, f.factsDoc, 'nfl').some(p => /off-limits topic/.test(p)));
});

// ---- interview clips: dashboard-only, never public ------------------
const uploadClipMod = require('../tools/videos/upload-clip.cjs');
const os = require('node:os');
const CLIP = { id: 'clip-2026-12-05-mcguire-let-this-hurt', kind: 'clip', visibility: 'private', status: 'ready', title: 'Joey McGuire — "Let this hurt"', date: '2026-12-05' };
const PACKET_MD = 'STATUS: DONE\n\n# Packet: Joey McGuire — "Let this hurt"\n\n## Speaker\nJoey McGuire — Head Coach.\n';

test('validateMeta: an interview clip is stored only while private', () => {
    assert.deepEqual(core.validateMeta(CLIP), []);
    assert.ok(core.validateMeta({ ...CLIP, visibility: 'public' }).some(e => /dashboard-only/.test(e)));
    assert.ok(core.validateMeta({ ...CLIP, story: 'nfl/2026-12-05-x' }).some(e => /no story/.test(e)));
    assert.ok(core.validateMeta({ ...CLIP, id: 'mcguire-let-this-hurt' }).some(e => /clip-<packet id>/.test(e)));
    assert.ok(core.validateMeta({ ...DATA, id: 'clip-2026-12-05-not-a-clip' }).some(e => /reserved/.test(e)), 'a data video cannot take a clip id');
    assert.ok(core.validateMeta(FOOTAGE).some(e => /footage stays on your computer/.test(e)), 'ad hoc footage is still refused');
});

test('isPublic never passes a clip, whatever its stored visibility says', () => {
    assert.equal(core.isPublic(CLIP), false);
    assert.equal(core.isPublic({ ...CLIP, visibility: 'public' }), false);
});

test('admin API: a clip is created private, downloads as an attachment, and cannot be made public', async () => {
    const env = envWith();
    assert.equal((await admin(env, `/${CLIP.id}`, putJson(CLIP))).status, 201);
    assert.equal((await admin(env, `/${CLIP.id}/file`, putBytes(new Uint8Array(40).fill(3), 'video/mp4'))).status, 200);
    assert.equal((await admin(env, `/${CLIP.id}`, patchJson({ visibility: 'public' }))).status, 422);
    assert.equal((await admin(env, `/${CLIP.id}`, putJson({ ...CLIP, visibility: 'public' }))).status, 422);
    const dl = await admin(env, `/${CLIP.id}/file`);
    assert.match(dl.headers.get('Content-Disposition'), /attachment; filename="sportstrata-clip-2026-12-05-mcguire-let-this-hurt\.mp4"/);
    assert.equal((await (await admin(env, `/${CLIP.id}`)).json()).video.visibility, 'private');
});

test('planted fault: a clip written public straight into the index reaches no public surface', async () => {
    const env = await seeded();
    // Bypass the API's validation, as a hand edit or a future bug might.
    const idx = JSON.parse(new TextDecoder().decode(env.VIDEOS.store.get('index').bytes));
    const forced = { ...CLIP, visibility: 'public', sport: 'ncaaf', bytes: 100, posterBytes: 10 };
    idx.videos.push(forced);
    await env.VIDEOS.put('index', JSON.stringify(idx));
    await env.VIDEOS.put(core.fileKey(CLIP.id), new Uint8Array(100));
    await env.VIDEOS.put(core.posterKey(CLIP.id), new Uint8Array(10));
    assert.equal((await media(env, `${CLIP.id}.mp4`)).status, 404, '/media file');
    assert.equal((await media(env, `${CLIP.id}.jpg`)).status, 404, '/media poster');
    const list = await (await media(env, 'videos.json')).text();
    assert.doesNotMatch(list, /clip-2026/, 'the rails list');
    const { publicVideos } = await fnImport('_videos.js');
    assert.deepEqual((await publicVideos(env)).map(v => v.id), [DATA.id], '/videos, /follow, story pages, the feed');
    const page = await fnImport('videos/[id].js');
    assert.equal((await page.onRequestGet({ env, params: { id: CLIP.id }, request: new Request(`https://sportstrata.cc/videos/${CLIP.id}`) })).status, 404, 'watch page');
    const sitemap = await (await page.onRequestGet({ env, params: { id: 'sitemap.xml' }, request: new Request('https://sportstrata.cc/videos/sitemap.xml') })).text();
    assert.doesNotMatch(sitemap, /clip-2026/, 'video sitemap');
    const { queueable } = require('../tools/videos/post-queue.cjs');
    assert.equal(queueable({ ...forced, status: 'ready' }), false, 'the public post-queue issue');
});

test('upload-clip: no upload until Muse\'s QA passes', () => {
    const r = uploadClipMod.clipMeta({ packetId: '2026-12-05-mcguire-let-this-hurt', packetMd: PACKET_MD, caption: 'Q?' });
    assert.ok(r.problems.some(p => /QA: PASS/.test(p)));
    assert.equal(r.meta, undefined);
});

test('upload-clip: a QA-passed packet becomes a private clip named after the packet', () => {
    const { meta, problems } = uploadClipMod.clipMeta({
        packetId: '2026-12-05-mcguire-let-this-hurt',
        packetMd: `${PACKET_MD}\nSPORT: ncaaf\nQA: PASS (Muse, 2026-12-06)\n`,
        caption: 'Joey McGuire let this hurt\nWas this on him? via @TexasTechRedRaiders #TexasTech #Big12 #CFB\n',
    });
    assert.deepEqual(problems, []);
    assert.equal(meta.id, CLIP.id);
    assert.equal(meta.kind, 'clip');
    assert.equal(meta.visibility, 'private');
    assert.equal(meta.title, 'Joey McGuire — "Let this hurt"');
    assert.equal(meta.date, '2026-12-05');
    assert.equal(meta.sport, 'ncaaf');
    // Stored on the caption standard (D-NEXT-a): the search phrase line is gone.
    assert.equal(meta.caption, 'Joey McGuire: "Let this hurt."\nWas this on him?\nvia @TexasTechRedRaiders\n#CollegeFootball #TexasTech #Big12 #CFB');
    assert.equal(meta.pinned, 'Full video: @TexasTechRedRaiders.');
    assert.equal(core.isPublic(meta), false);
});

test('upload-clip: a title without `Packet:` still names the clip, a `##` heading does not', () => {
    const qa = '\nQA: PASS (Muse, 2026-12-06)\n';
    const bare = uploadClipMod.clipMeta({ packetId: '2026-12-05-mcguire-let-this-hurt', packetMd: PACKET_MD.replace('# Packet: ', '# ') + qa, caption: 'Q?' });
    assert.deepEqual(bare.problems, []);
    assert.equal(bare.meta.title, 'Joey McGuire — "Let this hurt"');
    const none = uploadClipMod.clipMeta({ packetId: '2026-12-05-mcguire-let-this-hurt', packetMd: 'STATUS: DONE\n\n## Speaker\nJoey McGuire\n' + qa, caption: 'Q?' });
    assert.ok(none.problems.some(p => /title/.test(p)));
});

test('upload-clip never replaces a clip already posted or archived', () => {
    assert.match(uploadClipMod.existingBlocks({ id: CLIP.id, status: 'posted' }), /already posted/);
    assert.match(uploadClipMod.existingBlocks({ id: CLIP.id, status: 'archived' }), /archived/);
    assert.equal(uploadClipMod.existingBlocks({ id: CLIP.id, status: 'ready' }), null);
    assert.equal(uploadClipMod.existingBlocks(null), null);
});

function packetDir(md) {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'clip-')), '2026-12-05-mcguire-let-this-hurt');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'packet.md'), md);
    fs.writeFileSync(path.join(dir, 'caption.txt'), 'Joey McGuire let this hurt\nWas this on him? via @TexasTechRedRaiders #TexasTech #Big12 #CFB\n');
    fs.writeFileSync(path.join(dir, 'final.mp4'), new Uint8Array(32));
    return dir;
}
// lose: how many poster writes drop the file's record, as a stale KV read does.
function fakeApi(videos = [], { lose = 0, loseFile = 0 } = {}) {
    const calls = [];
    const db = new Map(videos.map(v => [v.id, { ...v }]));
    return {
        calls,
        list: async () => [...db.values()].map(v => ({ ...v })),
        putMeta: async m => { calls.push(['meta', m]); db.set(m.id, { ...db.get(m.id), ...m }); },
        putFile: async (id, buf) => { calls.push(['file', id, buf.length]); if (loseFile-- > 0) return; db.get(id).bytes = buf.length; },
        putPoster: async (id, buf) => { calls.push(['poster', id]); db.get(id).posterBytes = buf.length; if (lose-- > 0) delete db.get(id).bytes; },
    };
}

test('upload-clip end to end: uploads the final, then leaves a STUDIO receipt for Muse', async () => {
    const dir = packetDir(`${PACKET_MD}QA: PASS\n`);
    const api = fakeApi();
    await uploadClipMod.uploadClip(dir, api, { mark: true, log: () => {}, now: () => '2026-12-06T18:00:00.000Z' });
    assert.deepEqual(api.calls.map(c => c[0]), ['meta', 'file']);
    assert.equal(api.calls[0][1].kind, 'clip');
    assert.equal(api.calls[1][2], 32);
    assert.match(fs.readFileSync(path.join(dir, 'packet.md'), 'utf8'), /\nSTUDIO: uploaded clip-2026-12-05-mcguire-let-this-hurt 2026-12-06T18:00:00\.000Z \(dashboard only\)\n$/);
});

test('upload-clip refuses an unpassed packet and touches nothing', async () => {
    const dir = packetDir(PACKET_MD);
    const api = fakeApi();
    await assert.rejects(uploadClipMod.uploadClip(dir, api, { mark: true, log: () => {} }), /QA: PASS/);
    assert.deepEqual(api.calls, []);
    assert.equal(fs.readFileSync(path.join(dir, 'packet.md'), 'utf8'), PACKET_MD, 'no receipt without an upload');
});

test('upload-clip leaves a posted clip alone', async () => {
    const dir = packetDir(`${PACKET_MD}QA: PASS\n`);
    const api = fakeApi([{ ...CLIP, status: 'posted' }]);
    const r = await uploadClipMod.uploadClip(dir, api, { mark: true, log: () => {} });
    assert.equal(r.skipped, true);
    assert.deepEqual(api.calls, []);
});

function packetWithPoster() {
    const dir = packetDir(`${PACKET_MD}QA: PASS\n`);
    fs.writeFileSync(path.join(dir, 'poster.jpg'), new Uint8Array(8));
    return dir;
}
const receipt = dir => /^STUDIO: uploaded/m.test(fs.readFileSync(path.join(dir, 'packet.md'), 'utf8'));

test('planted fault: the poster write drops the file record (Burrow, 2026-12-27); the file is sent again before the receipt', async () => {
    const dir = packetWithPoster();
    const api = fakeApi([], { lose: 1 });
    const waits = [];
    await uploadClipMod.uploadClip(dir, api, { mark: true, log: () => {}, wait: async ms => { waits.push(ms); } });
    assert.deepEqual(api.calls.map(c => c[0]), ['meta', 'file', 'poster', 'file']);
    assert.ok(waits.length && waits.every(ms => ms > 60000), 'waits out the KV cache before judging');
    assert.equal(receipt(dir), true);
    assert.equal((await api.list())[0].bytes, 32);
});

test('upload-clip: a good upload is not sent twice and does not wait', async () => {
    const dir = packetWithPoster();
    const api = fakeApi();
    await uploadClipMod.uploadClip(dir, api, { mark: true, log: () => {}, wait: async () => assert.fail('no wait needed') });
    assert.deepEqual(api.calls.map(c => c[0]), ['meta', 'file', 'poster']);
});

test('upload-clip: a file the index never lists fails with no receipt', async () => {
    const dir = packetWithPoster();
    const api = fakeApi([], { loseFile: 99 });
    await assert.rejects(uploadClipMod.uploadClip(dir, api, { mark: true, log: () => {}, wait: async () => {} }), /still has no video/);
    assert.equal(receipt(dir), false);
});

test('the dashboard page is valid script and states every retention window (D-272)', async () => {
    const { onRequestGet } = await fnImport('admin/videos.js');
    const html = await (await onRequestGet()).text();
    assert.doesNotThrow(() => new Function(html.match(/<script>([\s\S]*)<\/script>/)[1]));
    assert.match(html, /Data videos keep their file 14 days from their date, 7 if archived; clips 14 days from posting, or from upload if not posted/);
    assert.match(html, /visibilitychange/);
});
