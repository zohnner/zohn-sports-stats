// Client confidence-assignment tests (PR #406 round-2 review, item 3).
// js/pickemLeagues.js is a classic browser script; load it in a vm with
// minimal stubs and exercise the pure assignment function.
// Run: node --test tests/pickemClient.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'pickemLeagues.js'), 'utf8');
const sandbox = { console, window: {}, document: { getElementById: () => null } };
vm.createContext(sandbox);
vm.runInContext(source + '\n;globalThis.__plAssignConfidence = _plAssignConfidence; globalThis.__plSyncText = _plSyncText;', sandbox);
const assign = sandbox.__plAssignConfidence;

const game = (id, locked, kickoffAt) => ({ id, locked, kickoffAt });

test('item 3: saved Thursday pick at confidence 1 stays 1 after kickoff', () => {
	// Review repro: 16 games, only SF at LAC picked at confidence 1, then it
	// locks. Reload must show 1 (not 16) and the open games get 2..16, so
	// saving the rest cannot hit confidence_already_locked.
	const games = [game('thu', true, 1000)];
	for (let i = 0; i < 15; i += 1) games.push(game(`s${i}`, false, 2000 + i));
	const assigned = assign(games, [{ gameId: 'thu', selection: 'away', confidence: 1 }]);
	assert.equal(assigned.thu, 1);
	const openValues = games.slice(1).map((g) => assigned[g.id]).sort((a, b) => a - b);
	assert.deepEqual(openValues, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
});

test('item 3: missed locked game costs the lowest available value', () => {
	const games = [game('thu', true, 1000), game('fri', true, 1500)];
	for (let i = 0; i < 14; i += 1) games.push(game(`s${i}`, false, 2000 + i));
	// Thursday picked at 16; Friday missed -> spends 1; open games get 2..15.
	const assigned = assign(games, [{ gameId: 'thu', selection: 'home', confidence: 16 }]);
	assert.equal(assigned.thu, 16);
	assert.equal(assigned.fri, 1);
	const openValues = games.slice(2).map((g) => assigned[g.id]).sort((a, b) => a - b);
	assert.deepEqual(openValues, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
});

test('item 3: stored open values keep their relative order', () => {
	const games = [game('a', false, 1000), game('b', false, 2000), game('c', false, 3000)];
	const assigned = assign(games, [
		{ gameId: 'a', selection: 'home', confidence: 1 },
		{ gameId: 'b', selection: 'home', confidence: 3 },
	]);
	assert.equal(assigned.b, 3);
	assert.equal(assigned.c, 2);
	assert.equal(assigned.a, 1);
});

test('round-3 item 6: sync text carries the date and flags staleness', () => {
    const syncText = sandbox.__plSyncText;
    const now = Date.UTC(2026, 11, 14, 12, 0);
    assert.equal(syncText(null, now).stale, true);
    const fresh = syncText(now - 30 * 60e3, now);
    assert.equal(fresh.stale, false);
    assert.match(fresh.text, /^checked /);
    assert.match(fresh.text, /\d/, 'includes a date, not just a time');
    assert.equal(syncText(now - 4 * 3600e3, now).stale, true);
});

test('round-3 items 7-9: tiebreaker/team sizing, locked arrows dimmed', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'pickemLeagues.css'), 'utf8');
    assert.match(css, /\.pl-tiebreaker-input \{[^}]*min-height: 44px/);
    assert.match(css, /\.pl-game-row \.pk-team \{ min-width: 44px; \}/);
    assert.match(css, /\.pk-conf-arrows button:disabled \{[^}]*opacity: 0\.35/);
    assert.match(source, /pl-tiebreaker-input/, 'input carries the styled class');
    assert.match(source, /atEdge \? -delta : delta/, 'focus moves to the other arrow at the edge');
});
