// ============================================================
// D-257: session lookup without building better-auth, and the signed-in hint.
// Routes failed with Cloudflare error 1102 (CPU limit) because each request
// built a better-auth instance just to ask who the user was.
// Run: node --test tests/session.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHmac } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'functions', '_session.js')).href);
const SECRET = 'test-secret-0123456789abcdef0123456789';
const DAY = 86400000;

// Signed the way better-call's signCookieValue does, but with node:crypto, so the
// test doesn't share code with the reader it checks.
function signed(token, secret = SECRET) {
	const sig = createHmac('sha256', secret).update(token).digest('base64');
	return encodeURIComponent(`${token}.${sig}`);
}

// The real better-auth schema (migration 0002) behind a minimal D1 surface.
function db() {
	const sqlite = new DatabaseSync(':memory:');
	sqlite.exec('PRAGMA foreign_keys = ON');
	const sql = fs.readFileSync(path.join(ROOT, 'migrations', '0002_better_auth_canonical_schema.sql'), 'utf8');
	sqlite.exec(sql.replace(/DROP TABLE[^;]*;/g, ''));
	let queries = 0;
	return {
		sqlite,
		queries: () => queries,
		prepare: (q) => ({
			bind: (...p) => ({ first: async () => { queries++; return sqlite.prepare(q).get(...p) ?? null; } }),
		}),
	};
}

function seed(d, { token = 'tok123', expiresAt = new Date(Date.now() + 29 * DAY).toISOString() } = {}) {
	const now = new Date().toISOString();
	d.sqlite.prepare('INSERT INTO user (id, name, email, emailVerified, image, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?)')
		.run('u1', 'Pat', 'pat@example.test', 1, null, now, now);
	d.sqlite.prepare('INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?,?,?,?,?,?)')
		.run('s1', expiresAt, token, now, now, 'u1');
}

const ctx = (d, cookie, secret = SECRET) => ({
	env: { USER_DB: d, AUTH_SECRET: secret },
	request: new Request('https://sportstrata.cc/api/me', { headers: cookie ? { cookie } : {} }),
});

test('a valid signed cookie resolves the user from the session table', async () => {
	const { getSession, SESSION_COOKIE } = await load();
	const d = db(); seed(d);
	const s = await getSession(ctx(d, `a=1; ${SESSION_COOKIE}=${signed('tok123')}; b=2`));
	assert.equal(s.user.id, 'u1');
	assert.equal(s.user.email, 'pat@example.test');
	assert.equal(s.user.emailVerified, true);
	assert.equal(s.session.userId, 'u1');
	assert.equal(d.queries(), 1);
});

test('a forged, foreign-secret, unknown, expired or missing cookie is no session', async () => {
	const { getSession, SESSION_COOKIE } = await load();
	const d = db(); seed(d);
	const forged = encodeURIComponent(`tok123.${'A'.repeat(43)}=`);
	assert.equal(await getSession(ctx(d, `${SESSION_COOKIE}=${forged}`)), null);
	assert.equal(await getSession(ctx(d, `${SESSION_COOKIE}=${signed('tok123', 'another-secret-xxxxxxxxxxxxxxxx')}`)), null);
	assert.equal(await getSession(ctx(d, `${SESSION_COOKIE}=${signed('nope')}`)), null);
	assert.equal(await getSession(ctx(d, `${SESSION_COOKIE}=tok123`)), null);
	assert.equal(await getSession(ctx(d, 'other=1')), null);
	assert.equal(await getSession(ctx(d, `${SESSION_COOKIE}=${signed('tok123')}`, '')), null);
	assert.equal(d.queries(), 1, 'only the well-signed unknown token reaches D1');
	const e = db(); seed(e, { expiresAt: new Date(Date.now() - 1000).toISOString() });
	assert.equal(await getSession(ctx(e, `${SESSION_COOKIE}=${signed('tok123')}`)), null);
});

