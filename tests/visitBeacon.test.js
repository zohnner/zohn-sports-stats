// ============================================================
// Visit beacon (D-183): the anonymous new-visitor fields on the page_views
// log -- sport bucketing, entry channel, per-tab sequence, first-visit flag --
// plus the server-side validation in functions/api/track.js.
// Run: node --test tests/visitBeacon.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'visitBeacon.js'), 'utf8');
function load() {
    const ctx = { console, JSON, Array, Object, String, Number, Math, URL, parseInt, decodeURIComponent };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx, { filename: 'visitBeacon.js' });
    return vm.runInContext('VisitBeacon', ctx);
}

function store(init = {}) {
    const m = new Map(Object.entries(init));
    return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}
const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
const env = (o = {}) => ({ local: store(), session: store(), referrer: '', host: 'sportstrata.cc', pathname: '/', search: '', ...o });

test('sportOf: sport prefixes, home, static pages, and shared views', () => {
    const V = load();
    assert.equal(V.sportOf('home'), 'home');
    assert.equal(V.sportOf('mlb-player-660271'), 'mlb');
    assert.equal(V.sportOf('ncaab-game-1'), 'ncaab');
    assert.equal(V.sportOf('static-page-nfl'), 'nfl');
    // These were logged as 'nba' before D-183.
    assert.equal(V.sportOf('news'), 'shared');
    assert.equal(V.sportOf('arcade'), 'shared');
    assert.equal(V.sportOf('account'), 'shared');
});

test('refBucket: referrer hosts map to fixed buckets', () => {
    const V = load();
    const r = (ref, search) => V.refBucket(ref, 'sportstrata.cc', search);
    assert.equal(r(''), 'direct');
    assert.equal(r('https://sportstrata.cc/nfl/stories/x'), 'internal');
    assert.equal(r('https://www.google.com/'), 'google');
    assert.equal(r('https://www.google.co.uk/'), 'google');
    assert.equal(r('https://gemini.google.com/app'), 'ai');
    assert.equal(r('https://duckduckgo.com/'), 'search');
    assert.equal(r('https://old.reddit.com/r/nfl'), 'reddit');
    assert.equal(r('https://t.co/abc'), 'x');
    assert.equal(r('https://x.com/someone'), 'x');
    assert.equal(r('https://chatgpt.com/'), 'ai');
    assert.equal(r('https://notreddit.com.evil.io/'), 'other');
    assert.equal(r('not a url'), 'other');
});

test('refBucket: utm_source wins over referrer and is bucketed, never passed raw', () => {
    const V = load();
    assert.equal(V.refBucket('https://t.co/x', 'sportstrata.cc', '?utm_source=reddit'), 'reddit');
    assert.equal(V.refBucket('', 'sportstrata.cc', '?a=1&utm_source=Twitter'), 'x');
    assert.equal(V.refBucket('', 'sportstrata.cc', '?utm_source=<script>'), 'other');
});

test('payload: first visit is new, entry carries ref + path, later pages do not', () => {
    const V = load();
    const e = env({ referrer: 'https://www.reddit.com/r/fantasyfootball', pathname: '/nfl/stories/week-5' });
    const p1 = V.payload('static-page-nfl', e);
    assert.deepEqual({ ...p1 }, { sport: 'nfl', view: 'static-page-nfl', seq: 1, isNew: 1, ctx: 'browser', ref: 'reddit', path: '/nfl/stories/week-5', entryRef: 'reddit' });
    const p2 = V.payload('nfl-player-4046', e);
    assert.equal(p2.seq, 2);
    assert.equal(p2.isNew, 1, "a new visitor's 2nd page still counts as new");
    assert.equal('ref' in p2, false);
    assert.equal('path' in p2, false);
});

test('payload: a later session on the same browser is returning', () => {
    const V = load();
    const local = store();
    V.payload('home', env({ local }));
    const p = V.payload('home', env({ local, session: store() }));
    assert.equal(p.isNew, 0);
    assert.equal(p.seq, 1);
});

test('payload: seq survives a full page load in the same tab', () => {
    const V1 = load();
    const e = env();
    V1.payload('home', e);
    const V2 = load();
    assert.equal(V2.payload('mlb-games', e).seq, 2);
});

test('payload: blocked storage -> isNew unknown, seq still counts in memory', () => {
    const V = load();
    const e = env({ local: throwing, session: throwing });
    const a = V.payload('home', e), b = V.payload('mlb-games', e);
    assert.equal(a.isNew, null);
    assert.equal(a.seq, 1);
    assert.equal(b.seq, 2);
    assert.equal('ref' in b, false);
});

