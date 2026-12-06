const test = require('node:test');
const assert = require('node:assert/strict');
const { parseQueue, ordered, next, rank, atRisk } = require('../tools/merge/queue.cjs');

const MD = `# Goals
<!-- queue:start -->
1. #116 build
2. #117 build after:#116
3. #148 build
4. #167 build deadline:2026-12-10
<!-- queue:end -->`;

test('the queue block parses; malformed lines are reported', () => {
    const { items, errors } = parseQueue(MD);
    assert.equal(items.length, 4);
    assert.deepEqual(errors, []);
    assert.deepEqual(items[1], { issue: 117, lane: 'build', after: 116, pos: 1 });
    assert.deepEqual(parseQueue('<!-- queue:start -->\n1. fix stuff\n<!-- queue:end -->').errors, ['line 1: "1. fix stuff"']);
    assert.deepEqual(parseQueue('no block').items, []);
});

test('planted fault: a deadline item within 7 days is picked first', () => {
    const { items } = parseQueue(MD);
    assert.equal(next(items, { lane: 'build', today: '2026-12-05', closed: new Set() }).issue, 167);
    assert.equal(next(items, { lane: 'build', today: '2026-11-20', closed: new Set() }).issue, 116);
});

test('after: waits for its issue; closed items are skipped', () => {
    const { items } = parseQueue(MD);
    const today = '2026-11-20';
    assert.equal(next(items, { lane: 'build', today, closed: new Set([116]) }).issue, 117);
    assert.equal(ordered(items, today).map(i => i.issue).join(), '116,117,148,167');
    assert.equal(rank(148, items, today), 2);
    assert.equal(rank(999, items, today), Infinity);
});

test('a deadline within 48h with no linked PR is at risk', () => {
    const { items } = parseQueue(MD);
    assert.deepEqual(atRisk(items, { today: '2026-12-09', closed: new Set(), linked: new Set() }).map(i => i.issue), [167]);
    assert.deepEqual(atRisk(items, { today: '2026-12-09', closed: new Set(), linked: new Set([167]) }), []);
    assert.deepEqual(atRisk(items, { today: '2026-12-01', closed: new Set(), linked: new Set() }), []);
});
