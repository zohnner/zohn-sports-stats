// Owner-only video studio API (D-225). Every call needs X-Admin-Key = env.ADMIN_KEY.
//
//   GET    /api/admin/videos                 all videos, public and private
//   GET    /api/admin/videos/:id             one video's meta
//   PUT    /api/admin/videos/:id             create or replace meta (JSON)
//   PATCH  /api/admin/videos/:id             change some fields (JSON)
//   DELETE /api/admin/videos/:id             remove meta, file and poster
//   PUT    /api/admin/videos/:id/file        upload the mp4 (body, video/mp4)
//   PUT    /api/admin/videos/:id/poster      upload the poster (body, image/jpeg)
//   GET    /api/admin/videos/:id/file        download as an attachment, original bytes
//   GET    /api/admin/videos/:id/poster      poster image
import { core, json, adminGate, readMeta, writeMeta, listMetas, serveObject } from '../../../_videos.js';

const UPLOADS = {
    file: { key: core.fileKey, type: 'video/mp4', field: 'bytes' },
    poster: { key: core.posterKey, type: 'image/jpeg', field: 'posterBytes', max: 5 * 1024 * 1024 },
};

export async function onRequest(context) {
    const { request, env, params } = context;
    const denied = adminGate(request, env);
    if (denied) return denied;

    const parts = Array.isArray(params.route) ? params.route : (params.route ? [params.route] : []);
    const [id, sub] = parts;
    const method = request.method;

    if (!id) {
        if (method !== 'GET') return json({ error: 'Method not allowed' }, 405);
        return json({ videos: await listMetas(env) });
    }
    if (!core.ID_RE.test(id) || parts.length > 2) return json({ error: 'bad id' }, 400);

    if (sub) {
        const up = UPLOADS[sub];
        if (!up) return json({ error: 'not found' }, 404);
        if (method === 'GET' || method === 'HEAD') {
            const meta = await readMeta(env, id);
            if (!meta) return json({ error: 'not found' }, 404);
            const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
            if (sub === 'file') headers['Content-Disposition'] = `attachment; filename="${core.downloadName(meta)}"`;
            return (await serveObject(env, up.key(id), request, headers)) || json({ error: 'no file uploaded' }, 404);
        }
        if (method !== 'PUT') return json({ error: 'Method not allowed' }, 405);
        const meta = await readMeta(env, id);
        if (!meta) return json({ error: 'create the meta first (PUT /api/admin/videos/:id)' }, 409);
        const type = (request.headers.get('Content-Type') || '').split(';')[0].trim();
        if (type !== up.type) return json({ error: `Content-Type must be ${up.type}` }, 415);
        const len = Number(request.headers.get('Content-Length'));
        if (!Number.isFinite(len) || len <= 0) return json({ error: 'Content-Length required' }, 411);
        if (len > (up.max || core.MAX_BYTES)) return json({ error: 'file too large' }, 413);
        await env.VIDEOS.put(up.key(id), request.body, { httpMetadata: { contentType: up.type } });
        const next = { ...meta, [up.field]: len, updatedAt: new Date().toISOString() };
        if (sub === 'file') next.uploadedAt = next.updatedAt;
        await writeMeta(env, next);
        return json({ ok: true, video: next });
    }

    if (method === 'GET') {
        const meta = await readMeta(env, id);
        return meta ? json({ video: meta }) : json({ error: 'not found' }, 404);
    }
    if (method === 'DELETE') {
        await Promise.all([core.metaKey(id), core.fileKey(id), core.posterKey(id)].map(k => env.VIDEOS.delete(k)));
        return json({ ok: true });
    }
    if (method !== 'PUT' && method !== 'PATCH') return json({ error: 'Method not allowed' }, 405);

    let input;
    try { input = await request.json(); } catch (_) { return json({ error: 'body must be JSON' }, 400); }
    const existing = await readMeta(env, id);
    if (method === 'PATCH' && !existing) return json({ error: 'not found' }, 404);
    const fields = core.pickEditable(input);
    const now = new Date().toISOString();
    const server = existing ? { bytes: existing.bytes, posterBytes: existing.posterBytes, uploadedAt: existing.uploadedAt, createdAt: existing.createdAt } : { createdAt: now };
    const base = method === 'PATCH' ? existing : {};
    const next = { ...base, ...fields, ...server, id, updatedAt: now };
    if (fields.tiktokUrl && !fields.status) next.status = 'posted';
    if (!next.status) next.status = 'ready';
    const errs = core.validateMeta(next);
    if (errs.length) return json({ error: 'invalid', problems: errs }, 422);
    await writeMeta(env, next);
    return json({ ok: true, video: next }, existing ? 200 : 201);
}
