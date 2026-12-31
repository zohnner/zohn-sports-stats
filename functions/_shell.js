// Shared SPA-shell helpers for the edge-rendered page templates (D-180).
//
// index.html references its assets relatively (css/main.css, js/app.js). Every
// template's success path rewrites those to root-absolute before serving, but
// the fail-safe path used to return index.html untouched -- so at a nested URL
// like /nfl/team/jax the browser requested /nfl/team/css/main.css, got the 404
// page back, and the reader saw an unstyled, script-less page. Nobody noticed
// until ESPN's block on Cloudflare (D-176) sent every ESPN-backed template down
// the fail-safe path at once. The fail-safe also carried no __SS_ROUTE, so even
// a working shell booted to home instead of the page the reader asked for.

const ASSET_REF = /\b(href|src)="(?!https?:|\/\/|\/|#|data:|mailto:|tel:)/g;

export function absolutize(html) {
    return html.replace(ASSET_REF, '$1="/');
}

// Raw index.html for a success path that injects its own head, snapshot and route.
export function rawShell(env, url) {
    return env.ASSETS.fetch(new URL('/index.html', url));
}

const SPORTS = new Set(['mlb', 'nfl', 'ncaaf', 'ncaab', 'wnba', 'nba']);
// Each value is the __SS_ROUTE that page's own template sets on success.
const SINGLE_VIEW = {
    'mlb/leaders': 'mlb-leaders', 'mlb/standings': 'mlb-standings',
    'nfl/leaders': 'nfl-leaders', 'nfl/standings': 'nfl-standings', 'nfl/pickem': 'nfl-pickem', 'nfl/playoff-path': 'nfl-playoff-path',
    'ncaaf/standings': 'ncaaf-standings', 'ncaaf/rankings': 'ncaaf-rankings', 'ncaaf/playoff': 'ncaaf-playoff', 'ncaaf/leaders': 'ncaaf-leaders',
    'ncaab/standings': 'ncaab-standings', 'ncaab/leaders': 'ncaab-leaders',
    'wnba/standings': 'wnba-standings', 'wnba/leaders': 'wnba-leaders',
    'nba/standings': 'nba-standings', 'nba/leaders': 'nba-leaders',
};
const ENTITY = [
    [/^nfl\/team\/([a-z]{2,4})$/i,          m => 'nfl-team-' + m[1].toUpperCase()],
    [/^nfl\/playoff-path\/([a-z]{2,3})$/i,  m => 'nfl-playoff-path-' + m[1].toUpperCase()],
    [/^nfl\/game\/(\d+)$/,                  m => 'nfl-game-' + m[1]],
    [/^nfl\/player\/([a-z0-9]+)$/i,         m => 'nfl-player-' + m[1]],
    [/^ncaaf\/(team|player|game)\/(\d+)$/,  m => `ncaaf-${m[1]}-${m[2]}`],
    [/^mlb\/game\/(\d+)$/,                  m => 'mlb-live-' + m[1]],
    [/^mlb\/player\/(\d+)$/,                m => 'mlb-player-' + m[1]],
    [/^(wnba|nba)\/player\/(\d+)$/,         m => `${m[1]}-player-${m[2]}`],
    [/^nba\/team\/([a-z]{2,4})$/i,          m => 'nba-team-' + m[1].toUpperCase()],
    [/^(nba|ncaab|wnba)\/game\/(\d+)$/,     m => `${m[1]}-game-${m[2]}`],
];

export function failSafeRoute(pathname) {
    const segs = String(pathname || '').split('/').filter(Boolean);
    if (segs.length === 1 && SPORTS.has(segs[0])) return segs[0] + '-home';
    const two = segs.slice(0, 2).join('/');
    if (segs.length === 2 && SINGLE_VIEW[two]) return SINGLE_VIEW[two];
    // Drop a trailing [[slug]] segment: /nfl/team/jax/jacksonville-jaguars.
    const key = segs.slice(0, 3).join('/');
    for (const [re, fn] of ENTITY) {
        const m = re.exec(key);
        if (m) return fn(m);
    }
    return null;
}

