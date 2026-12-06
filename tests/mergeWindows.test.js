const test = require('node:test');
const assert = require('node:assert/strict');
const { espnGames, mlbGames, windowVerdict, readWindow } = require('../tools/merge/windows.cjs');

const NOW = Date.parse('2026-12-07T23:00:00Z');
const ev = (state, date, shortName = 'KC @ BUF') => ({ shortName, date, status: { type: { state } } });

test('ESPN and MLB payloads parse to games', () => {
    assert.deepEqual(espnGames({ events: [ev('in', '2026-12-07T22:00Z')] }, 'nfl'),
        [{ sport: 'nfl', name: 'KC @ BUF', state: 'in', start: Date.parse('2026-12-07T22:00Z') }]);
    const mlb = { dates: [{ games: [{ gameDate: '2026-10-01T23:05:00Z', status: { abstractGameState: 'Live' },
        teams: { away: { team: { name: 'A' } }, home: { team: { name: 'B' } } } }] }] };
    assert.equal(mlbGames(mlb)[0].state, 'in');
});

test('a live game or one starting within the lead time blocks; later or finished games do not', () => {
    assert.equal(windowVerdict([{ sport: 'nfl', name: 'x', state: 'in', start: NOW - 3600e3 }], NOW, 60).blocked, true);
    assert.equal(windowVerdict([{ sport: 'nba', name: 'x', state: 'pre', start: NOW + 30 * 60e3 }], NOW, 60).blocked, true);
    assert.equal(windowVerdict([{ sport: 'nba', name: 'x', state: 'pre', start: NOW + 3 * 3600e3 }], NOW, 60).blocked, false);
    assert.equal(windowVerdict([{ sport: 'nba', name: 'x', state: 'post', start: NOW - 3600e3 }], NOW, 60).blocked, false);
});

test('planted fault: an unreadable scoreboard blocks a site merge', async () => {
    const fetchJson = async url => { if (url.includes('/basketball/nba/')) throw new Error('503'); return { events: [], dates: [] }; };
    const v = await readWindow(fetchJson, NOW, 60);
    assert.equal(v.blocked, true);
    assert.match(v.reason, /nba/);
});

test('all scoreboards empty means no window', async () => {
    const v = await readWindow(async () => ({ events: [], dates: [] }), NOW, 60);
    assert.deepEqual(v, { blocked: false, reason: 'no game live or starting within 60 minutes' });
});

test('planted fault: an ESPN payload without events blocks instead of reading as no games', async () => {
    const v = await readWindow(async url => (url.includes('/football/nfl/') ? {} : { events: [], dates: [] }), NOW, 60);
    assert.equal(v.blocked, true);
    assert.match(v.reason, /nfl/);
});

test('a null body blocks without a TypeError', async () => {
    const v = await readWindow(async url => (url.includes('statsapi') ? null : { events: [] }), NOW, 60);
    assert.equal(v.blocked, true);
    assert.match(v.reason, /mlb/);
});

test('a game in an unknown state, or pre with no start time, blocks', () => {
    assert.equal(windowVerdict([{ sport: 'nba', name: 'x', state: undefined, start: NOW - 3600e3 }], NOW, 60).blocked, true);
    assert.equal(windowVerdict([{ sport: 'nba', name: 'x', state: 'pre', start: NaN }], NOW, 60).blocked, true);
});
