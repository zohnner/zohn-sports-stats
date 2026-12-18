// ============================================================
// NFL QB cadence ("At the line") — schema, sourcing rules, index + launch gate,
// approve, the QB-page card and the crawlable page line.
// Run: node --test tests/cadence.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const core = require('../tools/cadence/cadence-core.cjs');
const { main } = require('../tools/cadence/build-index.cjs');
const { approve } = require('../tools/cadence/approve.cjs');

const ROOT = path.join(__dirname, '..');
const sighting = (over = {}) => ({
    call: 'Blue 42', callType: 'snap-word', date: '2026-11-02', week: 9, team: 'KC', opponent: 'BUF',
    sourceUrl: 'https://www.youtube.com/watch?v=abc', sourceKind: 'team-video', sourceLabel: 'Chiefs mic\'d up, Wk 9',
    timestamp: 61.5, heardBy: 'claude', confidence: 'high', checked: '2026-11-04', ...over,
});
const file = (over = {}) => ({ name: 'Test Quarterback', approved: null, sightings: [sighting()], ...over });
const quiet = (fn) => { const e = console.error, l = console.log; console.error = console.log = () => {}; try { return fn(); } finally { console.error = e; console.log = l; } };

test('a complete file validates, filename must be the name slug', () => {
    assert.deepEqual(core.validateFile(file(), 'test-quarterback.json'), []);
    assert.ok(core.validateFile(file(), 'mahomes.json').some(m => m.includes('filename')));
});

test('every sighting needs a source, a date, a type and who heard it', () => {
    for (const k of ['sourceUrl', 'date', 'callType', 'heardBy', 'confidence', 'checked', 'sourceLabel', 'call']) {
        const s = sighting(); delete s[k];
        assert.ok(core.validateFile(file({ sightings: [s] })).some(m => m.includes(k)), k);
    }
    assert.ok(core.validateFile(file({ sightings: [sighting({ sourceUrl: 'http://x.com/a' })] })).some(m => m.includes('https')));
    assert.ok(core.validateFile(file({ sightings: [sighting({ team: 'XXX' })] })).some(m => m.includes('team')));
    assert.ok(core.validateFile(file({ sightings: [] })).some(m => m.includes('non-empty')));
});

test('high confidence needs someone to have heard it; fan tips never start high', () => {
    assert.ok(core.validateFile(file({ sightings: [sighting({ heardBy: 'publication' })] })).some(m => m.includes('heard the clip')));
    assert.ok(core.validateFile(file({ sightings: [sighting({ sourceKind: 'fan-tip' })] })).some(m => m.includes('fan tip')));
    assert.deepEqual(core.validateFile(file({ sightings: [sighting({ heardBy: 'publication', confidence: 'medium', sourceKind: 'article' })] })), []);
});

test('a meaning is never guessed: it needs its own source', () => {
    assert.ok(core.validateFile(file({ sightings: [sighting({ meaning: 'Hard count' })] })).some(m => m.includes('meaningSource')));
    assert.deepEqual(core.validateFile(file({ sightings: [sighting({ meaning: 'Hard count', meaningSource: 'https://example.com/a' })] })), []);
});

test('seasonOf: September starts a season, January belongs to the one before', () => {
    assert.equal(core.seasonOf('2026-09-10'), 2026);
    assert.equal(core.seasonOf('2027-01-10'), 2026);
    assert.ok(core.validateFile(file({ sightings: [sighting({ season: 2027 })] })).some(m => m.includes('season')));
});

test('buildCalls merges one call across punctuation, counts by season, keeps the latest source', () => {
    const calls = core.buildCalls(file({ sightings: [
        sighting({ call: 'Blue 42!', date: '2025-10-05', week: 5 }),
        sighting({ call: 'blue 42', date: '2026-11-02', week: 9 }),
        sighting({ call: 'Blue 42', date: '2026-11-16', week: 11, opponent: 'DEN', confidence: 'medium', heardBy: 'publication', sourceKind: 'article' }),
        sighting({ call: 'Omaha', date: '2026-11-16', confidence: 'low' }),
    ] }));
    assert.equal(calls.length, 1, 'low rows stay out');
    const c = calls[0];
    assert.deepEqual(c.seasons, { 2025: 1, 2026: 2 });
    assert.equal(c.first, '2025-10-05');
    assert.equal(c.last.date, '2026-11-16');
    assert.equal(c.last.opponent, 'DEN');
    assert.equal(c.confidence, 'high', 'best confidence wins');
});

test('a call a source says was dropped is marked retired', () => {
    const calls = core.buildCalls(file({ retired: [{ call: 'blue 42', sourceUrl: 'https://example.com/x', date: '2026-12-01' }] }));
    assert.equal(calls[0].retired, true);
});

test('index: approved files only; live needs LIVE_MIN_QBS with a high call this season', () => {
    const qbs = Array.from({ length: core.LIVE_MIN_QBS }, (_, i) => file({ name: `QB ${i}`, approved: { date: '2026-12-01' } }));
    const pending = file({ name: 'Pending Guy' });
    let idx = core.buildIndex([...qbs, pending], 2026);
    assert.equal(idx.live, true);
    assert.equal(Object.keys(idx.players).length, core.LIVE_MIN_QBS);
    assert.ok(!idx.players['pending guy']);
    idx = core.buildIndex(qbs.slice(1), 2026);
    assert.equal(idx.live, false);
    idx = core.buildIndex(qbs, 2027);
    assert.equal(idx.live, false, 'last season\'s calls do not keep the card live');
});