// index.html's canonical names the home page, so a fail-safe page must replace
// it with its own path (never the query string: every ?utm_ variant used to
// declare itself canonical).
export function setCanonical(html, canonical) {
    return html
        .replace(/(<link id="canonicalLink" rel="canonical"\s*href=")[^"]*(">)/, `$1${canonical}$2`)
        .replace(/(<meta id="ogUrl"\s*property="og:url"\s*content=")[^"]*(">)/, `$1${canonical}$2`);
}

// Fail-safe: a working SPA shell that boots to the view this URL names.
export async function shell(env, url) {
    const res = await rawShell(env, url);
    if (!res.ok) return res;
    let html = absolutize(await res.text());
    const { pathname } = new URL(url);
    html = setCanonical(html, `https://sportstrata.cc${pathname}`);
    const route = failSafeRoute(pathname);
    if (route) html = html.replace('</head>', `<script>window.__SS_ROUTE=${JSON.stringify(route)};</script></head>`);
    html = applyFailSafeHead(html, pathname);
    // Short TTL so the page returns to its full server render soon after the upstream recovers.
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } });
}

const escAttr = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A team, game or player page served without its upstream data still names what
// it is in a link preview, instead of the site tagline (D-220).
export function applyFailSafeHead(html, pathname) {
    const head = failSafeHead(pathname);
    if (!head) return html;
    const t = escAttr(head.title), d = escAttr(head.desc);
    return setOgImage(html
        .replace(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`)
        .replace(/(<meta name="description" content=")[^"]*(">)/, `$1${d}$2`)
        .replace(/(<meta id="ogTitle"\s*property="og:title"\s*content=")[^"]*(">)/, `$1${t}$2`)
        .replace(/(<meta id="ogDescription"\s*property="og:description"\s*content=")[^"]*(">)/, `$1${d}$2`)
        .replace(/(<meta id="twTitle" name="twitter:title" content=")[^"]*(">)/, `$1${t}$2`)
        .replace(/(<meta id="twDescription" name="twitter:description" content=")[^"]*(">)/, `$1${d}$2`),
    head.image, head.alt);
}

// ── Share cards (D-220) ──────────────────────────────────────
// Found 2026-11-30 (share-card audit): story and MLB player pages carried a
// per-entity /api/og card, but every team and game page shared the static
// og-default.png, and a game or team page served by the fail-safe shell (ESPN
// blocks Cloudflare, D-176) told a scraper only "SportStrata — Serious Stats
// for Serious Fans". A TikTok or iMessage link preview showed nothing about the
// page it pointed at.

const SITE = 'https://sportstrata.cc';
const HEX = /^#?[0-9a-f]{6}$/i;

// Same caps as functions/api/og.js, so a long name is clipped here rather than
// by the renderer.
const MAX = { eyebrow: 60, title: 80, subtitle: 90, stat: 90 };

export function ogCardUrl({ eyebrow, title, subtitle, stat, accent } = {}) {
    if (!title) return `${SITE}/assets/og-default.png`;
    // Built by hand, not with URLSearchParams: tests load this file into bare vm contexts.
    const q = [];
    const add = (k, v, max) => { if (v) q.push(`${k}=${encodeURIComponent(String(v).slice(0, max))}`); };
    add('eyebrow', eyebrow, MAX.eyebrow);
    add('title', title, MAX.title);
    add('subtitle', subtitle, MAX.subtitle);
    add('stat', stat, MAX.stat);
    if (accent && HEX.test(accent)) q.push(`accent=${String(accent).replace('#', '').toLowerCase()}`);
    return `${SITE}/api/og?${q.join('&')}`;
}

function escOg(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
}

// Points og:image and twitter:image at `url` and gives both an alt text.
export function setOgImage(html, url, alt) {
    let out = html
        .replace(/(<meta id="ogImage"\s*property="og:image"\s*content=")[^"]*(">)/, `$1${escOg(url)}$2`)
        .replace(/(<meta id="twImage" name="twitter:image" content=")[^"]*(">)/, `$1${escOg(url)}$2`);
    if (alt) {
        out = out
            .replace(/(<meta id="ogImageAlt" property="og:image:alt" content=")[^"]*(">)/, `$1${escOg(alt)}$2`)
            .replace(/(<meta id="twImageAlt" name="twitter:image:alt" content=")[^"]*(">)/, `$1${escOg(alt)}$2`);
    }
    return out;
}

const SPORT_LABEL = { mlb: 'MLB', nfl: 'NFL', ncaaf: 'College Football', ncaab: 'College Basketball', nba: 'NBA', wnba: 'WNBA' };
const KIND_LABEL = { game: 'Game Center', team: 'Team', player: 'Player' };

// Head text for a fail-safe page, from its path alone: no upstream data, so it
// says what kind of page this is instead of the site tagline.
export function failSafeHead(pathname) {
    const segs = String(pathname || '').split('/').filter(Boolean);
    const sport = SPORT_LABEL[segs[0]];
    const kind = KIND_LABEL[segs[1]];
    if (!sport || !kind || segs.length < 3) return null;
    const what = kind === 'Game Center' ? 'live score, box score and win probability'
        : kind === 'Team' ? 'record, schedule, roster and stories'
        : 'stats, game log and splits';
    return {
        title: `${sport} ${kind} — ${what[0].toUpperCase()}${what.slice(1)} | SportStrata`,
        desc: `${sport} ${what} on SportStrata. Free, no login, no ads.`,
        image: ogCardUrl({ eyebrow: `SportStrata · ${sport}`, title: `${sport} ${kind}`, stat: what }),
        alt: `SportStrata ${sport} ${kind.toLowerCase()} card`,
    };
}
