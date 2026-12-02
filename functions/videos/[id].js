// /videos/<id> — one public data video (D-225), with VideoObject JSON-LD and
// a link to the story every number on screen came from. /videos/sitemap.xml
// is the video sitemap (D-228), listing these pages.
import { core, readMeta, publicVideos, videoPage, htmlResponse, esc, sportLabel, isoDuration } from '../_videos.js';
import rail from '../../tools/videos/rail.cjs';

export function watchHtml(v) {
    const [sport, slug] = String(v.story || '').split('/');
    const storyHref = v.story ? `/${sport}/stories/${slug}` : null;
    return `<div class="vd-watch">
<video controls playsinline preload="metadata" width="1080" height="1920"${v.posterBytes ? ` poster="/media/${esc(v.id)}.jpg"` : ''}>
<source src="/media/${esc(v.id)}.mp4" type="video/mp4">
</video>
<div>
<p class="vd-eyebrow">${esc(sportLabel(v.sport))} · ${esc(v.date || '')}</p>
<h1>${esc(v.title)}</h1>
<div class="vd-actions">
${storyHref ? `<a class="vd-btn vd-btn--primary" href="${esc(storyHref)}">Read the full story</a>` : ''}
${v.tiktokUrl ? `<a class="vd-btn" href="${esc(v.tiktokUrl)}">Watch on TikTok</a>` : '<a class="vd-btn" href="/follow">Follow on TikTok</a>'}
</div>
<p class="vd-note">Every number in this video comes from ${storyHref ? 'the story above' : 'SportStrata data'}, where each one is listed with its source.</p>
</div>
</div>`;
}

export function watchJsonLd(v) {
    const canonical = `https://sportstrata.cc/videos/${v.id}`;
    return {
        '@context': 'https://schema.org', '@type': 'VideoObject',
        name: v.title,
        description: v.title,
        uploadDate: v.uploadedAt || v.createdAt || v.date,
        duration: isoDuration(v.durationSec),
        contentUrl: `https://sportstrata.cc/media/${v.id}.mp4`,
        ...(v.posterBytes && { thumbnailUrl: `https://sportstrata.cc/media/${v.id}.jpg` }),
        embedUrl: canonical,
        publisher: { '@type': 'Organization', name: 'SportStrata', url: 'https://sportstrata.cc/' },
    };
}

export async function onRequestGet({ env, params, request }) {
    const id = String(params.id || '');
    if (id === 'sitemap.xml') {
        let list = [];
        try { list = rail.publicList(await publicVideos(env), 1000); } catch (_) {}
        return new Response(rail.videoSitemapXml(list), { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    }
    const meta = core.ID_RE.test(id) && env.VIDEOS ? await readMeta(env, id) : null;
    if (!core.isPublic(meta) || !meta.bytes) {
        let body = 'Not found';
        try { const r = await env.ASSETS.fetch(new URL('/404', request.url)); if (r.ok) body = await r.text(); } catch (_) {}
        return new Response(body, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } });
    }
    const canonical = `https://sportstrata.cc/videos/${meta.id}`;
    const html = videoPage({
        title: `${meta.title} | SportStrata video`,
        desc: `${meta.title}. A short SportStrata video; every number comes from our data story.`,
        canonical, ogType: 'video.other',
        ogImage: meta.posterBytes ? `https://sportstrata.cc/media/${meta.id}.jpg` : 'https://sportstrata.cc/assets/og-default.png',
        video: `https://sportstrata.cc/media/${meta.id}.mp4`,
        jsonLd: watchJsonLd(meta), body: watchHtml(meta),
    });
    return htmlResponse(html);
}
