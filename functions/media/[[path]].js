// Public video files (D-225): /media/<id>.mp4 and /media/<id>.jpg, and
// /media/videos.json, the public list the "Latest videos" rail reads (D-228).
// Serves only what isPublic allows: a data video marked public. Anything else
// in the store 404s here even when the caller knows the id; the owner gets
// private videos through the key-gated /api/admin/videos routes instead.
import { core, readMeta, serveObject, publicVideos } from '../_videos.js';
import rail from '../../tools/videos/rail.cjs';

const NOT_FOUND = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

export async function onRequest({ request, env, params }) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    if (!env.VIDEOS) return NOT_FOUND();
    const parts = Array.isArray(params.path) ? params.path : [params.path];
    if (parts.length === 1 && parts[0] === 'videos.json') {
        let videos = [];
        try { videos = rail.publicList(await publicVideos(env)); } catch (_) {}
        return new Response(JSON.stringify({ videos }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex' } });
    }
    const m = parts.length === 1 && /^([a-z0-9][a-z0-9-]{2,96})\.(mp4|jpg)$/.exec(parts[0] || '');
    if (!m) return NOT_FOUND();
    const meta = await readMeta(env, m[1]);
    if (!core.isPublic(meta)) return NOT_FOUND();
    const key = m[2] === 'mp4' ? core.fileKey(meta.id) : core.posterKey(meta.id);
    const headers = { 'Cache-Control': 'public, max-age=3600' };
    // ?download=1 (the video post queue, D-234): save the file on a phone in one tap.
    if (m[2] === 'mp4' && new URL(request.url).searchParams.get('download') === '1') headers['Content-Disposition'] = `attachment; filename="${core.downloadName(meta)}"`;
    const res = await serveObject(env, key, request, headers);
    return res || NOT_FOUND();
}
