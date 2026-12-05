// Postgame trigger (tools/stories/primetime-final.cjs): which NFL games count
// as night finals, so the workflow opens a postgame-run issue for each.
// Run: node --test tests/postgameTrigger.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const p = require('../tools/stories/primetime-final.cjs');

const ev = (id, date, state, name = 'STATUS_FINAL') => ({
    id, date, status: { type: { state, name } },
    competitions: [{ competitors: [
        { homeAway: 'home', score: '24', team: { abbreviation: 'LAR' } },
        { homeAway: 'away', score: '21', team: { abbreviation: 'KC' } },
    ] }],
});
const NOW = Date.parse('2026-12-04T04:40:00Z');

test('a Thursday night final opens one issue, titled with the event id', () => {
    const g = p.nightFinals({ events: [ev('401873096', '2026-12-04T01:15Z', 'post')] }, NOW);
    assert.deepEqual(g.map(x => x.title), ['[postgame] KC at LAR · 401873096']);
    assert.equal(g[0].final, 'KC 21 - LAR 24');
});

test('planted fault: a game still in progress, a day game, or an old final opens nothing', () => {
    const sb = { events: [
        ev('1', '2026-12-04T01:15Z', 'in'),
        ev('2', '2026-12-03T18:00Z', 'post'),
        ev('3', '2026-12-03T21:25Z', 'post'),
        ev('4', '2026-11-27T01:20Z', 'post'),
        ev('5', '2026-12-04T01:15Z', 'post', 'STATUS_POSTPONED'),
    ] };
    assert.deepEqual(p.nightFinals(sb, NOW), []);
});

test('night means 7 PM Eastern, winter and summer time alike', () => {
    assert.equal(p.etHour('2026-12-04T01:15Z'), 20);
    assert.equal(p.etHour('2026-09-11T00:20Z'), 20);
    assert.equal(p.etHour('2026-12-03T21:25Z'), 16);
});

test('the workflow dedupes by event id and labels the issue the webhook listens for', () => {
    const wf = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'postgame-trigger.yml'), 'utf8');
    assert.match(wf, /--label postgame-run/);
    assert.match(wf, /in:title/);
    assert.match(wf, /--state all/);
});
