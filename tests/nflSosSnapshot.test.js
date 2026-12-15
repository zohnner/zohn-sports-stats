// ============================================================
// NFL Strength of Schedule from a daily snapshot (D-266). /api/nflsos
// serves content/espn/nfl-sos.json when it is for the season asked for,
// and computes live otherwise; tools/espn-snapshots.cjs builds that file
// by running the same handler in Actions, where ESPN answers.
// Run: node --test tests/nflSosSnapshot.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SNAPSHOTS, shape } = require('../tools/espn-snapshots.cjs');

const ROOT = path.join(__dirname, '..');
const COMMITTED = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'espn', 'nfl-sos.json'), 'utf8'));
let sos;
test.before(async () => {
	sos = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', 'nflsos.js')).href);
});

// Any outbound fetch means the handler went live: count them, answer nothing.
function stubFetch() {
	const seen = [];
	const real = globalThis.fetch;
	globalThis.fetch = async (url) => { seen.push(String(url)); return new Response('', { status: 503 }); };
	return { seen, restore: () => { globalThis.fetch = real; } };
}

function assets(snapshot) {
	const asked = [];
	return {
		asked,
		fetch: async (url) => {
			asked.push(new URL(url).pathname);
			return snapshot ? new Response(JSON.stringify(snapshot)) : new Response('not found', { status: 404 });
		},
	};
}

const call = (url, env) => sos.onRequest({ request: new Request(url), env });
const thisSeason = COMMITTED.data.season;

test('the committed snapshot is a full table: 32 teams, 17 games each, a bye, no debug meta', () => {
	const d = COMMITTED.data;
	assert.equal(d.ok, true);
	assert.equal(d.teams.length, 32);
	assert.equal(d.defSeason, d.season - 1);
	for (const t of d.teams) {
		assert.equal(t.games, 17, t.team);
		assert.ok(t.bye >= 1 && t.bye <= 18, t.team);
		for (const pos of ['QB', 'RB', 'WR', 'TE', 'ALL']) assert.ok(t.full[pos].rank >= 1 && t.full[pos].rank <= 32, `${t.team} ${pos}`);
	}
	assert.equal('_meta' in d, false);
	assert.equal(COMMITTED.source, '/api/nflsos');
});

test('a snapshot for the season asked for is served with no outbound fetch', async () => {
	const net = stubFetch();
	try {
		const a = assets(COMMITTED);
		const res = await call(`https://sportstrata.cc/api/nflsos?season=${thisSeason}`, { ASSETS: a });
		const body = await res.json();
		assert.deepEqual(a.asked, ['/content/espn/nfl-sos.json']);
		assert.equal(net.seen.length, 0, 'no nflverse or ESPN request');
		assert.equal(body.ok, true);
		assert.equal(body.teams.length, 32);
		assert.equal(body.fetchedAt, COMMITTED.fetchedAt);
		assert.match(body.source, /snapshot/);
		assert.match(res.headers.get('cache-control'), /max-age=43200/);
	} finally { net.restore(); }
});

test('another season\'s snapshot is never served as this one: it goes live', async () => {
	const net = stubFetch();
	try {
		const res = await call(`https://sportstrata.cc/api/nflsos?season=${thisSeason + 1}`, { ASSETS: assets(COMMITTED) });
		const body = await res.json();
		assert.ok(net.seen.length > 0, 'computed live');
		assert.equal(body.ok, false);
		assert.equal(body.season, thisSeason + 1);
	} finally { net.restore(); }
});

test('debug, a missing file, a broken file or no ASSETS (Node, the snapshot job) all go live', async () => {
	const cases = [
		[`?season=${thisSeason}&debug=1`, { ASSETS: assets(COMMITTED) }],
		[`?season=${thisSeason}`, { ASSETS: assets(null) }],
		[`?season=${thisSeason}`, { ASSETS: { fetch: async () => new Response('{not json') } }],
		[`?season=${thisSeason}`, { ASSETS: assets({ data: { ...COMMITTED.data, ok: false } }) }],
		[`?season=${thisSeason}`, {}],
	];
	for (const [q, env] of cases) {
		const net = stubFetch();
		try {
			const body = await (await call(`https://sportstrata.cc/api/nflsos${q}`, env)).json();
			assert.ok(net.seen.length > 0, q);
			assert.equal(body.ok, false, q);
		} finally { net.restore(); }
	}
});

test('the job refuses a partial table, keeping yesterday\'s file', () => {
	const spec = SNAPSHOTS['nfl-sos'];
	const d = COMMITTED.data;
	assert.match(shape(spec, { ok: false, reason: 'no schedule for season' }).error, /no schedule/);
	assert.match(shape(spec, { ...d, teams: d.teams.slice(0, 30) }).error, /only 30 teams/);
	const noGames = d.teams.map((t, i) => (i === 3 ? { ...t, games: 0 } : t));
	assert.match(shape(spec, { ...d, teams: noGames }).error, new RegExp(d.teams[3].team));
	const ok = shape(spec, { ...d, _meta: { defUsedUrl: 'x' } });
	assert.equal(ok.error, undefined);
	assert.equal('_meta' in ok.data, false, 'debug meta is never committed');
});

test('the client caches only a real table, so a cached failure cannot outlive the fix', () => {
	const src = fs.readFileSync(path.join(ROOT, 'js', 'sos.js'), 'utf8');
	assert.match(src, /data && data\.ok\) ApiCache\.set\('nflsos'/);
	assert.match(src, /cached && cached\.ok\) data = cached/);
});
