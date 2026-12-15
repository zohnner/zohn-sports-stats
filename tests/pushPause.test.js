// D-260: game-start alerts are paused. The account page must say so, the
// first-follow nudge must stay quiet, and the sender must have no cron.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const auth = fs.readFileSync(path.join(root, 'js/auth.js'), 'utf8');
const toml = fs.readFileSync(path.join(root, 'worker/wrangler-push.toml'), 'utf8');
const pausedInClient = /function _pushAlertsPaused\(\) \{ return true; \}/.test(auth);
const cronLine = toml.match(/^crons\s*=\s*\[(.*)\]/m);
const cronOn = !!(cronLine && cronLine[1].trim());

test('client pause flag and worker cron agree', () => {
    assert.strictEqual(pausedInClient, !cronOn,
        'turning the cron back on and saying "paused" (or the reverse) must ship together');
});

test('the nudge returns early while paused', () => {
    const fn = auth.slice(auth.indexOf('async function _maybeNudgePushAlerts'));
    assert.match(fn.split('\n')[1], /_pushAlertsPaused\(\)/);
});

test('the account toggle carries the paused notice', () => {
    assert.match(auth, /_pushAlertsPaused\(\) \? '<p class="auth-sheet-note" id="authPushPaused">/);
});
