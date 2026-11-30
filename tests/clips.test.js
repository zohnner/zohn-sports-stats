// ============================================================
// TikTok funnel (D-220): content/clips.json, the "Latest clips" rail (home,
// story pages) and the /follow link-in-bio page.
// Run: node --test tests/clips.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'tools', 'clips', 'clips-core.cjs'));
const { addClip } = require(path.join(ROOT, 'tools', 'clips', 'add-clip.cjs'));

const clip = (o = {}) => ({
    url: 'https://www.tiktok.com/@sportstrata/video/7581234567890123456',
    date: '2026-11-29', title: 'Rodgers on McCarthy, then the numbers', sport: 'nfl',
    account: 'sportstrata', teams: ['PIT'], ...o,
});
const reg = clips => ({ accounts: [{ handle: 'sportstrata', label: 'SportStrata', pitch: '' }], clips });

function loadBrowserClips() {
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(`${fs.readFileSync(path.join(ROOT, 'js', 'clips.js'), 'utf8')}\n;globalThis.__C = Clips;`, ctx);
    return ctx.__C;
}

// /follow is ESM with one import; strip both and hand the import in.
function loadFollow() {
    const src = fs.readFileSync(path.join(ROOT, 'functions', 'follow.js'), 'utf8')
        .replace(/^import .*$/gm, '').replace(/^export /gm, '');
    const ctx = { clipsCore: core, URL, Response };
    vm.createContext(ctx);
    vm.runInContext(`${src}\n;globalThis.__F = { renderFollowPage, onRequestGet, followButtonsHtml };`, ctx);
    return ctx.__F;
}

test('the committed registry is valid', () => {
    const r = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'clips.json'), 'utf8'));
    assert.deepEqual(core.validateRegistry(r), []);
    assert.deepEqual(r.accounts.map(a => a.handle), ['sportstrata', 'checkthetape_']);
});

test('only our own TikTok post URLs pass; a video file or another account never renders', () => {
    assert.deepEqual(core.validateClip(clip()), []);
    for (const url of [
        'https://v16-webapp.tiktok.com/video/abc.mp4',
        'https://www.tiktok.com/@someoneelse/video/7581234567890123456',
        'http://www.tiktok.com/@sportstrata/video/7581234567890123456',
        'https://www.tiktok.com/@sportstrata/video/7581234567890123456?x=<script>',
        'javascript:alert(1)',
    ]) {
        assert.ok(core.validateClip(clip({ url })).length, url);
    }
    assert.ok(core.validateClip(clip({ account: 'checkthetape_' })).length, 'account must match the URL');
    assert.equal(core.cleanClips(reg([clip({ url: 'https://evil.example/x' }), clip()])).length, 1);
});

test('pickClips: the story\'s own clip, then its teams, never padded unless asked', () => {
    const a = clip({ url: 'https://www.tiktok.com/@sportstrata/video/11111111', date: '2026-11-20', teams: ['PIT'] });
    const b = clip({ url: 'https://www.tiktok.com/@sportstrata/video/22222222', date: '2026-11-28', teams: ['BAL'], story: 'nfl/2026-11-26-some-story' });
    const c = clip({ url: 'https://www.tiktok.com/@sportstrata/video/33333333', date: '2026-11-29', teams: ['DAL'] });
    const d = clip({ url: 'https://www.tiktok.com/@sportstrata/video/44444444', date: '2026-11-29', sport: 'nba', teams: ['PIT'] });
    const r = reg([a, b, c, d]);
    assert.deepEqual(core.pickClips(r, { story: 'nfl/2026-11-26-some-story', teams: ['PIT'], sport: 'nfl' }).map(x => x.url), [b.url, a.url]);
    assert.deepEqual(core.pickClips(r, { teams: ['NYG'], sport: 'nfl' }), []);
    assert.deepEqual(core.pickClips(r, { teams: ['NYG'], sport: 'nfl', fill: true }).map(x => x.url), [c.url, b.url, a.url]);
});

test('the rail degrades to nothing when there are no clips', () => {
    assert.equal(core.clipsRailHtml([]), '');
    const C = loadBrowserClips();
    assert.equal(C.railHtml([]), '');
    assert.equal(C.railHtml(C.latest({ clips: [] }, 4)), '');
    assert.equal(C.railHtml(C.latest(null, 4)), '');
});

test('the rail links out to TikTok, escaped, and never embeds media', () => {
    const html = core.clipsRailHtml([clip({ title: 'He said "<b>no</b>"' })], { utm: 'story' });
    assert.match(html, /href="https:\/\/www\.tiktok\.com\/@sportstrata\/video\/7581234567890123456\?utm_source=sportstrata&amp;utm_medium=story"/);
    assert.match(html, /He said &quot;&lt;b&gt;no&lt;\/b&gt;&quot;/);
    assert.doesNotMatch(html, /<(video|iframe|img|embed|object)\b/);
});

