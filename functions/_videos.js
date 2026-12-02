// Server helpers for the video studio (D-225; KV storage D-226).
// Binding VIDEOS is a Workers KV namespace on the free plan: one `index` key
// holds every video's meta, `video:<id>` and `poster:<id>` hold the bytes.
// Public reads go through the edge cache first, so a busy day spends few of
// the free plan's 100,000 daily KV reads, and the 1,000 daily list calls are
// never used at all.
import core from '../tools/videos/video-core.cjs';

export { core };

const CACHE_ORIGIN = 'https://sportstrata.cc/__videos-kv/';
const INDEX_TTL = 60;
const FILE_TTL = 86400;

export function json(body, status = 200, extra = {}) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...extra },
    });
}

export function timingSafeEqual(a, b) {
    const bufA = new TextEncoder().encode(a);
    const bufB = new TextEncoder().encode(b);
    const len = Math.max(bufA.length, bufB.length, 1);
    let diff = bufA.length ^ bufB.length;
    for (let i = 0; i < len; i++) diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
    return diff === 0;
}

// null when the request may proceed, else the error Response.
export function adminGate(request, env) {
    if (!env.ADMIN_KEY) return json({ error: 'ADMIN_KEY not configured' }, 503);
    if (!env.VIDEOS) return json({ error: 'VIDEOS KV namespace not bound' }, 503);
    if (!timingSafeEqual(request.headers.get('X-Admin-Key') || '', env.ADMIN_KEY)) return json({ error: 'unauthorized' }, 401);
    return null;
}

const edgeCache = () => (typeof caches !== 'undefined' && caches.default) || null;
const cacheReq = key => new Request(CACHE_ORIGIN + encodeURIComponent(key));

// KV read through the edge cache. Admin calls pass fresh: true.
async function cachedBytes(env, key, ttl, { fresh = false } = {}) {
    const cache = edgeCache();
    if (cache && !fresh) {
        const hit = await cache.match(cacheReq(key));
        if (hit) return { bytes: new Uint8Array(await hit.arrayBuffer()), type: hit.headers.get('Content-Type') };
    }
    const got = await env.VIDEOS.getWithMetadata(key, { type: 'arrayBuffer' });
    if (!got || got.value == null) return null;
    const bytes = new Uint8Array(got.value);
    const type = (got.metadata && got.metadata.type) || 'application/octet-stream';
    if (cache) {
        try {
            await cache.put(cacheReq(key), new Response(bytes, { headers: { 'Content-Type': type, 'Cache-Control': `public, max-age=${ttl}` } }));
        } catch (_) { /* caching is an optimization */ }
    }
    return { bytes, type };
}

async function forget(key) {
    const cache = edgeCache();
    if (cache) { try { await cache.delete(cacheReq(key)); } catch (_) {} }
}

export async function readIndex(env, opts = {}) {
    try {
        const got = await cachedBytes(env, core.INDEX_KEY, INDEX_TTL, opts);
        if (!got) return [];
        const parsed = JSON.parse(new TextDecoder().decode(got.bytes));
        return Array.isArray(parsed.videos) ? parsed.videos : [];
    } catch (_) { return []; }
}

export async function writeIndex(env, videos) {
    const sorted = videos.slice().sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || '')));
    await env.VIDEOS.put(core.INDEX_KEY, JSON.stringify({ videos: sorted }), { metadata: { type: 'application/json' } });
    await forget(core.INDEX_KEY);
    return sorted;
}

export async function readMeta(env, id, opts) {
    if (!core.ID_RE.test(String(id || ''))) return null;
    return (await readIndex(env, opts)).find(v => v.id === id) || null;
}

export async function putBytes(env, key, bytes, type) {
    await env.VIDEOS.put(key, bytes, { metadata: { type } });
    await forget(key);
}

export async function deleteKeys(env, keys) {
    for (const k of keys) { await env.VIDEOS.delete(k); await forget(k); }
}

export async function publicVideos(env) {
    if (!env || !env.VIDEOS) return [];
    return (await readIndex(env)).filter(v => core.isPublic(v) && v.bytes);
}

// "bytes=0-99" | "bytes=100-" | "bytes=-500" -> { offset, length }, null for the whole file.
export function parseRange(header, size) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
    if (!m || (m[1] === '' && m[2] === '')) return null;
    if (m[1] === '') {
        const n = Math.min(Number(m[2]), size);
        return n > 0 ? { offset: size - n, length: n } : null;
    }
    const start = Number(m[1]);
    if (start >= size) return 'unsatisfiable';
    const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (end < start) return 'unsatisfiable';
    return { offset: start, length: end - start + 1 };
}

