// ============================================================
// Videos on the site (D-228): the "Latest videos" rail (home, sport landings,
// team pages, story pages, /follow), the player at the top of a story page,
// /media/videos.json and the video sitemap. Replaces D-220's hand-kept
// content/clips.json: everything reads the public entries of the KV index.
// Run: node --test tests/videoRail.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const rail = require(path.join(ROOT, 'tools', 'videos', 'rail.cjs'));
const core = require(path.join(ROOT, 'tools', 'videos', 'video-core.cjs'));

const meta = (o = {}) => ({
    id: 'nfl-2026-11-26-corum-184-rams-fifth-straight-win', kind: 'data', visibility: 'public', status: 'ready',
    title: "Corum's 184 yards, Rams' fifth straight", caption: 'secret caption', notes: 'owner notes',
    sport: 'nfl', date: '2026-11-26', story: 'nfl/2026-11-26-corum-184-rams-fifth-straight-win', teams: ['LAR'],
    durationSec: 18.13, width: 1080, height: 1920, bytes: 2500000, posterBytes: 99000, ...o,
});

function loadBrowser() {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(`${read('js/clips.js')}\n;globalThis.__C = Clips;`, ctx);
    return ctx.__C;
}

// ESM with imports: strip them and hand the bindings in.
// functions/_beacon.js, evaluated the same way, for files that import it.
function realBeaconTags() {
    const c = { String, JSON };
    vm.createContext(c);
    vm.runInContext(`${read('functions/_beacon.js').replace(/^export /gm, '')}\n;globalThis.__B = beaconTags;`, c);
    return c.__B;
}

function loadEsm(file, names, extra = {}) {
    const src = read(file).replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const ctx = { rail, core, URL, Response, beaconTags: realBeaconTags(), ...extra };
    vm.createContext(ctx);
    vm.runInContext(`${src}\n;globalThis.__X = { ${names.join(', ')} };`, ctx);
    return ctx.__X;
}