test('the cookie name matches better-auth with useSecureCookies and the sportstrata prefix', async () => {
	const { SESSION_COOKIE } = await load();
	const inst = fs.readFileSync(path.join(ROOT, 'functions/api/auth/_instance.js'), 'utf8');
	assert.match(inst, /useSecureCookies: true/);
	assert.match(inst, /cookiePrefix: 'sportstrata'/);
	assert.match(inst, /cookieCache: \{ enabled: false \}/, 'the reader ignores the cookie cache');
	assert.equal(SESSION_COOKIE, '__Secure-sportstrata.session_token');
});

test('the refresh window mirrors expiresIn and updateAge in _instance.js', async () => {
	const { shouldRefresh, SESSION_EXPIRES_IN_S, SESSION_UPDATE_AGE_S } = await load();
	const inst = fs.readFileSync(path.join(ROOT, 'functions/api/auth/_instance.js'), 'utf8');
	assert.match(inst, /expiresIn: 60 \* 60 \* 24 \* 30/);
	assert.match(inst, /updateAge: 60 \* 60 \* 24 \* 7/);
	assert.equal(SESSION_EXPIRES_IN_S, 2592000);
	assert.equal(SESSION_UPDATE_AGE_S, 604800);
	const now = Date.now();
	assert.equal(shouldRefresh({ expiresAt: new Date(now + 30 * DAY).toISOString() }, now), false, 'brand new');
	assert.equal(shouldRefresh({ expiresAt: new Date(now + 24 * DAY).toISOString() }, now), false, '6 days old');
	assert.equal(shouldRefresh({ expiresAt: new Date(now + 23 * DAY).toISOString() }, now), true, '7 days old');
});

test('get-session with no session cookie never touches D1, and clears a stale hint', async () => {
	const { fastGetSession } = await load();
	const d = db();
	const plain = await fastGetSession(ctx(d, null));
	assert.equal(await plain.json(), null);
	assert.equal(plain.headers.get('set-cookie'), null);
	const stale = await fastGetSession(ctx(d, 'ss_signed_in=1'));
	assert.match(stale.headers.get('set-cookie'), /^ss_signed_in=; .*Max-Age=0/);
	assert.equal(d.queries(), 0);
});

test('get-session answers a valid session itself and hands the rest to better-auth', async () => {
	const { fastGetSession, SESSION_COOKIE } = await load();
	const d = db(); seed(d);
	const ok = await fastGetSession(ctx(d, `${SESSION_COOKIE}=${signed('tok123')}`));
	const body = await ok.json();
	assert.equal(body.user.id, 'u1');
	assert.match(ok.headers.get('set-cookie'), /^ss_signed_in=1; .*Secure; SameSite=Lax/);
	assert.ok(!/HttpOnly/i.test(ok.headers.get('set-cookie')), 'the client must be able to read the hint');
	assert.equal(await fastGetSession(ctx(d, `${SESSION_COOKIE}=${signed('nope')}`)), null, 'better-auth expires the bad cookie');
	assert.equal(await fastGetSession(ctx(d, `${SESSION_COOKIE}=${signed('tok123')}; __Secure-sportstrata.dont_remember=x`)), null);
	const old = db(); seed(old, { expiresAt: new Date(Date.now() + 20 * DAY).toISOString() });
	assert.equal(await fastGetSession(ctx(old, `${SESSION_COOKIE}=${signed('tok123')}`)), null, 'due for refresh');
});

