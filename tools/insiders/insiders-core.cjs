// Insider-watch fetchers (D-220), pure parsing. The breaking-news card watch read
// six insiders through X syndication, which failed 192 consecutive sweeps (429s,
// frozen showcases). These read the same people from Threads (official API,
// owner token), Bluesky (public AppView, no auth) and Google News RSS (the floor).
//
// Every post comes out in the shape the watch consumes: { author, text, timestamp, url }
// (timestamp is ISO 8601 UTC). Extra fields: `source` (threads|bluesky|google_news)
// and `insider` (the registry id).

const { parseRss } = require('../heat/heat-core.cjs');

const DAY_MS = 86400000;

function iso(t) {
    const ms = typeof t === 'number' ? t : Date.parse(t);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// Bluesky app.bsky.feed.getAuthorFeed (filter=posts_no_replies). Reposts are
// someone else's words: skipped.
function parseBluesky(json, insider) {
    const feed = (json && Array.isArray(json.feed)) ? json.feed : [];
    const out = [];
    for (const it of feed) {
        if (!it || it.reason) continue;
        const p = it.post || {};
        const rec = p.record || {};
        const rkey = String(p.uri || '').split('/').pop();
        const handle = (p.author && p.author.handle) || insider.bluesky.handle;
        const timestamp = iso(rec.createdAt || p.indexedAt);
        if (!rec.text || !timestamp || !rkey) continue;
        out.push({ author: insider.name, text: rec.text, timestamp, url: `https://bsky.app/profile/${handle}/post/${rkey}`, source: 'bluesky', insider: insider.id });
    }
    return out;
}

// Threads Graph API GET /profile_posts?username=… (needs threads_basic +
// threads_profile_discovery on an approved Meta app).
function parseThreads(json, insider) {
    const data = (json && Array.isArray(json.data)) ? json.data : [];
    return data.filter(p => p && p.text && p.timestamp).map(p => ({
        author: insider.name, text: p.text, timestamp: iso(p.timestamp),
        url: p.permalink || `https://www.threads.com/@${insider.threads.username}`,
        source: 'threads', insider: insider.id,
    })).filter(p => p.timestamp);
}

// Google News RSS for the insider's name: headlines that cite the report. Later
// than the post itself and second-hand, which is why it is the floor. A
// headline that doesn't name the insider is dropped (the query is fuzzy).
function parseGoogleNews(xml, insider) {
    const last = insider.name.split(' ').slice(-1)[0];
    const re = new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    return parseRss(xml, 'google_news').filter(i => re.test(i.title) && i.publishedAt).map(i => ({
        author: insider.name, text: i.title, timestamp: iso(i.publishedAt), url: i.url,
        source: 'google_news', insider: insider.id,
    }));
}

// 'active' | 'dormant' | 'empty' from the newest post a platform returned.
function activity(posts, now, dormantAfterDays) {
    if (!posts.length) return 'empty';
    const newest = Math.max(...posts.map(p => Date.parse(p.timestamp)));
    return now - newest > dormantAfterDays * DAY_MS ? 'dormant' : 'active';
}

function normText(s) {
    return String(s || '').toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 120);
}

// Newest first; the same words from one insider on two platforms count once,
// keeping the first-party post (Threads/Bluesky) over a Google News headline.
function merge(posts, { sinceMs } = {}) {
    const rank = { threads: 0, bluesky: 1, google_news: 2 };
    const sorted = posts.filter(p => !sinceMs || Date.parse(p.timestamp) >= sinceMs)
        .slice().sort((a, b) => rank[a.source] - rank[b.source] || Date.parse(b.timestamp) - Date.parse(a.timestamp));
    const seen = new Set(), out = [];
    for (const p of sorted) {
        const k = `${p.insider}|${normText(p.text)}`;
        const u = `url|${p.url}`;
        if (seen.has(k) || seen.has(u)) continue;
        seen.add(k); seen.add(u);
        out.push(p);
    }
    return out.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

function blueskyUrl(handle, limit = 30) {
    return `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=${limit}&filter=posts_no_replies`;
}
function threadsUrl(username, token) {
    return `https://graph.threads.net/v1.0/profile_posts?username=${encodeURIComponent(username)}&fields=id,text,timestamp,permalink,username&limit=25&access_token=${encodeURIComponent(token)}`;
}
function googleNewsUrl(name, hours = 6) {
    return `https://news.google.com/rss/search?q=${encodeURIComponent(`"${name}"`)}%20when:${hours}h&hl=en-US&gl=US&ceid=US:en`;
}

module.exports = { parseBluesky, parseThreads, parseGoogleNews, activity, merge, blueskyUrl, threadsUrl, googleNewsUrl };
