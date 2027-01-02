// Owner-only video studio API (D-225, KV storage D-226). Every call needs
// X-Admin-Key = env.ADMIN_KEY. Data videos, plus QA-passed interview clips
// (D-246), which validateMeta keeps private; other footage is never uploaded.
//
//   GET    /api/admin/videos                 all videos + storage use
//   POST   /api/admin/videos                 {"expire": [ids]}: delete their file and
//                                            poster, keep the meta as a tombstone
//   GET    /api/admin/videos/:id             one video's meta
//   PUT    /api/admin/videos/:id             create or replace meta (JSON)
//   PATCH  /api/admin/videos/:id             change some fields (JSON)
//   DELETE /api/admin/videos/:id             remove meta, file and poster
//   PUT    /api/admin/videos/:id/file        upload the mp4 (body, video/mp4)
//   PUT    /api/admin/videos/:id/poster      upload the poster (body, image/jpeg)
//   GET    /api/admin/videos/:id/file        download as an attachment, original bytes
//   GET    /api/admin/videos/:id/poster      poster image
import { core, json, adminGate, readIndex, writeIndex, putBytes, deleteKeys, serveObject } from '../../../_videos.js';

const UPLOADS = {
    file: { key: core.fileKey, type: 'video/mp4', field: 'bytes', max: core.MAX_BYTES },
    poster: { key: core.posterKey, type: 'image/jpeg', field: 'posterBytes', max: core.MAX_POSTER_BYTES },
};
const FRESH = { fresh: true };

export async function onRequest(context) {
    const { request, env, params } = context;
    const denied = adminGate(request, env);
    if (denied) return denied;

    const parts = Array.isArray(params.route) ? params.route : (params.route ? [params.route] : []);
    const [id, sub] = parts;
    const method = request.method;
    let videos;
    try { videos = await readIndex(env, { ...FRESH, strict: true }); }
    catch (_) { return json({ error: 'the video index could not be read; nothing was changed, try again' }, 503); }

    if (!id) {
        if (method === 'POST') return expire(env, videos, request);
        if (method !== 'GET') return json({ error: 'Method not allowed' }, 405);
        return json({ videos, storage: { used: core.storageUsed(videos), limit: core.STORAGE_LIMIT } });
    }
    if (!core.ID_RE.test(id) || parts.length > 2) return json({ error: 'bad id' }, 400);
    const existing = videos.find(v => v.id === id) || null;

    if (sub) {
        const up = UPLOADS[sub];
        if (!up) return json({ error: 'not found' }, 404);
        if (method === 'GET' || method === 'HEAD') {
            if (!existing) return json({ error: 'not found' }, 404);
            const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
            if (sub === 'file') headers['Content-Disposition'] = `attachment; filename="${core.downloadName(existing)}"`;
            return (await serveObject(env, up.key(id), request, headers, FRESH)) || json({ error: 'no file uploaded' }, 404);
        }
        if (method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
        if (!existing) return json({ error: 'create the meta first (PUT /api/admin/videos/:id)' }, 409);
        const type = (request.headers.get('Content-Type') || '').split(';')[0].trim();
        if (type !== up.type) return json({ error: `Content-Type must be ${up.type}` }, 415);
        const len = Number(request.headers.get('Content-Length'));
        if (Number.isFinite(len) && len > up.max) return json({ error: `file too large (max ${Math.round(up.max / 1048576)} MB)` }, 413);
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (!bytes.length) return json({ error: 'empty body' }, 400);
        if (bytes.length > up.max) return json({ error: `file too large (max ${Math.round(up.max / 1048576)} MB)` }, 413);
        const usedByOthers = core.storageUsed(videos) - (Number(existing[up.field]) || 0);
        if (usedByOthers + bytes.length > core.STORAGE_LIMIT) {
            return json({ error: 'storage is full: delete or archive old videos first', used: usedByOthers, limit: core.STORAGE_LIMIT }, 507);
        }
        await putBytes(env, up.key(id), bytes, up.type);
        const now = new Date().toISOString();
        const next = { ...existing, [up.field]: bytes.length, updatedAt: now, ...(sub === 'file' && { uploadedAt: now }) };
        if (sub === 'file') delete next.expiredAt;
        await writeIndex(env, videos.map(v => (v.id === id ? next : v)));
        return json({ ok: true, video: next });
    }

    if (method === 'GET') return existing ? json({ video: existing }) : json({ error: 'not found' }, 404);
    if (method === 'DELETE') {
        await deleteKeys(env, [core.fileKey(id), core.posterKey(id)]);
        if (existing) await writeIndex(env, videos.filter(v => v.id !== id));
        return json({ ok: true });
    }
    if (method !== 'PUT' && method !== 'PATCH') return json({ error: 'Method not allowed' }, 405);

    let input;
    try { input = await request.json(); } catch (_) { return json({ error: 'body must be JSON' }, 400); }
    if (method === 'PATCH' && !existing) return json({ error: 'not found' }, 404);
    const fields = core.pickEditable(input);
    const now = new Date().toISOString();
    const server = existing
        ? { bytes: existing.bytes, posterBytes: existing.posterBytes, uploadedAt: existing.uploadedAt, createdAt: existing.createdAt, postedAt: existing.postedAt, expiredAt: existing.expiredAt }
        : { createdAt: now };
    const base = method === 'PATCH' ? existing : {};
    const next = { ...base, ...fields, ...server, id, updatedAt: now };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    if (fields.tiktokUrl && !fields.status) next.status = 'posted';
    if (!next.status) next.status = 'ready';
    if (next.status !== 'posted') delete next.postedAt;
    else if (!existing || existing.status !== 'posted') next.postedAt = now;
    const errs = core.validateMeta(next);
    if (errs.length) return json({ error: 'invalid', problems: errs }, 422);
    await writeIndex(env, existing ? videos.map(v => (v.id === id ? next : v)) : [...videos, next]);
    return json({ ok: true, video: next }, existing ? 200 : 201);
}

// Expire a batch in one index write (the render job's retention, D-NEXT), so
// one call's write can't undo the last one's from a stale index read. A
// tombstone keeps its meta: the render job skips any id the index lists.
async function expire(env, videos, request) {
    let input;
    try { input = await request.json(); } catch (_) { return json({ error: 'body must be JSON' }, 400); }
    const ids = Array.isArray(input && input.expire) ? [...new Set(input.expire.map(String))] : [];
    if (!ids.length || ids.length > core.EXPIRE_BATCH || !ids.every(i => core.ID_RE.test(i))) {
        return json({ error: `expire must list 1 to ${core.EXPIRE_BATCH} video ids` }, 400);
    }
    const now = new Date().toISOString();
    const hit = new Map();
    for (const v of videos) {
        if (!ids.includes(v.id) || core.isExpired(v)) continue;
        await deleteKeys(env, [core.fileKey(v.id), core.posterKey(v.id)]);
        const next = { ...v, expiredAt: now, updatedAt: now };
        delete next.bytes; delete next.posterBytes;
        hit.set(v.id, { next, freed: core.storageUsed([v]) });
    }
    if (hit.size) await writeIndex(env, videos.map(v => (hit.has(v.id) ? hit.get(v.id).next : v)));
    const freed = [...hit.values()].reduce((n, h) => n + h.freed, 0);
    return json({ ok: true, expired: [...hit.keys()], skipped: ids.filter(i => !hit.has(i)), freed });
}