test('a better-auth response that sets or clears the session cookie sets or clears the hint', async () => {
	const { withHint } = await load();
	const res = (cookie, body = '{}') => { const h = new Headers(); if (cookie) h.append('Set-Cookie', cookie); return new Response(body, { status: 200, headers: h }); };
	const hints = r => r.headers.getSetCookie().filter(c => c.startsWith('ss_signed_in'));
	assert.deepEqual(hints(await withHint(res('__Secure-sportstrata.session_token=abc.sig; Path=/; HttpOnly'), false)).length, 1);
	assert.match(hints(await withHint(res('__Secure-sportstrata.session_token=abc.sig; Path=/'), false))[0], /=1;/);
	assert.match(hints(await withHint(res('__Secure-sportstrata.session_token=; Max-Age=0; Path=/'), false))[0], /Max-Age=0/);
	assert.equal(hints(await withHint(res('other=1'), false)).length, 0);
	assert.match(hints(await withHint(res(null, 'null'), true))[0], /Max-Age=0/, 'get-session null clears');
	assert.match(hints(await withHint(res(null, '{"user":{"id":"u1"}}'), true))[0], /=1;/);
	const original = await withHint(res('__Secure-sportstrata.session_token=abc.sig; Path=/'), false);
	assert.ok(original.headers.getSetCookie().some(c => c.startsWith('__Secure-sportstrata.session_token=abc')), 'the session cookie itself survives');
});

test('every route that only reads the session uses the light reader, not better-auth', () => {
	const files = ['alertPrefs', 'draftHistory', 'follows', 'me', 'nflInsights', 'prefs', 'pushSubscribe', 'sleeperLink']
		.map(f => `functions/api/${f}.js`).concat(['functions/api/me/export.js', 'functions/_pickemSession.js']);
	for (const f of files) {
		const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
		assert.ok(!/buildAuth/.test(src), `${f} still builds better-auth`);
		assert.match(src, /getSession/, f);
	}
});

// ---- Client: js/auth.js asks the server only when a session might exist.
function boot({ cookie = '', probed = null, statuses = [200], body = null }) {
	const calls = [];
	const store = new Map(probed ? [['ss_auth_probed', probed]] : []);
	const node = () => ({ hidden: false, textContent: '', innerHTML: '', addEventListener() {}, querySelector: () => null,
		querySelectorAll: () => [], setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} } });
	const ctx = {
		console, URL, encodeURIComponent, TypeError, Date, setTimeout,
		Logger: { info() {}, debug() {}, warn() {}, error() {} }, AppState: {}, _escHtml: x => x,
		localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
		navigator: {},
		document: { cookie, readyState: 'loading', addEventListener() {}, body: node(), getElementById: node, querySelector: () => null, querySelectorAll: () => [] },
		location: { origin: 'https://x', pathname: '/', search: '', hash: '', href: '' },
		fetch: async (url) => { calls.push(url); const status = statuses[Math.min(calls.length - 1, statuses.length - 1)]; return { ok: status < 400, status, json: async () => body }; },
		addEventListener() {},
	};
	ctx.window = ctx;
	vm.createContext(ctx);
	vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/auth.js'), 'utf8'), ctx, { filename: 'auth.js' });
	return { ctx, calls, store };
}
const sessionCalls = calls => calls.filter(u => String(u).includes('/get-session')).length;

test('a returning signed-out reader makes no session request', async () => {
	const b = boot({ probed: '1' });
	await b.ctx.initAuth();
	assert.equal(sessionCalls(b.calls), 0);
	assert.equal(vm.runInContext("AuthState.status", b.ctx), 'signed-out');
});

test('a first visit probes once and remembers it; a hinted reader always asks', async () => {
	const first = boot({});
	await first.ctx.initAuth();
	assert.equal(sessionCalls(first.calls), 1);
	assert.equal(first.store.get('ss_auth_probed'), '1');
	const hinted = boot({ cookie: 'x=1; ss_signed_in=1', probed: '1', body: { user: { id: 'u1' } } });
	await hinted.ctx.initAuth();
	assert.equal(sessionCalls(hinted.calls), 1);
	assert.equal(vm.runInContext("AuthState.status", hinted.ctx), 'signed-in');
});

test('one server fault is retried before a reader is shown as signed out', async () => {
	const b = boot({ cookie: 'ss_signed_in=1', probed: '1', statuses: [503, 200], body: { user: { id: 'u1' } } });
	await b.ctx.initAuth();
	assert.equal(sessionCalls(b.calls), 2);
	assert.equal(vm.runInContext("AuthState.status", b.ctx), 'signed-in');
});
