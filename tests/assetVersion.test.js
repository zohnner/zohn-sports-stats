// D-238: index.html loads css/js as `<path>?v=<sw.js version>` so a deploy is
// never served Cloudflare's 4h edge copy of the previous file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { assetVersionProblems, bump, swVersion } = require('../tools/asset-version.cjs');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

test('every index.html css/js reference carries the sw.js version', () => {
    assert.deepEqual(assetVersionProblems(html, sw), []);
});

test('planted fault: a missing or stale ?v= is reported', () => {
    const v = swVersion(sw);
    const stale = `<link href="css/main.css?v=${v - 1}"><script src="js/app.js?v=${v}"></script><script src="js/nba.js"></script>`;
    const p = assetVersionProblems(stale, sw);
    assert.equal(p.length, 2);
    assert.match(p[0], /css\/main\.css is \?v=/);
    assert.match(p[1], /js\/nba\.js has no \?v=/);
});

test('bump raises sw.js and every tag together', () => {
    const v = Number(swVersion(sw));
    const r = bump(html, sw);
    assert.equal(r.version, String(v + 1));
    assert.equal(swVersion(r.sw), String(v + 1));
    assert.deepEqual(assetVersionProblems(r.html, r.sw), []);
    assert.equal(r.html.replace(/\?v=\d+/g, ''), html.replace(/\?v=\d+/g, ''), 'bump changes only the versions');
});

test('sw.js precaches the versioned URL the page requests', () => {
    const requested = [];
    const ctx = {
        URL, Promise, console,
        self: { addEventListener: (type, fn) => { ctx[`on_${type}`] = fn; }, skipWaiting: () => {} },
        caches: { open: async () => ({ put: async () => {} }) },
        Request: function (url) { this.url = url; },
        fetch: async req => { requested.push(req.url); return { ok: true }; },
    };
    vm.createContext(ctx);
    vm.runInContext(sw, ctx);
    let done;
    ctx.on_install({ waitUntil: p => { done = p; } });
    return done.then(() => {
        const v = swVersion(sw);
        assert.ok(requested.includes(`/js/app.js?v=${v}`), 'app.js precached with its version');
        assert.ok(requested.includes(`/css/main.css?v=${v}`), 'main.css precached with its version');
        assert.ok(requested.includes('/index.html') && requested.includes('/manifest.json'), 'non-asset URLs unchanged');
        assert.ok(!requested.includes('/js/app.js'), 'no unversioned copy');
    });
});