test('payload: view is capped at 64 chars', () => {
    const V = load();
    assert.equal(V.payload('x'.repeat(100), env()).view.length, 64);
});

test('track.js parseRow: validates and drops bad optional fields', async () => {
    const { parseRow } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'api', 'track.js')).href);
    assert.equal(parseRow(null), null);
    assert.equal(parseRow({ sport: 'cricket', view: 'x' }), null);
    // D-149 shape still accepted (old cached clients).
    assert.deepEqual(parseRow({ sport: 'mlb', view: 'mlb-games' }),
        { sport: 'mlb', view: 'mlb-games', seq: null, isNew: null, ref: null, path: null, ctx: null, entryRef: null });
    assert.deepEqual(parseRow({ sport: 'shared', view: 'news', seq: 1, isNew: 1, ref: 'google', path: '/mlb/player/1/x' }),
        { sport: 'shared', view: 'news', seq: 1, isNew: 1, ref: 'google', path: '/mlb/player/1/x', ctx: null, entryRef: null });
    // ref/path only kept on the entry row; free-form values never stored.
    const r = parseRow({ sport: 'nfl', view: 'nfl-games', seq: 2, isNew: 0, ref: 'google', path: '/nfl' });
    assert.equal(r.ref, null); assert.equal(r.path, null);
    const bad = parseRow({ sport: 'nfl', view: 'v', seq: 1, isNew: 'yes', ref: 'https://evil.io', path: '/<b>' });
    assert.equal(bad.isNew, null); assert.equal(bad.ref, null); assert.equal(bad.path, null);
    assert.equal(parseRow({ sport: 'nfl', view: 'v', seq: 0 }).seq, null);
    assert.equal(parseRow({ sport: 'nfl', view: 'v', seq: 1.5 }).seq, null);
});

test('refBucket: TikTok by referrer host and by utm_source', () => {
    const V = load();
    assert.equal(V.refBucket('https://www.tiktok.com/@sportstrata', 'sportstrata.cc', ''), 'tiktok');
    assert.equal(V.refBucket('https://vm.tiktok.com/abc', 'sportstrata.cc', ''), 'tiktok');
    // The in-app browser often sends no referrer; the profile link's utm is what counts it.
    assert.equal(V.refBucket('', 'sportstrata.cc', '?utm_source=tiktok'), 'tiktok');
    assert.equal(V.refBucket('', 'sportstrata.cc', '?utm_source=TikTok'), 'tiktok');
    assert.equal(V.refBucket('https://nottiktok.com/', 'sportstrata.cc', ''), 'other');
});

test('track.js parseRow: keeps a tiktok ref on the entry row', async () => {
    const { parseRow, REF_BUCKETS } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'api', 'track.js')).href);
    assert.equal(REF_BUCKETS.has('tiktok'), true);
    assert.equal(parseRow({ sport: 'home', view: 'home', seq: 1, isNew: 1, ref: 'tiktok', path: '/' }).ref, 'tiktok');
});

// ── D-237: where the page ran, and the session's entry channel on every row ──
const UA = {
    tiktok: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_37.4.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/US BytedanceWebview/d8a21c6',
    instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; en_US)',
    facebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/489.0.0.53.105]',
    googleApp: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/345.0.692871390 Mobile/15E148 Safari/604.1',
    safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    chrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

test('ctxOf: installed launch, TikTok and other in-app browsers, real browsers', () => {
    const V = load();
    assert.equal(V.ctxOf(UA.safari, true), 'standalone', 'an installed launch wins over its user agent');
    assert.equal(V.ctxOf(UA.tiktok, false), 'inapp-tiktok');
    assert.equal(V.ctxOf(UA.instagram, false), 'inapp-other');
    assert.equal(V.ctxOf(UA.facebook, false), 'inapp-other');
    assert.equal(V.ctxOf(UA.googleApp, false), 'inapp-other');
    assert.equal(V.ctxOf(UA.safari, false), 'browser');
    assert.equal(V.ctxOf(UA.chrome, false), 'browser');
    assert.equal(V.ctxOf(undefined, undefined), 'browser');
});

test('payload: every row carries ctx and the entry channel; the user agent is never sent', () => {
    const V = load();
    const e = env({ search: '?utm_source=tiktok&utm_content=abc123', pathname: '/nba/stories/x', ua: UA.tiktok, standalone: false });
    const p1 = V.payload('static-page-nba', e);
    const p2 = V.payload('nba-scores', { ...e, search: '', referrer: 'https://sportstrata.cc/nba/stories/x' });
    assert.equal(p1.ctx, 'inapp-tiktok');
    assert.equal(p1.entryRef, 'tiktok');
    assert.equal(p2.seq, 2);
    assert.equal(p2.entryRef, 'tiktok', 'the 2nd page keeps the entry channel, not "internal"');
    assert.equal('ref' in p2, false);
    for (const p of [p1, p2]) assert.doesNotMatch(JSON.stringify(p), /musical_ly|Bytedance|Mozilla/);
});

