// ============================================================
// Sign-in must wait for the Turnstile token (D-249). A click before the check
// finished used to send an empty token, which the server always rejects with a
// 400, and every failure showed the same vague message.
// Run: node --test tests/signInCheck.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// Runs the real js/auth.js with a fake clock, so the timeouts cost nothing.
function load({ respond, turnstile = true } = {}) {
    let now = 0;
    const nodes = {};
    const node = id => (nodes[id] ??= {
        id, hidden: false, textContent: '', innerHTML: '', value: '',
        addEventListener() {}, focus() {}, querySelector: () => null, querySelectorAll: () => [],
        setAttribute() {}, classList: { add() {}, remove() {} },
    });
    const widget = { renders: 0, resets: 0 };
    const api = { render: (_el, opts) => { widget.renders++; widget.opts = opts; return 'w1'; }, reset: () => { widget.resets++; } };
    const calls = [];
    const ctx = {
        console, URL, encodeURIComponent, TypeError,
        Date: { now: () => now },
        setTimeout: (fn, ms) => { setImmediate(() => { now += ms; ctx.onTick?.(now); fn(); }); },
        Logger: { info() {}, debug() {}, warn() {}, error() {} },
        AppState: {}, _escHtml: x => x,
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        navigator: {},
        document: {
            readyState: 'loading', addEventListener() {}, activeElement: null, body: node('body'),
            getElementById: node, querySelector: () => node('loading'), querySelectorAll: () => [],
        },
        location: { origin: 'https://x', pathname: '/', search: '', hash: '', href: '' },
        fetch: async (url, opts) => { calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null }); return respond(url); },
        addEventListener() {},
    };
    ctx.window = ctx;
    if (turnstile) ctx.turnstile = api;
    vm.createContext(ctx);
    vm.runInContext(read('js/auth.js'), ctx, { filename: 'auth.js' });
    return { ctx, calls, widget, api, nodes, error: () => nodes.authSheetError?.textContent };
}
const reply = (status, data) => () => ({ ok: status < 400, status, json: async () => data });
const google = reply(200, { url: 'https://accounts.google.com/x' });

test('an early click waits for the token instead of sending an empty one', async () => {
    const a = load({ respond: google });
    a.ctx.openAuthSheet();
    a.ctx.onTick = t => { if (t === 3000) a.widget.opts.callback('tok'); };
    await a.ctx.signInWithGoogle();
    assert.equal(a.calls.length, 1);
    assert.equal(a.calls[0].body.turnstileToken, 'tok');
    assert.equal(a.ctx.location.href, 'https://accounts.google.com/x');
});

test('a Turnstile script that loads after the sheet opened still gets a widget', async () => {
    const a = load({ respond: google, turnstile: false });
    a.ctx.openAuthSheet();
    a.ctx.onTick = t => {
        if (t === 1000) a.ctx.turnstile = a.api;
        if (t === 2000) a.widget.opts.callback('late');
    };
    await a.ctx.signInWithMagicLink('a@b.co');
    assert.equal(a.widget.renders, 1);
    assert.equal(a.calls[0].body.turnstileToken, 'late');
});

