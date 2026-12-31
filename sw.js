// ============================================================
// SportStrata — Service Worker (version = CACHE_NAME below; header no longer duplicates it)
// Strategy: stale-while-revalidate for static assets, network-first for navigation
// Offline: navigation requests fall back to /offline.html
// ============================================================

const CACHE_NAME    = 'sportstrata-v423';
// index.html loads every css/js file as `<path>?v=<this number>` (D-238), so a
// deploy changes the URL and Cloudflare's 4h edge copy of the old file is never
// served. Precache under the same URL the page asks for, or caches.match misses.
const ASSET_VERSION = CACHE_NAME.slice(CACHE_NAME.lastIndexOf('v') + 1);
const precacheUrl   = url => (/^\/(js|css)\//.test(url) ? `${url}?v=${ASSET_VERSION}` : url);
const STATIC_ASSETS = [
    '/',
    '/index.html',
    '/offline.html',
    '/manifest.json',
    '/favicon.ico',
    '/assets/icon-64.png',
    '/assets/icon-192.png',
    '/assets/icon-512.png',
    '/assets/icon.svg',
    '/assets/icon-192-maskable.png',
    '/assets/icon-512-maskable.png',
    '/css/variables.css',
    '/css/animations.css',
    '/css/main.css',
    '/css/components.css',
    '/css/ticker.css',
    '/css/arcade.css',
    '/css/scorecard.css',
    '/css/liveGame.css',
    '/css/shareCard.css',
    '/css/nflStandings.css',
    '/css/nflPlayoffPath.css',
    '/css/nflLiveGame.css',
    '/css/bballGameCenter.css',
    '/css/auth.css',
    '/css/nflPickem.css',
    '/css/pickemLeagues.css',
    '/css/tonightsStakes.css',
    '/css/teamPage.css',
    '/css/gameDay.css',
    '/css/clips.css',
    '/js/math.min.js',
    '/js/config.js',
    '/js/detailFrame.js',
    '/js/gameKit.js',
    '/js/teamPage.js',
    '/js/achievements.js',
    '/js/schema.js',
    '/js/errorHandler.js',
    '/js/cache.js',
    '/js/db.js',
    '/js/api.js',
    '/js/players.js',
    '/js/leaderboards.js',
    '/js/standings.js',
    '/js/charts.js',
    '/js/statBuilder.js',
    '/js/mlbSeason.js',
    '/js/mlb.js',
    '/js/odds.js',
    '/js/scorecard.js',
    '/js/liveGame.js',
    '/js/shareCard.js',
    '/js/highlightCard.js',
    '/js/nflStatsTable.js',
    '/js/nfl.js',
    '/js/nflStandings.js',
    '/js/nflTiebreakers.js',
    '/js/nflPathSolver.js',
    '/js/nflPlayoffPath.js',
    '/js/nflOdds.js',
    '/js/fieldViewer.js',
    '/js/nflLiveGame.js',
    '/js/fantasy.js',
    '/js/nflPickem.js',
    '/js/pickemLeagues.js',
    '/js/sos.js',
    '/js/nhl.js',
    '/js/ncaaf.js',
    '/js/cfpBracket.js',
    '/js/ncaafLiveGame.js',
    '/js/ncaab.js',
    '/js/wnba.js',
    '/js/nba.js',
    '/js/bballGameMath.js',
    '/js/bballGameCenter.js',
    '/js/bballLiveGame.js',
    '/js/powerRankings.js',
    '/js/glossary.js',
    '/js/arcade.js',
    '/js/query.js',
    '/js/search.js',
    '/js/visitBeacon.js',
    '/js/navigation.js',
    '/js/auth.js',
    '/js/news.js',
    '/js/newsletter.js',
    '/js/clips.js',
    '/js/gameStrata.js',
    '/js/scorebug.js',
    '/js/gameDay.js',
    '/js/homeLive.js',
    '/js/app.js',
    '/js/tonightsStakes.js',
];

// Install — pre-cache the static shell, bypassing the HTTP cache so a CACHE_NAME
// bump always lands the freshly deployed files. cache.addAll() fetches through the
// 4h must-revalidate HTTP cache and could re-cache stale code; { cache: 'reload' }
// forces each precache fetch to the network.
self.addEventListener('install', e => {
    e.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => Promise.all(STATIC_ASSETS.map(precacheUrl).map(url =>
                fetch(new Request(url, { cache: 'reload' }))
                    .then(resp => { if (resp && resp.ok) return cache.put(url, resp); })
                    .catch(() => {})
            )))
            .then(() => self.skipWaiting())
    );
});

// Activate — remove stale caches
self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