test('payload: entry channel survives a full page load; blocked storage keeps it in memory', () => {
    const e = env({ referrer: 'https://www.google.com/' });
    load().payload('home', e);
    assert.equal(load().payload('mlb-games', e).entryRef, 'google');
    const V = load();
    const b = env({ local: throwing, session: throwing, referrer: 'https://reddit.com/r/nba' });
    V.payload('home', b);
    assert.equal(V.payload('nba-scores', b).entryRef, 'reddit');
});

test('planted fault: a tampered stored channel is dropped, not sent', () => {
    const V = load();
    const session = store({ zs_nav_seq: '3', zs_entry_ref: 'https://evil.io/?id=42' });
    assert.equal(V.payload('nba-scores', env({ session })).entryRef, null);
});

test('track.js parseRow: ctx and entryRef must be known buckets, on any row', async () => {
    const { parseRow, CTX_BUCKETS } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'api', 'track.js')).href);
    assert.deepEqual([...CTX_BUCKETS].sort(), ['browser', 'inapp-other', 'inapp-tiktok', 'standalone']);
    const r = parseRow({ sport: 'nba', view: 'nba-scores', seq: 4, isNew: 0, ctx: 'standalone', entryRef: 'tiktok' });
    assert.equal(r.ctx, 'standalone');
    assert.equal(r.entryRef, 'tiktok');
    const bad = parseRow({ sport: 'nba', view: 'v', seq: 2, ctx: 'Mozilla/5.0 (iPhone)', entryRef: 'evil.io' });
    assert.equal(bad.ctx, null);
    assert.equal(bad.entryRef, null);
});

test('track.js: a database behind on migrations still records what it has columns for', async () => {
    const { onRequestPost } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'api', 'track.js')).href);
    const run = async missing => {
        const done = [];
        const db = { prepare: sql => ({ bind: (...a) => ({ run: async () => {
            if (missing.some(c => sql.includes(c))) throw new Error('table page_views has no column named ' + missing[0]);
            done.push({ sql, a });
        } }) }) };
        const body = { sport: 'nba', view: 'nba-scores', seq: 1, isNew: 1, ref: 'tiktok', path: '/nba', ctx: 'inapp-tiktok', entryRef: 'tiktok' };
        const res = await onRequestPost({ request: new Request('https://x/api/track', { method: 'POST', body: JSON.stringify(body) }), env: { USER_DB: db } });
        return { status: res.status, done };
    };
    let r = await run([]);
    assert.equal(r.status, 204);
    assert.match(r.done[0].sql, /ctx, entry_ref/);
    assert.deepEqual(r.done[0].a.slice(-2), ['inapp-tiktok', 'tiktok']);
    r = await run(['ctx']);
    assert.equal(r.done.length, 1);
    assert.match(r.done[0].sql, /entry_path\) VALUES/);
    r = await run(['ctx', 'is_new']);
    assert.match(r.done[0].sql, /^INSERT INTO page_views \(sport, view, created_at\)/);
});

test('Practice Squad links on X are their own channel, kept to the 2nd page and by the server (D-254)', async () => {
    const V = load();
    const b = (search, ref = '') => V.refBucket(ref, 'sportstrata.cc', search);
    assert.equal(b('?utm_source=x&utm_campaign=ps', 'https://t.co/abc'), 'x-ps');
    assert.equal(b('?utm_campaign=ps&utm_source=x'), 'x-ps');
    assert.equal(b('?utm_source=x'), 'x');
    assert.equal(b('?utm_source=x&utm_campaign=psych'), 'x');
    assert.equal(b('?utm_source=tiktok&utm_campaign=ps'), 'tiktok');
    const e = env({ search: '?utm_source=x&utm_campaign=ps', pathname: '/nfl/team/pit' });
    const p1 = V.payload('nfl-team-PIT', e);
    const p2 = V.payload('nfl-standings', { ...e, search: '' });
    assert.equal(p2.entryRef, 'x-ps');
    const { parseRow } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'api', 'track.js')).href);
    assert.equal(parseRow(p1).ref, 'x-ps');
    assert.equal(parseRow(p1).path, '/nfl/team/pit');
    assert.equal(parseRow(p2).entryRef, 'x-ps');
});