test('a blocked script and a check that never passes say so, and send nothing', async () => {
    const blocked = load({ respond: google, turnstile: false });
    blocked.ctx.openAuthSheet();
    await blocked.ctx.signInWithGoogle();
    assert.match(blocked.error(), /couldn't load.*ad blocker/);

    const stuck = load({ respond: google });
    stuck.ctx.openAuthSheet();
    stuck.widget.opts['error-callback']('300030');
    await stuck.ctx.signInWithGoogle();
    assert.match(stuck.error(), /didn't finish \(code 300030\)/);
    assert.equal(blocked.calls.length + stuck.calls.length, 0);
});

test('a visible checkbox gets more time than the hidden check', async () => {
    const a = load({ respond: google });
    a.ctx.openAuthSheet();
    a.ctx.onTick = t => {
        if (t === 1000) a.widget.opts['before-interactive-callback']();
        if (t === 60_000) a.widget.opts.callback('ticked');
    };
    await a.ctx.signInWithGoogle();
    assert.equal(a.calls[0].body.turnstileToken, 'ticked');
});

test('closing the sheet cancels the attempt', async () => {
    const a = load({ respond: google });
    a.ctx.openAuthSheet();
    a.ctx.onTick = t => { if (t === 500) { a.ctx.closeAuthSheet(); a.widget.opts.callback('tok'); } };
    await a.ctx.signInWithGoogle();
    assert.equal(a.calls.length, 0);
    assert.equal(a.ctx.location.href, '');
});

test('a token is spent once; a failure starts a fresh check', async () => {
    const a = load({ respond: reply(400, { message: 'Turnstile verification failed' }) });
    a.ctx.openAuthSheet();
    a.widget.opts.callback('one');
    await a.ctx.signInWithGoogle();
    assert.equal(a.widget.resets, 1);
    assert.match(a.error(), /security check didn't go through/);
    a.ctx.onTick = () => a.widget.opts.callback('two');
    await a.ctx.signInWithGoogle();
    assert.deepEqual(a.calls.map(c => c.body.turnstileToken), ['one', 'two']);
});

test('the rate limit, a server fault and a dropped connection each get their own message', async () => {
    for (const [respond, want] of [
        [reply(429, {}), /Too many sign-in attempts/],
        [reply(500, {}), /on our end/],
        [() => { throw new TypeError('Failed to fetch'); }, /Check your connection/],
    ]) {
        const a = load({ respond });
        a.ctx.openAuthSheet();
        a.widget.opts.callback('tok');
        await a.ctx.signInWithMagicLink('a@b.co');
        assert.match(a.error(), want);
    }
});

test('the check container sits outside the part of the sheet that re-renders', () => {
    assert.match(read('index.html'), /id="authTurnstileContainer"/);
    assert.doesNotMatch(read('js/auth.js'), /id="authTurnstileContainer"/);
});

// --- Adding a passkey (D-250): it used to call a gated endpoint with no token and
// swallow the 400, so the button did nothing for anyone.
function loadPasskey(respond, create) {
    const a = load({ respond });
    a.ctx.atob = atob; a.ctx.btoa = btoa; a.ctx.Uint8Array = Uint8Array;
    a.ctx.PublicKeyCredential = function () {};
    a.ctx.navigator.credentials = { create };
    a.ctx.document.getElementById('authSheet').hidden = true;
    a.ctx.onTick = () => a.widget.opts.callback('tok');
    return a;
}
const buf = new Uint8Array([1]).buffer;
const credential = { id: 'x', rawId: buf, type: 'public-key', response: { attestationObject: buf, clientDataJSON: buf } };
const options = { challenge: 'AQ', user: { id: 'AQ', name: 'n' } };

test('adding a passkey sends the token, then saves the credential and closes the sheet', async () => {
    const a = loadPasskey(reply(200, options), async () => credential);
    await a.ctx.registerPasskey();
    assert.deepEqual(a.calls.map(c => c.url), [
        '/api/auth/passkey/generate-register-options?turnstileToken=tok',
        '/api/auth/passkey/verify-registration',
    ]);
    assert.equal(a.nodes.authSheet.hidden, true);
});

test('a failed passkey add says why', async () => {
    const named = name => async () => { throw Object.assign(new Error('x'), { name }); };
    for (const [respond, create, want] of [
        [reply(403, { code: 'SESSION_NOT_FRESH', message: 'Session is not fresh' }), null, /last 24 hours/],
        [reply(200, options), named('InvalidStateError'), /already has a passkey/],
        [reply(200, options), named('NotAllowedError'), /cancelled or timed out/],
    ]) {
        const a = loadPasskey(respond, create);
        await a.ctx.registerPasskey();
        assert.match(a.nodes.authSheetBody.innerHTML, want);
        assert.equal(a.nodes.authSheet.hidden, false);
    }
});

test('the account page lists passkeys, which are not rows in the account table', () => {
    assert.match(read('functions/api/me.js'), /UNION ALL SELECT 'passkey', createdAt FROM passkey WHERE userId/);
});
