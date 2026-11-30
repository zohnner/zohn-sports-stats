// ============================================================
// Insider-watch replacement (D-220): Threads, Bluesky and Google News fetchers
// for the six insiders X syndication used to cover. Synthetic fixtures in each
// platform's real response shape.
// Run: node --test tests/insiders.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'tools', 'insiders', 'insiders-core.cjs'));
const { run, fixtureGet } = require(path.join(ROOT, 'tools', 'insiders', 'fetch-insiders.cjs'));
const REG = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'insiders', 'insiders.json'), 'utf8'));
const FX = path.join(__dirname, 'fixtures', 'insiders');
const fx = f => fs.readFileSync(path.join(FX, f), 'utf8');
const ins = id => REG.insiders.find(i => i.id === id);
const NOW = Date.parse('2026-11-25T16:40:00Z');
const SHAPE = ['author', 'text', 'timestamp', 'url'];

test('the registry covers the six insiders the X watch did', () => {
    assert.deepEqual(REG.insiders.map(i => i.name), ['Adam Schefter', 'Ian Rapoport', 'Tom Pelissero', 'Mike Garafolo', 'Pete Thamel', 'Ross Dellenger']);
    // Only accounts verified active on 2026-11-30 are wired.
    assert.deepEqual(REG.insiders.filter(i => i.bluesky.active).map(i => i.id), ['rapoport', 'pelissero']);
});

test('Bluesky: own posts only, in the watch shape, with a working post URL', () => {
    const posts = core.parseBluesky(JSON.parse(fx('bluesky-rapoport.json')), ins('rapoport'));
    assert.equal(posts.length, 2, 'the repost is someone else\'s words');
    assert.deepEqual(Object.keys(posts[0]).slice(0, 4), SHAPE);
    assert.deepEqual(posts[0], {
        author: 'Ian Rapoport', text: 'The #Steelers are benching QB Aaron Rodgers, per me and Tom Pelissero.',
        timestamp: '2026-11-25T16:02:00.000Z', url: 'https://bsky.app/profile/rapsheet.bsky.social/post/3fixtureaaa',
        source: 'bluesky', insider: 'rapoport',
    });
});

test('Threads: profile_posts response in the watch shape', () => {
    const posts = core.parseThreads(JSON.parse(fx('threads-rapoport.json')), ins('rapoport'));
    assert.deepEqual(posts[0], {
        author: 'Ian Rapoport', text: 'The #Steelers are benching QB Aaron Rodgers, per me and Tom Pelissero.',
        timestamp: '2026-11-25T16:01:30.000Z', url: 'https://www.threads.com/@rapsheet/post/FIXTURE1',
        source: 'threads', insider: 'rapoport',
    });
    assert.match(core.threadsUrl('rapsheet', 'tok'), /^https:\/\/graph\.threads\.net\/v1\.0\/profile_posts\?username=rapsheet&fields=id,text,timestamp,permalink,username/);
});

test('Google News floor: keeps headlines that name the insider', () => {
    const posts = core.parseGoogleNews(fx('gnews-rapoport.xml'), ins('rapoport'));
    assert.deepEqual(posts.map(p => p.text), ['Rapoport: Steelers benching Aaron Rodgers - Example Network']);
    assert.equal(posts[0].timestamp, '2026-11-25T16:30:00.000Z');
});

test('dormancy: an account whose newest post is weeks old is reported, not used', () => {
    const old = core.parseBluesky(JSON.parse(fx('bluesky-pelissero.json')), ins('pelissero'));
    assert.equal(core.activity(old, NOW, 21), 'dormant');
    assert.equal(core.activity([], NOW, 21), 'empty');
    assert.equal(core.activity(core.parseBluesky(JSON.parse(fx('bluesky-rapoport.json')), ins('rapoport')), NOW, 21), 'active');
});

test('merge: newest first; one report on two platforms counts once, first-party kept', () => {
    const r = ins('rapoport');
    const merged = core.merge([
        ...core.parseGoogleNews(fx('gnews-rapoport.xml'), r),
        ...core.parseBluesky(JSON.parse(fx('bluesky-rapoport.json')), r),
        ...core.parseThreads(JSON.parse(fx('threads-rapoport.json')), r),
    ], { sinceMs: NOW - 3600e3 });
    assert.deepEqual(merged.map(p => p.source), ['google_news', 'threads']);
});

test('run: Threads skipped without a token, inactive accounts never fetched, floor always on', async () => {
    const asked = [];
    const base = fixtureGet(FX);
    const read = (key, json, url) => { asked.push(key); return base(key, json, url); };
    const out = await run({ registry: REG, now: NOW, sinceMinutes: 120, only: null, read, threadsToken: null });
    assert.ok(!asked.some(k => k.startsWith('threads-')), 'no Threads call without a token');
    assert.ok(!asked.includes('bluesky-schefter') && !asked.includes('bluesky-dellenger'), 'dormant/empty accounts are not wired');
    assert.ok(asked.includes('bluesky-rapoport') && asked.includes('bluesky-pelissero'));
    for (const i of REG.insiders) assert.ok(asked.includes(`gnews-${i.id}`), `floor for ${i.id}`);
    assert.ok(out.health.filter(h => h.source === 'threads').every(h => h.state === 'skipped'));
    assert.equal(out.health.find(h => h.insider === 'pelissero' && h.source === 'bluesky').state, 'dormant');
    for (const p of out.posts) assert.deepEqual(SHAPE.every(k => typeof p[k] === 'string' && p[k]), true);
    assert.ok(out.posts.some(p => p.source === 'bluesky' && p.author === 'Ian Rapoport'));
    assert.ok(!out.posts.some(p => p.author === 'Tom Pelissero' && p.source === 'bluesky'), 'dormant posts are not returned');
});

test('run with a token reads Threads first and never puts the token in its output', async () => {
    const out = await run({ registry: REG, now: NOW, sinceMinutes: 120, only: ['rapoport'], read: fixtureGet(FX), threadsToken: 'SECRET-TOKEN' });
    assert.equal(out.health[0].source, 'threads');
    assert.equal(out.health[0].state, 'active');
    assert.doesNotMatch(JSON.stringify(out), /SECRET-TOKEN/);
});