// Fetch — SWR for static, network-first for navigation
self.addEventListener('fetch', e => {
    if (e.request.method !== 'GET') return;

    const url = new URL(e.request.url);
    const isNavigation = e.request.mode === 'navigate';

    // Don't intercept cross-origin requests — let the browser handle them directly.
    // fetch() from a service worker is subject to connect-src, but images/fonts/CDN
    // scripts are permitted via img-src/style-src/script-src. Intercepting here would
    // cause the browser to block those fetches and return 503 for all external assets.
    if (url.hostname !== self.location.hostname) return;

    // Navigation requests (full page loads) — network first, fall back to offline.html
    if (isNavigation) {
        e.respondWith(
            fetch(e.request)
                .then(resp => {
                    const clone = resp.clone();
                    caches.open(CACHE_NAME).then(c => c.put(e.request, clone));
                    return resp;
                })
                .catch(() => caches.match('/offline.html'))
        );
        return;
    }

    // /api/* is dynamic data (scores, box scores, standings...), never a static
    // asset -- it must NEVER go through the stale-while-revalidate cache below.
    // Found live 2026-08-22: this handler's only exclusions were method/origin/
    // navigation, so every /api/ fetch fell through into "all other same-origin
    // assets" by omission, not by design (the block's own comment always said
    // "JS, CSS, images, fonts"). Real, reproduced impact -- a completed NFL
    // game's /api/nfl?path=/summary&event=... response was still serving a
    // 2-day-old pregame "Scheduled" payload (no score at all) on first visit,
    // because the SW's Cache Storage held whatever was fetched the last time
    // that exact URL was hit and nothing had re-hit it since. This is a much
    // wider exposure than D-095's edge-cache staleness (which only affects the
    // window between this Function and ESPN) -- inspecting the live cache
    // confirmed 84 stale /api/ entries already sitting in the v208 cache
    // (MLB and NFL alike), any of which could be served first-hit indefinitely.
    // Fix: let /api/ requests go straight to the network so the origin's own
    // Cache-Control/TTL logic (functions/api/*.js's ttlFor()) governs
    // freshness, same as this file's existing posture of failing loud (via
    // the app's own ErrorHandler) rather than silently serving something
    // wrong on a network hiccup.
    // /content/ (SportStrata Stories source files + index.json, D-166) is the same
    // kind of data: a newly published story must appear on the next load, not the one after.
    // /media/ (D-228) is the video list and the video files: a large mp4 must
    // never land in the precache, and the list must show a new video.
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/content/') || url.pathname.startsWith('/media/')) {
        e.respondWith(fetch(e.request));
        return;
    }

    // Stale-while-revalidate for all other same-origin assets (JS, CSS, images, fonts).
    // Cache-first here previously froze deployed JS/CSS until CACHE_NAME was bumped —
    // returning users kept running old code after every deploy. SWR serves the cached
    // copy instantly but refreshes it in the background, so the next load is current.
    e.respondWith(
        caches.match(e.request).then(cached => {
            // Revalidate rather than read the browser's HTTP cache, which the zone
            // rule lets keep /js/* for 4h: a stale copy from there would overwrite
            // the fresh one install just precached (#142, D-211). Usually a 304.
            const network = fetch(new Request(e.request, { cache: 'no-cache' })).then(resp => {
                if (resp && resp.status === 200 && resp.type !== 'opaque') {
                    const clone = resp.clone();
                    caches.open(CACHE_NAME).then(c => c.put(e.request, clone));
                }
                return resp;
            }).catch(() => cached);
            return cached || network;
        })
    );
});

// Push — D-079: show a notification for a game-start alert. Payload is JSON
// ({title, body, url}) set by worker/push-game-alerts.js via buildPushPayload's
// `data` field. Falls back to a generic notification if parsing fails so a
// malformed payload never silently drops the push.
self.addEventListener('push', e => {
    let payload = { title: 'SportStrata', body: 'A game is starting soon.', url: '/' };
    try {
        if (e.data) payload = { ...payload, ...e.data.json() };
    } catch (_) {}
    e.waitUntil(
        self.registration.showNotification(payload.title, {
            body: payload.body,
            icon: '/assets/icon-192.png',
            badge: '/assets/icon-64.png',
            data: { url: payload.url || '/' },
        })
    );
});

// Notification click — focus an existing SportStrata tab if one is open,
// otherwise open a new one at the alert's target URL.
self.addEventListener('notificationclick', e => {
    e.notification.close();
    const url = (e.notification.data && e.notification.data.url) || '/';
    e.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
            for (const client of clients) {
                if (client.url.startsWith(self.location.origin) && 'focus' in client) {
                    client.navigate(url);
                    return client.focus();
                }
            }
            return self.clients.openWindow(url);
        })
    );
});
