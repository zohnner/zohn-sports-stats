// D-257: edge pages that say `public, max-age=N` are served from the Cache API
// on a repeat view instead of re-rendering (the CPU behind error 1102).
// Run: node --test tests/edgeCache.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'functions', '_middleware.js')).href);
const page = (cc, extra = {}) => new Response('<html>', { status: 200, headers: { 'Cache-Control': cc, ...extra } });
const get = (p) => new Request('https://sportstrata.cc' + p);

test('only anonymous public HTML with a max-age is cached', async () => {
	const { cacheable } = await load();
	assert.equal(cacheable(get('/nba/standings'), page('public, max-age=1800')), true);
	assert.equal(cacheable(get('/'), page('public, max-age=120')), true);
	assert.equal(cacheable(get('/nfl/leaders'), page('private, max-age=0, no-store')), false);
	assert.equal(cacheable(get('/x'), page('public, max-age=0')), false);
	assert.equal(cacheable(get('/x'), page('public')), false);
	assert.equal(cacheable(get('/x'), page('public, max-age=60', { 'Set-Cookie': 'a=1' })), false);
	assert.equal(cacheable(get('/x'), new Response('', { status: 503, headers: { 'Cache-Control': 'public, max-age=60' } })), false);
	assert.equal(cacheable(new Request('https://sportstrata.cc/x', { method: 'POST' }), page('public, max-age=60')), false);
	for (const p of ['/api/sourcehealth', '/admin/videos', '/media/a.mp4', '/v/abc']) {
		assert.equal(cacheable(get(p), page('public, max-age=60')), false, p);
	}
});

test('a repeat view is a cache hit and does not render again', async () => {
	const { onRequest } = await load();
	const store = new Map();
	globalThis.caches = { default: {
		match: async (r) => store.get(r.url)?.clone(),
		put: async (r, res) => { store.set(r.url, res); },
	} };
	let renders = 0;
	const pending = [];
	const ctx = (p) => ({ request: get(p), env: {}, waitUntil: (x) => pending.push(x),
		next: async () => { renders++; return page('public, max-age=600'); } });
	try {
		assert.equal((await onRequest(ctx('/stories'))).status, 200);
		await Promise.all(pending);
		assert.equal((await onRequest(ctx('/stories'))).status, 200);
		assert.equal(renders, 1);
		await onRequest(ctx('/api/stats'));
		await onRequest(ctx('/api/stats'));
		assert.equal(renders, 3, 'api routes always run');
	} finally { delete globalThis.caches; }
});

test('private repo paths still 404 before any cache lookup', async () => {
	const { onRequest } = await load();
	let looked = false;
	globalThis.caches = { default: { match: async () => { looked = true; }, put: async () => {} } };
	try {
		const res = await onRequest({ request: get('/DECISIONS.md'), env: { ASSETS: { fetch: async () => new Response('nf', { status: 200 }) } }, waitUntil() {}, next: async () => { throw new Error('served'); } });
		assert.equal(res.status, 404);
		assert.equal(looked, false);
	} finally { delete globalThis.caches; }
});
