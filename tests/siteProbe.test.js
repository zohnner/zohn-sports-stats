// D-257: the site probe counts 1102s, 5xx and timeouts, and opens one
// incident issue, reminds at most every 6 hours, and closes on recovery.
// Run: node --test tests/siteProbe.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const probe = require('../tools/probe/site-probe.cjs');
const { decide, REMIND_MS } = require('../tools/probe/incident.cjs');

test('1102, other 5xx, timeouts and wrong statuses count; expected 401s do not', () => {
	assert.equal(probe.classify({ status: 503, body: 'error code: 1102' }, 200), '1102 CPU limit');
	assert.equal(probe.classify({ status: 502, body: '' }, 200), 'HTTP 502');
	assert.equal(probe.classify({ error: 'timeout' }, 200), 'timeout');
	assert.equal(probe.classify({ status: 404, body: '' }, 200), 'HTTP 404, expected 200');
	assert.equal(probe.classify({ status: 401, body: '{"error":"not_signed_in"}' }, 401), null);
	assert.equal(probe.classify({ status: 200, body: '' }, 200), null);
});

test('a run reports per route and fails only past the threshold', async () => {
	let me = 0;
	const fetchImpl = async (url) => {
		const p = new URL(url).pathname;
		if (p === "/api/me" && me++ % 2 === 0) return { status: 503, text: async () => "error code: 1102" };
		if (p === "/api/me") return { status: 401, text: async () => "{}" };
		return { status: p === '/api/leagues' ? 401 : 200, text: async () => '' };
	};
	const r = await probe.probe('https://x', { fetchImpl, sleep: async () => {} });
	assert.equal(r.asked, probe.ROUTES.length * probe.REPEAT);
	assert.equal(r.byRoute['/api/me'].asked, probe.REPEAT);
	assert.ok(r.byRoute['/api/me'].failed >= 1);
	assert.equal(r.failing, r.share > probe.FAIL_SHARE);
	const healthy = await probe.probe('https://x', { fetchImpl: async (u) => ({ status: /\/api\/(me|leagues)$/.test(u) ? 401 : 200, text: async () => '' }), sleep: async () => {} });
	assert.equal(healthy.failed, 0);
	assert.equal(healthy.failing, false);
});

test('a probe run stays far inside the free plan request budget', () => {
	const perRun = probe.ROUTES.length * probe.REPEAT;
	assert.ok(perRun * 48 < 2000, `${perRun * 48} requests a day`);
	const wf = fs.readFileSync(path.join(__dirname, '..', '.github/workflows/site-probe.yml'), 'utf8');
	assert.match(wf, /% 30 \)\) -lt 10/, 'every third heat run');
	assert.ok(!/^\s*schedule:/m.test(wf), 'no GitHub schedule (D-222)');
	assert.ok(!/pull_request/.test(wf), 'never runs PR code with an issues token');
});

test('one incident: open, remind after 6 hours, close on recovery', () => {
	const failing = { failing: true }, ok = { failing: false };
	const now = Date.parse('2026-12-15T12:00:00Z');
	assert.deepEqual(decide(failing, null, now), { action: 'open' });
	assert.deepEqual(decide(failing, { number: 7, lastActivityAt: new Date(now - REMIND_MS + 60000).toISOString() }, now), { action: 'none' });
	assert.deepEqual(decide(failing, { number: 7, lastActivityAt: new Date(now - REMIND_MS).toISOString() }, now), { action: 'comment', number: 7 });
	assert.deepEqual(decide(ok, { number: 7, lastActivityAt: new Date(now).toISOString() }, now), { action: 'close', number: 7 });
	assert.deepEqual(decide(ok, null, now), { action: 'none' });
});

test('the alert names the failing routes and mentions the owner only while failing', () => {
	const report = { failing: true, failed: 3, asked: 32, share: 3 / 32, checkedAt: 't', base: 'https://x',
		byRoute: { '/': { asked: 4, failed: 0, reasons: {} }, '/api/me': { asked: 4, failed: 3, reasons: { '1102 CPU limit': 3 } } } };
	const md = probe.markdown(report, 'zohnner');
	assert.match(md, /^@zohnner \*\*3 of 32\*\*/);
	assert.match(md, /`\/api\/me` \| 3 of 4 \| 1102 CPU limit ×3/);
	assert.ok(!md.includes('| `/` |'));
	assert.ok(!probe.markdown({ ...report, failing: false }, null).includes('@'));
});
