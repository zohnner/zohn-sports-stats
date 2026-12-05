// The NFL team page shifted 0.17-0.20 when it rendered: the loading skeleton
// sat in a classless #playersGrid and the render switched it to the flex
// .player-detail-container, which Chrome counted as the whole grid moving.
// The skeleton now lives in the same container the page renders into.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'nfl.js'), 'utf8');
function fn(name) {
    const start = SRC.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} not found`);
    return SRC.slice(start, SRC.indexOf('\n}\n', start) + 2);
}

test('the team page skeleton uses the class the rendered page keeps', () => {
    const show = fn('showNFLTeamDetail');
    const render = fn('_renderNFLTeamDetail');
    const cls = s => (s.match(/grid\.className = '([^']*)'/) || [])[1];
    assert.equal(cls(render), 'player-detail-container');
    assert.equal(cls(show), cls(render), 'skeleton and page share one container class');
    assert.ok(show.indexOf("grid.className = 'player-detail-container'") < show.indexOf('skeleton-card'));
});