// Serves a stored file with Range support (players seek with 206s). Every range
// of the same file is cut from one cached copy, so a play costs one KV read at most.
export async function serveObject(env, key, request, headers = {}, { fresh = false } = {}) {
    const got = await cachedBytes(env, key, FILE_TTL, { fresh });
    if (!got) return null;
    const size = got.bytes.length;
    const range = parseRange(request.headers.get('Range'), size);
    if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const h = new Headers(headers);
    h.set('Content-Type', got.type);
    h.set('Accept-Ranges', 'bytes');
    const head = request.method === 'HEAD';
    if (range) {
        h.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`);
        h.set('Content-Length', String(range.length));
        return new Response(head ? null : got.bytes.slice(range.offset, range.offset + range.length), { status: 206, headers: h });
    }
    h.set('Content-Length', String(size));
    return new Response(head ? null : got.bytes, { status: 200, headers: h });
}

export const esc = core.esc;

export function isoDuration(sec) {
    const s = Math.max(1, Math.round(Number(sec) || 0));
    return `PT${Math.floor(s / 60) ? Math.floor(s / 60) + 'M' : ''}${s % 60}S`;
}

const SPORT_LABEL = { nfl: 'NFL', ncaaf: 'NCAAF', nba: 'NBA', ncaab: 'NCAAB', mlb: 'MLB', wnba: 'WNBA' };
export const sportLabel = s => SPORT_LABEL[s] || '';

const PAGE_CSS = `*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{background:var(--bg-base);color:var(--text-primary);font-family:var(--font-sans);line-height:1.5;min-height:100dvh}
main{max-width:64rem;margin:0 auto;padding:var(--space-6) var(--space-4) var(--space-10)}
a{color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.vd-brand{display:inline-flex;align-items:center;gap:var(--space-2);color:var(--text-primary);text-decoration:none;font-weight:700;font-size:var(--text-lg)}
.vd-brand img{width:28px;height:28px}
.vd-eyebrow{font-size:var(--text-xs);font-weight:800;letter-spacing:var(--tracking-eyebrow);text-transform:uppercase;color:var(--text-muted)}
h1{font-size:var(--text-3xl);line-height:1.15;font-weight:700;margin:var(--space-6) 0 var(--space-2)}
.vd-dek{color:var(--text-secondary);max-width:40rem}
.vd-grid{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(11rem,1fr));gap:var(--space-4);margin-top:var(--space-6)}
.vd-card{display:block;color:var(--text-primary);text-decoration:none}
.vd-card img,.vd-card .vd-ph{display:block;width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:var(--radius);border:1px solid var(--border-default);background:var(--bg-surface)}
.vd-card h2{font-size:var(--text-sm);font-weight:600;line-height:1.3;margin-top:var(--space-2)}
.vd-card:hover h2{color:var(--accent)}
.vd-empty{color:var(--text-secondary);margin-top:var(--space-6)}
.vd-watch{display:grid;grid-template-columns:minmax(0,22rem) minmax(0,1fr);gap:var(--space-8);margin-top:var(--space-6);align-items:start}
.vd-watch video{width:100%;aspect-ratio:9/16;border-radius:var(--radius);background:#000;display:block}
.vd-watch h1{margin-top:var(--space-2)}
.vd-actions{display:flex;flex-wrap:wrap;gap:var(--space-2);margin-top:var(--space-4)}
.vd-btn{display:inline-flex;align-items:center;min-height:44px;padding:0 var(--space-4);border:1px solid var(--border-mid);border-radius:var(--radius);background:var(--bg-surface);color:var(--text-primary);text-decoration:none;font-weight:600;font-size:var(--text-sm)}
.vd-btn--primary{background:var(--accent);border-color:var(--accent);color:var(--text-on-accent)}
.vd-note{font-size:var(--text-xs);color:var(--text-muted);margin-top:var(--space-4)}
footer{margin-top:var(--space-10);font-size:var(--text-xs);color:var(--text-muted)}
@media (max-width:640px){.vd-watch{grid-template-columns:1fr}h1{font-size:var(--text-2xl)}}`;

export function videoPage({ title, desc, canonical, ogImage, ogType = 'website', jsonLd, body, video }) {
    const ld = jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : '';
    const ogVideo = video ? `<meta property="og:video" content="${esc(video)}"><meta property="og:video:type" content="video/mp4"><meta property="og:video:width" content="1080"><meta property="og:video:height" content="1920">` : '';
    return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:site_name" content="SportStrata">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${esc(ogImage)}">
${ogVideo}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<script>(function(){try{var t=localStorage.getItem('zs_theme');if(t==='light')document.documentElement.setAttribute('data-theme','light');}catch(_){}})();</script>
<link rel="stylesheet" href="/css/variables.css">
<style>${PAGE_CSS}</style>
${ld}
</head>
<body>
<main>
<a class="vd-brand" href="/"><img src="/assets/icon.svg" alt="" width="28" height="28">SportStrata</a>
${body}
<footer><a href="/videos">All videos</a> · <a href="/stories">Data stories</a> · <a href="/follow">Follow on TikTok</a> · <a href="/about">About &amp; methodology</a></footer>
</main>
</body>
</html>`;
}

export function htmlResponse(html, status = 200, cache = 'public, max-age=300') {
    return new Response(html, {
        status,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': cache, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' },
    });
}