test('publicEntry keeps only page-safe fields and drops malformed rows', () => {
    const e = rail.publicEntry(meta({ tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7581234567890123456' }));
    assert.deepEqual(Object.keys(e).sort(), ['date', 'durationSec', 'id', 'poster', 'sport', 'story', 'teams', 'tiktokUrl', 'title']);
    assert.equal(e.poster, true);
    assert.equal(e.durationSec, 18.1);
    assert.equal(rail.publicEntry(meta({ tiktokUrl: 'https://evil.example/x' })).tiktokUrl, undefined);
    assert.equal(rail.publicEntry(meta({ sport: 'nhl' })), null);
    assert.equal(rail.publicEntry(meta({ id: 'Bad Id' })), null);
    assert.equal(rail.publicEntry(meta({ title: '' })), null);
    assert.equal(rail.publicEntry(meta({ story: '../etc' })).story, undefined);
    const list = rail.publicList([meta({ id: 'a-old', date: '2026-11-01' }), meta({ id: 'b-new', date: '2026-11-28' })]);
    assert.deepEqual(list.map(v => v.id), ['b-new', 'a-old']);
});

test('pickVideos: the story first, then its teams in its sport, then the sport; exclude drops one', () => {
    const list = rail.publicList([
        meta({ id: 'nfl-lar', teams: ['LAR'], story: 'nfl/2026-11-20-x', date: '2026-11-20' }),
        meta({ id: 'nfl-other', teams: ['PIT'], story: 'nfl/2026-11-27-y', date: '2026-11-27' }),
        meta({ id: 'nba-lal', sport: 'nba', teams: ['LAR'], story: 'nba/2026-11-28-z', date: '2026-11-28' }),
        meta({ id: 'nfl-this', teams: ['SEA'], story: 'nfl/2026-11-10-this', date: '2026-11-10' }),
    ]);
    const ids = o => rail.pickVideos(list, o).map(v => v.id);
    assert.deepEqual(ids({ story: 'nfl/2026-11-10-this', teams: ['LAR'], sport: 'nfl' }), ['nfl-this', 'nfl-lar', 'nfl-other']);
    assert.deepEqual(ids({ teams: ['LAR'], sport: 'nfl', exclude: 'nfl-lar' }), ['nfl-other', 'nfl-this']);
    assert.deepEqual(ids({ teams: ['LAR'], sport: 'nfl', fill: false }), ['nfl-lar']);
    assert.deepEqual(ids({ limit: 2 }), ['nba-lal', 'nfl-other']);
});

test('the rail is empty with no videos, escapes titles and links to our own watch pages', () => {
    assert.equal(rail.railHtml([]), '');
    const html = rail.railHtml(rail.publicList([meta({ title: 'A <b>bold</b> "title"' })]));
    assert.match(html, /A &lt;b&gt;bold&lt;\/b&gt; &quot;title&quot;/);
    assert.match(html, /href="\/videos\/nfl-2026-11-26-corum-184-rams-fifth-straight-win"/);
    assert.match(html, /src="\/media\/nfl-2026-11-26-corum-184-rams-fifth-straight-win\.jpg"/);
    assert.match(html, /href="\/videos">All videos/);
    assert.doesNotMatch(html, /secret caption|owner notes/);
    assert.doesNotMatch(html, /<(video|iframe)\b/, 'the rail shows posters only; the player is on the watch page and the story page');
});

test('browser rail renders exactly what the edge rail renders', () => {
    const C = loadBrowser();
    const list = rail.publicList([meta(), meta({ id: 'nba-x', sport: 'nba', posterBytes: 0, date: '2026-11-25', title: 'No poster & "quotes"' })]);
    const edge = rail.railHtml(rail.pickVideos(list, { limit: 4 }));
    const browser = C.railHtml(C.pick(JSON.parse(JSON.stringify(list)), { limit: 4 }));
    assert.equal(browser, edge);
    assert.equal(C.railHtml([]), '');
    assert.equal(C.pick([{ id: 'x', title: 'bad sport', sport: 'nhl', date: '2026-11-01' }]).length, 0);
});

test('browser pick matches team aliases through the page\'s own normalizer (NBA SA/SAS)', () => {
    const C = loadBrowser();
    const list = [
        { id: 'nba-spurs', title: 'Spurs', sport: 'nba', date: '2026-11-20', teams: ['SAS'] },
        { id: 'nba-knicks', title: 'Knicks', sport: 'nba', date: '2026-11-28', teams: ['NY'] },
    ];
    const norm = t => ({ SAS: 'SA' }[t] || t);
    assert.equal(C.pick(list, { sport: 'nba', teams: ['SA'], norm, fill: false }).map(v => v.id).join(), 'nba-spurs');
    assert.equal(C.pick(list, { sport: 'nba', teams: ['SA'], fill: false }).length, 0);
});

test('story page: its own video near the top, tap to play, never autoplay; the rail excludes it', () => {
    const S = loadEsm('functions/_stories.js', ['storyVideoParts'], { publicVideos: async () => [] });
    const list = rail.publicList([meta(), meta({ id: 'nfl-other', story: 'nfl/2026-11-27-y', teams: ['PIT'], date: '2026-11-27' })]);
    const parts = S.storyVideoParts(list, 'nfl', '2026-11-26-corum-184-rams-fifth-straight-win', ['LAR']);
    assert.match(parts.player, /<video controls playsinline preload="none"/);
    assert.doesNotMatch(parts.player, /autoplay/);
    assert.match(parts.player, /src="\/media\/nfl-2026-11-26-corum-184-rams-fifth-straight-win\.mp4"/);
    assert.match(parts.player, /The story in 18 seconds/);
    // D-239: a row first; the player stays hidden until a tap opens it.
    assert.ok(parts.player.indexOf('class="ss-vrow"') < parts.player.indexOf('<video'), 'row before the player');
    assert.match(parts.player, /<a class="ss-vrow" href="\/videos\/nfl-2026-11-26-corum-184-rams-fifth-straight-win">/, 'without JS the row opens the watch page');
    assert.match(parts.player, new RegExp(`data-vplay="${core.linkCode(meta().id)}" data-sport="nfl"`));
    // The row is the link to the watch page; a second "Video page" line pushed the body down.
    assert.doesNotMatch(parts.player, /Video page|<figcaption/);
    const tt = S.storyVideoParts(rail.publicList([meta({ tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7581234567890123456' })]), 'nfl', '2026-11-26-corum-184-rams-fifth-straight-win', ['LAR']);
    assert.match(tt.player, /<figcaption><a href="https:\/\/www\.tiktok\.com\/@sportstrata\/video\/7581234567890123456" rel="noopener">On TikTok<\/a><\/figcaption>/);
    assert.match(parts.railHtml, /More videos/);
    assert.doesNotMatch(parts.railHtml, /\/videos\/nfl-2026-11-26-corum/);
    const none = S.storyVideoParts([], 'nfl', '2026-11-26-corum-184-rams-fifth-straight-win', ['LAR']);
    assert.deepEqual(JSON.parse(JSON.stringify(none)), { player: '', railHtml: '' });

    const src = read('functions/_stories.js');
    const player = src.indexOf('videoParts.player');
    assert.ok(player > src.indexOf('ss-story__meta') && player < src.indexOf('ss-story__body">${'), 'player sits between the byline and the body');
    const railAt = src.indexOf('videoParts.railHtml +');
    assert.ok(railAt > src.indexOf('storyListHtml(siblings') && railAt < src.indexOf('`</article>`'), 'rail inside the story column, after the sibling stories');
});

test('planted fault: a hidden, archived or footage entry in the index reaches no surface', () => {
    const index = [meta({ id: 'shown' }), meta({ id: 'hidden', visibility: 'private' }), meta({ id: 'gone', status: 'archived' }), meta({ id: 'clip', kind: 'footage' })];
    const publicOnly = index.filter(core.isPublic);
    const list = rail.publicList(publicOnly);
    assert.deepEqual(list.map(v => v.id), ['shown']);
    const html = rail.railHtml(list) + rail.videoSitemapXml(list);
    for (const id of ['hidden', 'gone', 'clip']) assert.doesNotMatch(html, new RegExp(`/${id}\\b`));
    assert.match(read('functions/_videos.js'), /export async function publicVideos[\s\S]{0,300}isPublic/, 'every surface reads publicVideos, which filters on isPublic');
    for (const f of ['functions/_stories.js', 'functions/follow.js', 'functions/media/[[path]].js', 'functions/videos/[id].js']) {
        assert.match(read(f), /publicVideos\(env\)/, `${f} reads the public list`);
    }
});

test('/media/videos.json serves the public list; /videos/sitemap.xml is a valid video sitemap', async () => {
    const index = [meta(), meta({ id: 'hidden', visibility: 'private' })];
    const publicVideos = async () => index.filter(core.isPublic);
    const M = loadEsm('functions/media/[[path]].js', ['onRequest'], { publicVideos, readMeta: async () => null, serveObject: async () => null });
    const res = await M.onRequest({ request: new Request('https://sportstrata.cc/media/videos.json'), env: { VIDEOS: {} }, params: { path: ['videos.json'] } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.videos.map(v => v.id), ['nfl-2026-11-26-corum-184-rams-fifth-straight-win']);
    assert.equal(body.videos[0].caption, undefined);

    const W = loadEsm('functions/videos/[id].js', ['onRequestGet'], { publicVideos, readMeta: async () => null, videoPage: () => '', htmlResponse: () => null, esc: rail.esc, sportLabel: () => '', isoDuration: rail.isoDuration });
    const sm = await W.onRequestGet({ env: { VIDEOS: {} }, params: { id: 'sitemap.xml' }, request: new Request('https://sportstrata.cc/videos/sitemap.xml') });
    assert.match(sm.headers.get('content-type'), /xml/);
    const xml = await sm.text();
    assert.match(xml, /xmlns:video="http:\/\/www\.google\.com\/schemas\/sitemap-video\/1\.1"/);
    assert.match(xml, /<loc>https:\/\/sportstrata\.cc\/videos\/nfl-2026-11-26-corum-184-rams-fifth-straight-win<\/loc>/);
    assert.match(xml, /<video:content_loc>https:\/\/sportstrata\.cc\/media\/nfl-2026-11-26-corum-184-rams-fifth-straight-win\.mp4<\/video:content_loc>/);
    assert.match(xml, /<video:duration>18<\/video:duration>/);
    assert.match(xml, /Corum&apos;s 184 yards/);
    assert.doesNotMatch(xml, /hidden/);
    assert.match(read('robots.txt'), /^Sitemap: https:\/\/sportstrata\.cc\/videos\/sitemap\.xml$/m);
});

test('the rail is mounted on home, sport landings and team pages; the script is in the chain', () => {
    assert.match(read('js/app.js'), /data-clips-host="home"/);
    assert.match(read('js/app.js'), /Clips\.mount\(\)/);
    assert.match(read('js/app.js'), /Clips\.place\(host, \{ sport \}\)/, 'sport landings');
    assert.match(read('js/nfl.js'), /Clips\.place\(host, \{ sport, teams: \[abbr\], norm \}\)/, 'NFL/NCAAF/NBA team pages');
    assert.match(read('js/mlb.js'), /Clips\.place\(host, \{ sport: 'mlb', teams: \[abbr\] \}\)/, 'MLB team pages');
    const index = read('index.html');
    const sw = read('sw.js');
    for (const f of ['js/clips.js', 'css/clips.css']) {
        assert.ok(index.includes(f), `index.html: ${f}`);
        assert.ok(sw.includes(`'/${f}'`), `sw.js: ${f}`);
    }
    assert.match(sw, /startsWith\('\/media\/'\)/, 'video files and the list skip the service worker cache');
});

test('Videos is in the home nav, the mobile menu and the footer', () => {
    const nav = read('js/navigation.js');
    const sub = nav.slice(nav.indexOf('const SUB_NAV_TABS'), nav.indexOf('mlb: [', nav.indexOf('const SUB_NAV_TABS')));
    assert.match(sub, /href: '\/videos', l: 'Videos'/);
    assert.match(nav, /href:'\/videos', l:'Videos'/);
    assert.match(read('index.html'), /<footer class="site-footer"[\s\S]*href="\/videos"/);
});

test('/follow: follow buttons first, every video card reads its story through the short link, no player', () => {
    const F = loadEsm('functions/follow.js', ['renderFollowPage', 'onRequestGet'], { publicVideos: async () => [] });
    const list = rail.publicList([
        meta({ tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7581234567890123456' }),
        meta({ id: 'nba-unposted', sport: 'nba', date: '2026-11-25' }),
    ]);
    const html = F.renderFollowPage(list);
    const follow = html.indexOf('Follow @sportstrata on TikTok');
    assert.ok(follow > 0 && follow < html.indexOf('Latest videos'));
    assert.match(html, /href="https:\/\/www\.tiktok\.com\/@sportstrata"/);
    assert.doesNotMatch(html, /checkthetape|Check the Tape/i, 'Check the Tape is a separate project, never linked from SportStrata');
    assert.match(html, /href="\/v\/[0-9a-z]{6}\?from=bio" rel="nofollow"/, 'a card counts its tap, then opens the story (D-233)');
    assert.doesNotMatch(html, /tiktok\.com\/@sportstrata\/video\//, 'a visitor from TikTok is not sent straight back to it');
    assert.match(html, /Read the story/);
    assert.match(html, /data-newsletter-source="follow"/);
    assert.match(html, /href="\/videos\?utm_source=tiktok/);
    assert.doesNotMatch(html, /<(video|iframe|embed|object)\b/);
    assert.doesNotMatch(html, /target="_blank"/, 'TikTok links stay in the same tab inside the in-app browser');
    assert.doesNotMatch(html, /fonts\.googleapis/);
    assert.match(html, /<link rel="canonical" href="https:\/\/sportstrata\.cc\/follow">/);
});

test('/follow with no videos and no KV still renders a working page', async () => {
    const F = loadEsm('functions/follow.js', ['renderFollowPage', 'onRequestGet'], { publicVideos: async () => { throw new Error('KV down'); } });
    assert.match(F.renderFollowPage([]), /The newest videos live on the profile/);
    const res = await F.onRequestGet({ request: { url: 'https://sportstrata.cc/follow' }, env: {} });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Follow @sportstrata on TikTok/);
});

test('/follow and the rail use tokens, never a color literal', () => {
    const src = read('functions/follow.js');
    assert.doesNotMatch(src.slice(src.indexOf('<style>'), src.indexOf('</style>')), /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    assert.doesNotMatch(read('css/clips.css'), /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test('the newsletter API accepts the follow source and /follow, /videos and /media are routed', () => {
    assert.match(read('functions/api/newsletter.js'), /SOURCES = new Set\(\[[^\]]*'follow'/);
    const routes = JSON.parse(read('_routes.json'));
    for (const r of ['/follow', '/videos', '/videos/*', '/media/*']) assert.ok(routes.include.includes(r), r);
});

test('the old hand-kept clips registry is gone', () => {
    assert.ok(!fs.existsSync(path.join(ROOT, 'content', 'clips.json')));
    assert.ok(!fs.existsSync(path.join(ROOT, 'tools', 'clips')));
});

test('planted fault: a TikTok link from another account is dropped from every public surface', () => {
    assert.equal(rail.publicEntry(meta({ tiktokUrl: 'https://www.tiktok.com/@checkthetape_/video/7581234567890123456' })).tiktokUrl, undefined);
    assert.equal(rail.publicEntry(meta({ tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7581234567890123456' })).tiktokUrl, 'https://www.tiktok.com/@sportstrata/video/7581234567890123456');
    assert.deepEqual(rail.ACCOUNTS.map(a => a.handle), ['sportstrata']);
});

test('feed order: the clicked video, then its sport newest first, then the other sports', () => {
    const list = rail.publicList([
        meta({ id: 'nfl-new', sport: 'nfl', date: '2026-11-30' }),
        meta({ id: 'nba-new', sport: 'nba', date: '2026-11-29' }),
        meta({ id: 'nfl-mid', sport: 'nfl', date: '2026-11-28' }),
        meta({ id: 'nfl-old', sport: 'nfl', date: '2026-11-20' }),
    ]);
    const cur = list.find(v => v.id === 'nfl-mid');
    assert.deepEqual(rail.feedOrder(cur, list).map(v => v.id), ['nfl-mid', 'nfl-new', 'nfl-old', 'nba-new']);
    assert.equal(rail.feedOrder(cur, list, 2).length, 2);
    assert.deepEqual(rail.feedOrder(null, list), []);
});

test('watch page is a swipe feed: one page per video for search, the rest load only when reached', async () => {
    const { pathToFileURL } = require('node:url');
    const feed = await import(pathToFileURL(path.join(__dirname, '..', 'functions', '_videoFeed.js')).href);
    const W = await import(pathToFileURL(path.join(__dirname, '..', 'functions', 'videos', '[id].js')).href);
    const all = [
        meta({ id: 'nfl-a-clicked', date: '2026-11-28', tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/7581234567890123456' }),
        meta({ id: 'nfl-b-next', date: '2026-11-30', tiktokUrl: 'https://www.tiktok.com/@someoneelse/video/7581234567890123456' }),
        meta({ id: 'nba-c-later', sport: 'nba', date: '2026-11-29' }),
    ];
    const slides = W.watchSlides(all[0], all);
    assert.deepEqual(slides.map(v => v.id), ['nfl-a-clicked', 'nfl-b-next', 'nba-c-later']);
    const html = feed.feedHtml(slides);
    assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one h1: the requested video');
    assert.match(html, /<h1 class="vf-title">/);
    assert.match(html, /<video [^>]*controls preload="metadata" src="\/media\/nfl-a-clicked\.mp4"/, 'first video plays without the script');
    assert.match(html, /data-src="\/media\/nfl-b-next\.mp4"/);
    assert.doesNotMatch(html, / src="\/media\/nba-c-later\.mp4"/, 'later videos download nothing until reached');
    assert.doesNotMatch(html, /autoplay/, 'the script plays muted on screen; nothing autoplays with sound');
    assert.doesNotMatch(html, /@someoneelse/);
    assert.match(html, /You're caught up/);
    assert.doesNotThrow(() => new vm.Script(feed.FEED_JS), 'feed script parses');
    assert.doesNotMatch(feed.FEED_JS, /=>|\blet\b|\bconst\b|`/, 'ES5 only, for in-app browsers');
    assert.match(feed.FEED_JS, /prefers-reduced-motion/);
    assert.match(feed.FEED_JS, /history\.replaceState/);
});

// A screen narrower than 9:16 (every recent iPhone, and TikTok's in-app
// browser) capped the stage's width but kept its full height, so object-fit
// cover cut the video's own text off both edges (2026-12-02: "Nobody had"
// lost its N). There the stage must take its size from the width.
test('watch page shows the whole 9:16 frame on a screen narrower than 9:16', async () => {
    const { pathToFileURL } = require('node:url');
    const { FEED_CSS } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', '_videoFeed.js')).href);
    const m = FEED_CSS.match(/@media \(max-aspect-ratio:\s*9\/16\)\s*\{([^{}]*\{[^}]*\})*\s*\}/);
    assert.ok(m, 'no max-aspect-ratio 9/16 rule');
    const stage = m[0].match(/\.vf-stage\{([^}]*)\}/);
    assert.ok(stage, 'the 9/16 rule does not size .vf-stage');
    assert.match(stage[1], /height:auto/);
    assert.match(stage[1], /width:100%/);
    assert.match(FEED_CSS, /\.vf-stage\{[^}]*aspect-ratio:9\/16/);
});

// /videos, /videos/<id> and /follow run outside the SPA, so they send the page
// view themselves through functions/_beacon.js. Before 2026-12-03 the video
// pages sent none: a TikTok reader who opened a video page and then read its
// story counted as a story entry from "internal".
test('beaconTags logs the page with the same payload as the SPA, and cannot be broken out of', async () => {
    const { pathToFileURL } = require('node:url');
    const { beaconTags } = await import(pathToFileURL(path.join(__dirname, '..', 'functions', '_beacon.js')).href);
    const t = beaconTags('video:nfl-2026-11-26-corum-184-rams-fifth-straight-win');
    assert.match(t, /<script defer src="\/js\/visitBeacon\.js"><\/script>/);
    assert.match(t, /VisitBeacon\.payload\(view, \{[^}]*ua: navigator\.userAgent, standalone: standalone \}\)/);
    assert.match(t, /window\.ssBeacon\("video:nfl-2026-11-26-corum-184-rams-fifth-straight-win"\)/);
    const evil = beaconTags('x</script><script>alert(1)</script>');
    assert.equal(evil.split('</script>').length - 1, 2, 'a view cannot close the script tag');
    assert.match(beaconTags('v'.repeat(100)), /ssBeacon\("v{64}"\)/);
});

test('planted fault: the watch page and the gallery each log their view; no track, no beacon', async () => {
    const { pathToFileURL } = require('node:url');
    const V = await import(pathToFileURL(path.join(__dirname, '..', 'functions', '_videos.js')).href);
    const page = o => V.videoPage({ title: 't', desc: 'd', canonical: 'https://sportstrata.cc/videos', ogImage: 'https://sportstrata.cc/x.png', body: '', ...o });
    assert.doesNotMatch(page({}), /visitBeacon\.js/);
    assert.equal(page({ track: 'videos' }).split('src="/js/visitBeacon.js"').length - 1, 1);
    assert.match(page({ track: 'video:a', feed: { css: '', js: '' } }), /ssBeacon\("video:a"\)/);

    const v = meta({ bytes: 1000 });
    const calls = [];
    const W = loadEsm('functions/videos/[id].js', ['onRequestGet'], {
        publicVideos: async () => [v], readMeta: async () => v, videoPage: o => { calls.push(o); return ''; }, htmlResponse: () => null,
        esc: rail.esc, sportLabel: () => '', isoDuration: rail.isoDuration, feedHtml: () => '', FEED_CSS: '', FEED_JS: '',
    });
    await W.onRequestGet({ env: { VIDEOS: {} }, params: { id: v.id }, request: new Request(`https://sportstrata.cc/videos/${v.id}`) });
    assert.equal(calls[0].track, `video:${v.id}`);
    const G = loadEsm('functions/videos/index.js', ['onRequestGet'], { publicVideos: async () => [], videoPage: o => { calls.push(o); return ''; }, htmlResponse: () => null, esc: rail.esc });
    await G.onRequestGet({ env: {} });
    assert.equal(calls[1].track, 'videos');
});

test('/follow logs its page and its outbound taps through the shared beacon', () => {
    const F = loadEsm('functions/follow.js', ['renderFollowPage'], { publicVideos: async () => [], beaconTags: view => `<!--beacon ${view}-->` });
    const html = F.renderFollowPage([]);
    assert.match(html, /<!--beacon follow-->/);
    assert.match(html, /window\.ssBeacon\('follow-out:' \+ a\.getAttribute\('data-out'\)\)/);
    assert.doesNotMatch(html, /function beacon\(/, 'no second copy of the payload code');
});

// D-239: the first screen of a story page.
test('story page: TikTok arrivals get no video row, set before the row parses, by URL only', () => {
    const S = loadEsm('functions/_stories.js', ['FROM_TIKTOK_SCRIPT'], { publicVideos: async () => [] });
    const flag = search => {
        const cls = new Set();
        const c = { location: { search }, document: { documentElement: { classList: { add: x => cls.add(x) } } } };
        vm.createContext(c);
        vm.runInContext(S.FROM_TIKTOK_SCRIPT.replace(/<\/?script>/g, ''), c);
        return cls.has('ss-from-tiktok');
    };
    assert.equal(flag('?utm_source=tiktok&utm_content=abc123'), true);
    assert.equal(flag('?a=1&utm_source=tiktok'), true);
    assert.equal(flag(''), false);
    assert.equal(flag('?utm_source=tiktokx'), false);
    assert.doesNotMatch(S.FROM_TIKTOK_SCRIPT, /userAgent/);

    const src = read('functions/_stories.js');
    assert.ok(src.indexOf('FROM_TIKTOK_SCRIPT +') < src.indexOf('`<article class="ss-prerender ss-story">`'), 'flag runs before the article');
    assert.match(read('css/clips.css'), /\.ss-from-tiktok \.ss-story__video \{ display: none; \}/);
});

test('story page: Up next is the best sibling, right after the body, and leaves the list', () => {
    const S = loadEsm('functions/_stories.js', ['upNextHtml'], { publicVideos: async () => [], core: require('../tools/stories/story-core.cjs') });
    const card = S.upNextHtml({ url: '/nba/stories/2026-12-01-x', title: 'Knicks <win>', dek: 'A dek', sport: 'nba', date: '2026-12-01' }, 'nba');
    assert.match(card, /^<a class="ss-upnext" href="\/nba\/stories\/2026-12-01-x">/);
    assert.match(card, /Knicks &lt;win&gt;/);
    assert.equal(S.upNextHtml(undefined, 'nba'), '');

    const src = read('functions/_stories.js');
    assert.match(src, /const \[upNext, \.\.\.siblings\] = siblingStories\(published, slug, 4\);/);
    const at = src.indexOf('upNextHtml(upNext, sport) +');
    assert.ok(at > src.indexOf('ss-story__body">${') && at < src.indexOf('ss-story__disclosure">${'), 'between the body and the disclosure');
});

test('story video row: a tap opens the player in place and logs one vplay row', () => {
    const sent = [];
    const ctx = { navigator: { sendBeacon: (u, b) => sent.push([u, b]) }, Blob: function (parts, o) { this.text = parts.join(''); this.type = o.type; } };
    vm.createContext(ctx);
    vm.runInContext(`${read('js/clips.js')}\n;globalThis.__C = Clips;`, ctx);
    const cls = new Set();
    let played = 0;
    const video = { play: () => { played++; return Promise.resolve(); } };
    const fig = { dataset: { vplay: 'a1b2c3', sport: 'nba' }, classList: { add: x => cls.add(x) }, querySelector: () => video };
    const row = { closest: sel => (sel === '.ss-story__video' ? fig : null) };
    let prevented = false;
    const ev = o => ({ button: 0, target: { closest: sel => (sel === '.ss-vrow' ? row : null) }, preventDefault: () => { prevented = true; }, ...o });

    ctx.__C.playRow(ev({ metaKey: true }));
    assert.equal(prevented, false, 'cmd-click still opens the watch page');
    ctx.__C.playRow(ev());
    assert.equal(prevented, true);
    assert.ok(cls.has('is-open'));
    assert.equal(played, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], '/api/track');
    assert.deepEqual(JSON.parse(sent[0][1].text), { sport: 'nba', view: 'vplay:a1b2c3' });

    fig.dataset.vplay = 'bad code';
    ctx.__C.playRow(ev());
    assert.equal(sent.length, 1, 'a malformed code is not sent');
});
