// /videos/<id> — one public data video (D-225), with VideoObject JSON-LD and
// a link to the story every number on screen came from, opened as a
// full-screen swipe feed of every public video (functions/_videoFeed.js).
// /videos/sitemap.xml is the video sitemap (D-228), listing these pages.
import { core, readMeta, publicVideos, videoPage, htmlResponse, isoDuration } from '../_videos.js';
import rail from '../../tools/videos/rail.cjs';
import { feedHtml, FEED_CSS, FEED_JS } from '../_videoFeed.js';

// The feed's slides: the requested video first (its own page for search
// engines: title, canonical, JSON-LD), then the rest to swipe through.
export function watchSlides(meta, all) {
    return rail.feedOrder(rail.publicEntry(meta), rail.publicList(all));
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
        jsonLd: watchJsonLd(meta),
        body: feedHtml(watchSlides(meta, await publicVideos(env))),
        feed: { css: FEED_CSS, js: FEED_JS },
        // The video the reader opened on; swipes inside the feed are not pages.
        track: `video:${meta.id}`,
    });
    return htmlResponse(html);
}
