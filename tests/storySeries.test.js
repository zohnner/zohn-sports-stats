// D-242: named story series. Only the listed names validate, and a series
// replaces the season in the eyebrow (story page, lists, video frames).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../tools/stories/story-core.cjs');

const meta = o => ({ title: 't', dek: 'd', date: '2026-12-02', season: 2027, teams: ['MIL'], hero_stat: '1', ...o });

test('a series name shows in the eyebrow instead of the season, in every sport', () => {
    assert.equal(core.storyEyebrow(meta({ series: 'First Since' }), 'nba'), 'NBA · First Since');
    assert.equal(core.storyEyebrow(meta({ series: 'The Engine', week: 13 }), 'nfl'), 'NFL · The Engine');
    assert.equal(core.storyEyebrow(meta({}), 'nba'), 'NBA · 2026-27 Season', 'no series, no change');
    assert.equal(core.indexEntry('2026-12-02-x', meta({ series: 'Box Score Missed' }), 'nba').series, 'Box Score Missed');
    assert.equal('series' in core.indexEntry('2026-12-02-x', meta({}), 'nba'), false, 'index entries without a series are unchanged');
});

test('planted fault: a series not on the list is refused', () => {
    for (const s of core.SERIES) assert.deepEqual(core.validateMeta(meta({ series: s }), 'nba'), []);
    for (const bad of ['first since', 'Hot Take', 'First Since 2009']) assert.match(core.validateMeta(meta({ series: bad }), 'nba').join(' '), /series must be one of/, bad);
});

test('the playbook defines every series the checker accepts', () => {
    const pb = fs.readFileSync(path.join(__dirname, '..', 'tools', 'stories', 'PLAYBOOK.md'), 'utf8');
    for (const s of core.SERIES) assert.match(pb, new RegExp('\\| `' + s + '` \\|'), `${s} has a row in the Series table`);
});
