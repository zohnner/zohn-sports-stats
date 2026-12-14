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
vm.runInContext(source + '\n;globalThis.__plAssignConfidence = _plAssignConfidence;', sandbox);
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
