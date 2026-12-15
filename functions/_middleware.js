import paths from './_private-paths.cjs';

// D-257: Pages Functions responses never reach Cloudflare's CDN cache, so every
// page view re-rendered its edge template (cf-cache-status: DYNAMIC), and on the
// free plan's 10ms CPU some failed with error 1102. A page that says
// `Cache-Control: public, max-age=N` is now kept in this data center's Cache API
// for those N seconds. Only anonymous, identical-for-everyone HTML qualifies:
// GET, 200, public, no Set-Cookie, and none of the paths below.
const NEVER_CACHED = /^\/(api|admin|media|v)\//;

export function cacheable(request, res) {
	if (request.method !== 'GET' || NEVER_CACHED.test(new URL(request.url).pathname)) return false;
	if (!res || res.status !== 200 || res.headers.has('set-cookie')) return false;
	const cc = res.headers.get('cache-control') || '';
	return /\bpublic\b/.test(cc) && !/\b(no-store|private)\b/.test(cc) && /\bmax-age=([1-9]\d*)/.test(cc);
}

export async function onRequest({ request, next, env, waitUntil }) {
	const { pathname } = new URL(request.url);
	if (paths.isPrivatePath(pathname)) return notFound(request, env);
	const cache = request.method === 'GET' && !NEVER_CACHED.test(pathname) && typeof caches !== 'undefined' ? caches.default : null;
	if (cache) {
		const hit = await cache.match(request);
		if (hit) return hit;
	}
	const res = await next();
	if (cache && cacheable(request, res)) waitUntil(cache.put(request, res.clone()));
	return res;
}

async function notFound(request, env) {
	let body = 'Not found';
	let type = 'text/plain; charset=utf-8';
	try {
		const page = await env.ASSETS.fetch(new URL('/404', request.url));
		if (page.ok) { body = await page.text(); type = 'text/html; charset=utf-8'; }
	} catch { /* plain-text 404 is fine */ }
	return new Response(body, {
		status: 404,
		headers: { 'Content-Type': type, 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' },
	});
}