test('build-index --check catches a stale index; approve refuses a file with nothing to show', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-'));
    fs.writeFileSync(path.join(dir, 'test-quarterback.json'), JSON.stringify(file()));
    assert.equal(quiet(() => main(['--dir', dir, '--check', '--today', '2026-12-18'])), 2);
    assert.equal(quiet(() => main(['--dir', dir, '--today', '2026-12-18'])), 0);
    assert.equal(quiet(() => main(['--dir', dir, '--check', '--today', '2026-12-18'])), 0);
    fs.writeFileSync(path.join(dir, 'lead-only.json'), JSON.stringify(file({ name: 'Lead Only', sightings: [sighting({ confidence: 'low' })] })));
    assert.equal(quiet(() => approve(dir, 'lead-only', '2026-12-18')), 2);
    assert.equal(quiet(() => approve(dir, 'test-quarterback', '2026-12-18')), 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'test-quarterback.json'), 'utf8')).approved.date, '2026-12-18');
});

test('committed cadence files are valid and sourced', () => {
    const { loadCadence } = require('../tools/cadence/build-index.cjs');
    const { files, problems } = loadCadence();
    assert.deepEqual(problems, []);
    assert.ok(files.length > 0);
});

// The QB-page card, run on its own source from js/nfl.js.
function cardFn() {
    const src = fs.readFileSync(path.join(ROOT, 'js', 'nfl.js'), 'utf8');
    const pick = (name) => { const i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); return src.slice(i, src.indexOf('\n}\n', i) + 2); };
    const types = src.slice(src.indexOf('const _NFL_CADENCE_TYPE'), src.indexOf('};', src.indexOf('const _NFL_CADENCE_TYPE')) + 2);
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'config.js'), 'utf8').match(/function _escHtml\([\s\S]*?\n}\n/)[0], ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'detailFrame.js'), 'utf8').match(/function detailSection\([\s\S]*?\n}\n/)[0], ctx);
    vm.runInContext(types + pick('_nflCadenceCardHtml') + ';this.card=_nflCadenceCardHtml;', ctx);
    return ctx.card;
}

test('card: current go-to call leads, past calls say their season, every call links its source', () => {
    const card = cardFn();
    const entry = core.buildIndex([file({ approved: { date: '2026-12-01' }, sightings: [
        sighting({ call: 'Kershaw', callType: 'audible', date: '2017-09-18', week: undefined, opponent: 'NYG', confidence: 'medium', heardBy: 'publication', sourceKind: 'article', sourceUrl: 'https://example.com/k', sourceLabel: 'NBC Sports' }),
        sighting(), sighting({ date: '2026-11-09', week: 10 }),
    ] })], 2026).players['test quarterback'];
    const html = card(entry, 2026);
    assert.ok(html.indexOf('Blue 42') < html.indexOf('Kershaw'), 'current call first');
    assert.match(html, /Last heard Wk 10 vs BUF \u00b7 2 times this season/);
    assert.match(html, /Last heard 2017 season \(vs NYG\)/);
    assert.match(html, /href="https:\/\/www\.youtube\.com\/watch\?v=abc&amp;t=61"/, 'YouTube link opens at the moment');
    assert.match(html, /Reported/, 'medium rows say they come from a report');
    assert.equal(card({ calls: [] }, 2026), '');
});

test('card escapes what it prints', () => {
    const card = cardFn();
    const html = card({ calls: [{ call: '<img src=x>', callType: 'snap-word', seasons: { 2026: 1 }, confidence: 'high',
        last: { date: '2026-11-02', sourceUrl: 'https://example.com/"onmouseover=x', sourceLabel: '<b>x</b>' } }] }, 2026);
    assert.ok(!html.includes('<img'));
    assert.ok(!html.includes('"onmouseover'));
    assert.ok(!html.includes('<b>x'));
});

async function edgePage(index) {
    const mod = await import(pathToFileURL(path.join(ROOT, 'functions', 'nfl', 'player', '[id]', '[[slug]].js')).href);
    const shell = '<html><head><title>x</title></head><body><div id="playersGrid" class="players-grid"></div></body></html>';
    const env = { ASSETS: { fetch: async (u) => String(u).includes('/content/nfl/cadence/index.json')
        ? new Response(JSON.stringify(index)) : new Response(shell) } };
    const saved = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ 4046: { full_name: 'Test Quarterback', position: 'QB', team: 'KC' } }));
    try {
        const res = await mod.onRequest({ request: new Request('https://sportstrata.cc/nfl/player/4046/test-quarterback'), env, params: { id: '4046' } });
        return res.text();
    } finally { globalThis.fetch = saved; }
}

test('crawlable player page prints the go-to call only when the index is live', async () => {
    const qbs = Array.from({ length: core.LIVE_MIN_QBS }, (_, i) => file({ name: i ? `QB ${i}` : 'Test Quarterback', approved: { date: '2026-12-01' } }));
    const live = core.buildIndex(qbs, 2026);
    assert.match(await edgePage(live), /At the line: Test Quarterback says \u201cBlue 42\u201d, last heard 2026-11-02/);
    assert.doesNotMatch(await edgePage({ ...live, live: false }), /At the line/);
    assert.match(await edgePage(null), /<h1>Test Quarterback<\/h1>/, 'a broken index never breaks the page');
});
