#!/usr/bin/env node
// Upload a rendered or cut video to the R2 video studio through the admin API (D-225).
//
//   ADMIN_KEY=... node tools/videos/upload.cjs tools/videos/out/<id> [--site https://sportstrata.cc]
//
// The folder holds meta.json, video.mp4 and optionally poster.jpg. Needs no
// Cloudflare credentials: the key-gated API writes to the bucket.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./video-core.cjs');

const DEFAULT_SITE = 'https://sportstrata.cc';

function client(site, key, fetchImpl = fetch) {
    const base = `${site.replace(/\/+$/, '')}/api/admin/videos`;
    const call = async (p, init = {}) => {
        const res = await fetchImpl(base + p, { ...init, headers: { 'X-Admin-Key': key, ...(init.headers || {}) } });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${init.method || 'GET'} ${p}: ${res.status} ${body.error || ''} ${(body.problems || []).join('; ')}`.trim());
        return body;
    };
    return {
        list: () => call('').then(b => b.videos || []),
        putMeta: meta => call(`/${meta.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) }),
        putFile: (id, buf) => call(`/${id}/file`, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: buf }),
        putPoster: (id, buf) => call(`/${id}/poster`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: buf }),
    };
}

async function uploadDir(dir, api, { log = console.log } = {}) {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const errs = core.validateMeta(meta);
    if (errs.length) throw new Error(`${dir}/meta.json: ${errs.join('; ')}`);
    const video = fs.readFileSync(path.join(dir, 'video.mp4'));
    if (video.length > core.MAX_BYTES) throw new Error(`${meta.id}: video is ${(video.length / 1048576).toFixed(1)} MB, over the limit`);
    await api.putMeta(meta);
    await api.putFile(meta.id, video);
    const poster = path.join(dir, 'poster.jpg');
    if (fs.existsSync(poster)) await api.putPoster(meta.id, fs.readFileSync(poster));
    log(`uploaded ${meta.id} (${meta.kind}, ${meta.visibility}, ${(video.length / 1048576).toFixed(1)} MB)`);
    return meta;
}

function siteArg(args) {
    const i = args.indexOf('--site');
    return i >= 0 ? args[i + 1] : (process.env.SITE_URL || DEFAULT_SITE);
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const dir = args.find(a => !a.startsWith('--') && a !== siteArg(args));
    const key = process.env.ADMIN_KEY;
    if (!dir || !key) { console.error('usage: ADMIN_KEY=... upload.cjs <folder> [--site URL]'); process.exitCode = 2; }
    else uploadDir(dir, client(siteArg(args), key)).catch(e => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { client, uploadDir, siteArg, DEFAULT_SITE };
