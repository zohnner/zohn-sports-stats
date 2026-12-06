#!/usr/bin/env node
// Asset version (D-238). index.html loads every css/js file as `<path>?v=<N>`,
// where N is the number in sw.js CACHE_NAME. Cloudflare keeps /css and /js at
// the edge for 4h, and plain paths meant every deploy served old files until
// someone purged the zone (#319 and #322 both shipped that way, 2026-12-02).
// A new URL per version is a cache miss at the edge, so a bump is the purge.
//
//   node tools/asset-version.cjs          check index.html matches sw.js (exit 1 if not)
//   node tools/asset-version.cjs --bump   raise CACHE_NAME by one and rewrite every ?v=
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ASSET_TAG = /\b(href|src)="((?:css|js)\/[^"?]+\.(?:css|js))(\?v=([^"]*))?"/g;
const CACHE_RE = /const CACHE_NAME\s*=\s*'sportstrata-v(\d+)'/;

function swVersion(sw) {
    const m = sw.match(CACHE_RE);
    return m ? m[1] : null;
}

function assetVersionProblems(html, sw) {
    const v = swVersion(sw);
    if (!v) return ['sw.js has no CACHE_NAME of the form sportstrata-v<N>'];
    const out = [];
    let count = 0;
    for (const m of html.matchAll(ASSET_TAG)) {
        count++;
        if (!m[3]) out.push(`${m[2]} has no ?v=${v}`);
        else if (m[4] !== v) out.push(`${m[2]} is ?v=${m[4]}, sw.js is v${v}`);
    }
    if (!count) out.push('index.html references no css/js files');
    return out;
}

function setVersion(html, sw, n) {
    const v = swVersion(sw);
    if (!v) throw new Error('sw.js has no CACHE_NAME of the form sportstrata-v<N>');
    const next = String(n);
    return {
        version: next,
        sw: sw.replace(CACHE_RE, m => m.replace(`v${v}'`, `v${next}'`)),
        html: html.replace(ASSET_TAG, (_, attr, file) => `${attr}="${file}?v=${next}"`),
    };
}

function bump(html, sw) {
    const v = swVersion(sw);
    if (!v) throw new Error('sw.js has no CACHE_NAME of the form sportstrata-v<N>');
    return setVersion(html, sw, Number(v) + 1);
}

module.exports = { assetVersionProblems, bump, setVersion, swVersion };

if (require.main === module) {
    const htmlPath = path.join(ROOT, 'index.html');
    const swPath = path.join(ROOT, 'sw.js');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const sw = fs.readFileSync(swPath, 'utf8');
    if (process.argv.includes('--bump')) {
        const r = bump(html, sw);
        fs.writeFileSync(swPath, r.sw);
        fs.writeFileSync(htmlPath, r.html);
        console.log(`sw.js and index.html now at v${r.version}`);
    } else {
        const p = assetVersionProblems(html, sw);
        p.forEach(x => console.log('❌ ' + x));
        if (!p.length) console.log(`✅ every index.html asset is ?v=${swVersion(sw)}`);
        process.exitCode = p.length ? 1 : 0;
    }
}