test('browser rail renders exactly what the edge rail renders', () => {
    const C = loadBrowserClips();
    const clips = [clip(), clip({ url: 'https://www.tiktok.com/@checkthetape_/video/55555555', account: 'checkthetape_', sport: 'ncaaf', date: '2026-11-30' })];
    const r = reg(clips);
    assert.equal(C.railHtml(C.latest(r, 4), null, 'home'), core.clipsRailHtml(core.cleanClips(r).slice(0, 4), { utm: 'home' }));
    for (const c of [clip(), clip({ url: 'https://evil.example/v' }), clip({ title: '' }), clip({ sport: 'nhl' })]) {
        assert.equal(C.ok(c), core.validateClip(c).length === 0, JSON.stringify(c));
    }
});

test('add-clip: appends a valid clip newest first and refuses bad or duplicate ones', () => {
    const base = reg([]);
    const r = addClip(base, { url: clip().url, title: ' A clip ', sport: 'nfl', teams: 'pit,bal' }, '2026-11-30');
    assert.equal(r.errs, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(r.clip)), { url: clip().url, date: '2026-11-30', title: 'A clip', sport: 'nfl', account: 'sportstrata', teams: ['PIT', 'BAL'] });
    assert.ok(addClip(r.reg, { url: clip().url, title: 'again', sport: 'nfl' }, '2026-11-30').errs.length);
    assert.ok(addClip(base, { url: 'https://example.com/v.mp4', title: 'x', sport: 'nfl' }, '2026-11-30').errs.length);
});

test('home has a clips host and the rail script is in the chain and the service worker', () => {
    const app = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
    assert.match(app, /data-clips-host="home"/);
    assert.match(app, /Clips\.mount\(\)/);
    const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    for (const f of ['js/clips.js', 'css/clips.css']) {
        assert.ok(index.includes(f), `index.html: ${f}`);
        assert.ok(sw.includes(`'/${f}'`), `sw.js: ${f}`);
    }
});

test('story pages put the matching clips rail before the email signup', () => {
    const src = fs.readFileSync(path.join(ROOT, 'functions', '_stories.js'), 'utf8');
    const rail = src.indexOf('storyClipsHtml(await readClips(');
    assert.ok(rail > 0);
    assert.ok(rail < src.indexOf('data-newsletter-source="story"'));
});

test('/follow: follow buttons first, clips out, site links, email signup, no media', () => {
    const F = loadFollow();
    const r = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'clips.json'), 'utf8'));
    r.clips = [clip()];
    const html = F.renderFollowPage(r);
    const follow = html.indexOf('Follow @sportstrata on TikTok');
    assert.ok(follow > 0 && follow < html.indexOf('Latest clips'));
    assert.match(html, /href="https:\/\/www\.tiktok\.com\/@sportstrata"/);
    assert.match(html, /href="https:\/\/www\.tiktok\.com\/@checkthetape_"/);
    assert.match(html, /utm_medium=follow"/);
    assert.match(html, /data-newsletter-source="follow"/);
    assert.match(html, /utm_source=tiktok/);
    assert.doesNotMatch(html, /<(video|iframe|embed|object)\b/);
    assert.doesNotMatch(html, /target="_blank"/, 'TikTok links stay in the same tab inside the in-app browser');
    assert.doesNotMatch(html, /fonts\.googleapis/, 'no web-font round trip on a phone in the TikTok app');
    assert.match(html, /<link rel="canonical" href="https:\/\/sportstrata\.cc\/follow">/);
});

test('/follow with no clips and no registry still renders a working page', async () => {
    const F = loadFollow();
    const empty = F.renderFollowPage({ accounts: [{ handle: 'sportstrata' }], clips: [] });
    assert.match(empty, /The newest clips live on the profile/);
    const res = await F.onRequestGet({ request: { url: 'https://sportstrata.cc/follow' }, env: { ASSETS: { fetch: async () => new Response('nope', { status: 500 }) } } });
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, /Follow @sportstrata on TikTok/);
});

test('/follow uses tokens, never a color literal, in its styles', () => {
    const src = fs.readFileSync(path.join(ROOT, 'functions', 'follow.js'), 'utf8');
    const style = src.slice(src.indexOf('<style>'), src.indexOf('</style>'));
    assert.doesNotMatch(style, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    const css = fs.readFileSync(path.join(ROOT, 'css', 'clips.css'), 'utf8');
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test('the newsletter API accepts the follow source and /follow is routed', () => {
    const api = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'newsletter.js'), 'utf8');
    assert.match(api, /SOURCES = new Set\(\[[^\]]*'follow'/);
    const routes = JSON.parse(fs.readFileSync(path.join(ROOT, '_routes.json'), 'utf8'));
    assert.ok(routes.include.includes('/follow'));
});
