// ============================================================
// Basketball game pages (functions/_bballGame.js): head text and snapshot
// from an ESPN /summary body. The failure modes are covered with every other
// edge template in tests/espnSource.test.js.
// Run: node --test tests/bballGamePage.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'functions', '_bballGame.js'), 'utf8')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '');
const ctx = { Date, JSON };
vm.createContext(ctx);
vm.runInContext(`${SRC}\n;globalThis.__head = bballGameHead;`, ctx);
const head = (...a) => JSON.parse(JSON.stringify(ctx.__head(...a)));

const summary = (state, { shortDetail = '', away = '', home = '', venue = 'Little Caesars Arena' } = {}) => ({
    header: { competitions: [{
        date: '2026-12-31T00:00Z',
        status: { type: { state, shortDetail } },
        competitors: [
            { homeAway: 'home', score: home, team: { displayName: 'Detroit Pistons' } },
            { homeAway: 'away', score: away, team: { displayName: 'New Orleans Pelicans' } },
        ],
    }] },
    gameInfo: { venue: { fullName: venue } },
});

test('final: matchup, final score and the Eastern date in the title', () => {
    const h = head('nba', '401810207', summary('post', { away: '108', home: '112' }));
    assert.equal(h.title, 'New Orleans Pelicans @ Detroit Pistons — Final 108–112 · Dec 30, 2026 | SportStrata');
    assert.equal(h.canonical, 'https://sportstrata.cc/nba/game/401810207');
    assert.equal(h.jsonld.sport, 'Basketball');
    assert.equal(h.jsonld.eventStatus, undefined, 'a finished game is not "scheduled"');
    assert.match(h.desc, /^NBA: New Orleans Pelicans at Detroit Pistons on Dec 30, 2026 at Little Caesars Arena\./);
});

test('live: the score and the clock; scheduled: the start time', () => {
    assert.match(head('ncaab', '1', summary('in', { away: '51', home: '81', shortDetail: '2nd - 4:10' })).title, /— 51–81, 2nd - 4:10 ·/);
    const pre = head('wnba', '2', summary('pre', { shortDetail: '12/30 - 7:00 PM EST' }));
    assert.match(pre.title, /— 12\/30 - 7:00 PM EST ·/);
    assert.equal(pre.jsonld.eventStatus, 'https://schema.org/EventScheduled');
    assert.match(pre.desc, /^WNBA: /);
});

test('team names are escaped in the snapshot; an unknown sport or empty body is null', () => {
    const body = summary('post', { away: '1', home: '2' });
    body.header.competitions[0].competitors[1].team.displayName = '<b>Evil</b>';
    assert.match(head('nba', '3', body).snapshot, /&lt;b&gt;Evil&lt;\/b&gt; @ Detroit Pistons/);
    assert.equal(ctx.__head('nhl', '3', body), null);
    assert.equal(ctx.__head('nba', '3', {}), null);
});
