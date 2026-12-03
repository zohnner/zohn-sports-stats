// /videos — every public SportStrata data video, newest first (D-225).
// Only data videos made from published stories appear; footage never does.
import { publicVideos, videoPage, htmlResponse, esc, sportLabel } from '../_videos.js';

const TITLE = 'Videos: the numbers behind the story | SportStrata';
const DESC = 'Short SportStrata videos built from our own data stories. Every number comes from the story it was made from, with its source listed there.';

export function galleryHtml(videos) {
    const items = videos.map(v =>
        `<li><a class="vd-card" href="/videos/${esc(v.id)}">` +
        (v.posterBytes ? `<img src="/media/${esc(v.id)}.jpg" alt="" loading="lazy" width="270" height="480">` : '<span class="vd-ph"></span>') +
        `<p class="vd-eyebrow">${esc(sportLabel(v.sport))}</p><h2>${esc(v.title)}</h2></a></li>`).join('');
    return `<p class="vd-eyebrow">SportStrata videos</p>
<h1>The numbers behind the story</h1>
<p class="vd-dek">${esc(DESC)}</p>
${videos.length ? `<ul class="vd-grid">${items}</ul>` : '<p class="vd-empty">No videos yet. The first ones are on the way; the <a href="/stories">data stories</a> they come from are already up.</p>'}`;
}

export async function onRequestGet({ env }) {
    const videos = await publicVideos(env);
    const jsonLd = videos.length ? {
        '@context': 'https://schema.org', '@type': 'ItemList',
        itemListElement: videos.slice(0, 50).map((v, i) => ({ '@type': 'ListItem', position: i + 1, url: `https://sportstrata.cc/videos/${v.id}` })),
    } : null;
    const html = videoPage({
        title: TITLE, desc: DESC, canonical: 'https://sportstrata.cc/videos',
        ogImage: 'https://sportstrata.cc/api/og?eyebrow=SportStrata%20videos&title=The%20numbers%20behind%20the%20story',
        jsonLd, body: galleryHtml(videos), track: 'videos',
    });
    return htmlResponse(html);
}
