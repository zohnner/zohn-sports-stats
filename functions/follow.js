// /follow — the TikTok link-in-bio page (D-220). Opened mostly from inside
// TikTok's in-app browser, so it is a standalone page, not the SPA shell: no
// script chain, no web fonts, one small stylesheet plus tokens, everything
// readable before any script runs. It shows the follow buttons, our latest
// clips (links out to TikTok, never an embedded player or a hotlinked video
// or thumbnail), a way into the site, and the weekly email (D-214's
// /api/newsletter, source "follow").
//
// TikTok links open in the same tab: TikTok's in-app browser hands a
// tiktok.com URL back to the app, and a new-tab request there can be ignored.
import clipsCore from '../tools/clips/clips-core.cjs';

const esc = clipsCore.esc;
const TITLE = 'Follow SportStrata — TikTok clips, the data behind them | SportStrata';
const DESC = 'Presser and locker-room clips, then what the data says. Follow @sportstrata on TikTok, catch the latest clips, and get the week\'s numbers by email.';
const OG_IMAGE = 'https://sportstrata.cc/api/og?eyebrow=SportStrata%20on%20TikTok&title=The%20clip%2C%20then%20what%20the%20data%20says&stat=%40sportstrata';
// Same key the site's sign-in uses (js/auth.js AUTH_TURNSTILE_SITE_KEY).
const TURNSTILE_SITE_KEY = '0x4AAAAAAEFqnc_4a6Cujlsq';

async function readRegistry(env, url) {
    try {
        const r = await env.ASSETS.fetch(new URL('/content/clips.json', url));
        return r.ok ? await r.json() : null;
    } catch (_) { return null; }
}

function profileUrl(handle) {
    return `https://www.tiktok.com/@${handle}`;
}

export function followButtonsHtml(accounts) {
    const list = (accounts || []).filter(a => a && clipsCore.ACCOUNTS.includes(a.handle));
    return list.map((a, i) =>
        `<a class="fl-follow${i === 0 ? ' fl-follow--primary' : ''}" href="${esc(profileUrl(a.handle))}" data-out="follow:${esc(a.handle)}">` +
        `<span class="fl-follow-cta">Follow @${esc(a.handle)} on TikTok</span>` +
        (a.pitch ? `<span class="fl-follow-pitch">${esc(a.pitch)}</span>` : '') +
        `</a>`).join('');
}

export function clipsSectionHtml(reg) {
    const clips = clipsCore.cleanClips(reg).slice(0, 6);
    if (!clips.length) {
        return `<section class="fl-section"><p class="fl-eyebrow">Latest clips</p>` +
            `<p class="fl-empty">The newest clips live on the profile. Tap Follow above to see them there.</p></section>`;
    }
    return clipsCore.clipsRailHtml(clips, { heading: 'Latest clips', utm: 'follow' })
        .replace(/ target="_blank" rel="noopener"/g, ' data-out="clip"')
        .replace(/<p class="clip-follow">[\s\S]*?<\/p>/, '');
}

export function renderFollowPage(reg) {
    const accounts = (reg && Array.isArray(reg.accounts) && reg.accounts.length)
        ? reg.accounts : [{ handle: 'sportstrata', label: 'SportStrata', pitch: '' }];
    return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self';">
<title>${esc(TITLE)}</title>
<meta name="description" content="${esc(DESC)}">
<link rel="canonical" href="https://sportstrata.cc/follow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SportStrata">
<meta property="og:title" content="${esc(TITLE)}">
<meta property="og:description" content="${esc(DESC)}">
<meta property="og:url" content="https://sportstrata.cc/follow">
<meta property="og:image" content="${esc(OG_IMAGE)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="SportStrata on TikTok: the clip, then what the data says">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(TITLE)}">
<meta name="twitter:description" content="${esc(DESC)}">
<meta name="twitter:image" content="${esc(OG_IMAGE)}">
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml">
<script>(function(){try{var t=localStorage.getItem('zs_theme');if(t==='light')document.documentElement.setAttribute('data-theme','light');}catch(_){}})();</script>
<link rel="stylesheet" href="/css/variables.css">
<link rel="stylesheet" href="/css/clips.css">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{background:var(--bg-base);color:var(--text-primary);font-family:var(--font-sans);line-height:1.5;min-height:100dvh}
main{max-width:30rem;margin:0 auto;padding:max(var(--space-6),env(safe-area-inset-top)) var(--space-4) max(var(--space-10),env(safe-area-inset-bottom))}
a{color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.fl-brand{display:flex;align-items:center;gap:var(--space-2);color:var(--text-primary);text-decoration:none;font-weight:700;font-size:var(--text-lg)}
.fl-brand img{width:32px;height:32px}
h1{font-size:var(--text-2xl);line-height:1.2;font-weight:700;margin:var(--space-6) 0 var(--space-2)}
.fl-dek{color:var(--text-secondary);font-size:var(--text-base);margin-bottom:var(--space-6)}
.fl-follow{display:grid;gap:var(--space-1);padding:var(--space-4);margin-bottom:var(--space-3);border:1px solid var(--border-mid);border-radius:var(--radius);background:var(--bg-surface);color:var(--text-primary);text-decoration:none;min-height:56px}
.fl-follow--primary{background:var(--accent);border-color:var(--accent);color:var(--text-on-accent)}
.fl-follow-cta{font-size:var(--text-lg);font-weight:700}
.fl-follow-pitch{font-size:var(--text-sm);opacity:.85}
.fl-section{margin:var(--space-8) 0 0}
.fl-eyebrow,.eyebrow{font-size:var(--text-xs);font-weight:800;letter-spacing:var(--tracking-eyebrow);text-transform:uppercase;color:var(--text-muted)}
.clips-rail{margin:var(--space-8) 0 0}
.fl-empty{color:var(--text-secondary);font-size:var(--text-sm);margin-top:var(--space-2)}
.fl-links{list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:var(--space-2);margin-top:var(--space-3)}
.fl-links a{display:flex;align-items:center;min-height:48px;padding:0 var(--space-3);border:1px solid var(--border-default);border-radius:var(--radius);background:var(--bg-surface);color:var(--text-primary);text-decoration:none;font-weight:600;font-size:var(--text-sm)}
.newsletter-title{font-size:var(--text-xl);font-weight:700;margin:var(--space-2) 0 var(--space-1)}
.newsletter-dek{color:var(--text-secondary);font-size:var(--text-sm);margin-bottom:var(--space-3)}
.newsletter-form{display:grid;grid-template-columns:1fr auto;gap:var(--space-2)}
.newsletter-input{min-height:48px;padding:0 var(--space-3);border:1px solid var(--border-mid);border-radius:var(--radius);background:var(--bg-surface);color:var(--text-primary);font:inherit;font-size:var(--text-base)}
.newsletter-submit{min-height:48px;padding:0 var(--space-4);border:0;border-radius:var(--radius);background:var(--accent);color:var(--text-on-accent);font:inherit;font-weight:700;cursor:pointer}
.newsletter-check,.newsletter-status{grid-column:1/-1}
.newsletter-status{font-size:var(--text-sm);color:var(--text-secondary);min-height:1.25em}
.newsletter-status--error{color:var(--color-error)}
footer{margin-top:var(--space-10);font-size:var(--text-xs);color:var(--text-muted)}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style>
</head>
<body>
<main>
<a class="fl-brand" href="/?utm_source=tiktok&amp;utm_medium=bio"><img src="/assets/icon.svg" alt="" width="32" height="32">SportStrata</a>
<h1>The clip, then what the data says.</h1>
<p class="fl-dek">Short presser and locker-room clips, then the numbers behind the story. The full data lives here on SportStrata.</p>
${followButtonsHtml(accounts)}
${clipsSectionHtml(reg)}
<section class="fl-section"><p class="fl-eyebrow">On SportStrata</p>
<ul class="fl-links">
<li><a href="/?utm_source=tiktok&amp;utm_medium=bio">Live scores</a></li>
<li><a href="/stories?utm_source=tiktok&amp;utm_medium=bio">Data stories</a></li>
<li><a href="/nfl?utm_source=tiktok&amp;utm_medium=bio">NFL</a></li>
<li><a href="/ncaaf?utm_source=tiktok&amp;utm_medium=bio">College football</a></li>
</ul></section>
<section class="fl-section" data-newsletter-source="follow"><p class="fl-eyebrow">Weekly email</p>
<noscript><p class="fl-empty">The email signup needs JavaScript. Everything else on this page works without it.</p></noscript></section>
<footer><a href="/about">About &amp; methodology</a> · Free, no login, no ads.</footer>
</main>
<script>
window._escHtml = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
window.Logger = { warn: function () {}, info: function () {}, error: function () {}, debug: function () {} };
var AUTH_TURNSTILE_SITE_KEY = ${JSON.stringify(TURNSTILE_SITE_KEY)};
</script>
<script defer src="/js/visitBeacon.js"></script>
<script defer src="/js/newsletter.js"></script>
<script>
(function () {
  function beacon(view) {
    try {
      if (!navigator.sendBeacon || typeof VisitBeacon === 'undefined') return;
      var local = null, session = null;
      try { local = window.localStorage; } catch (_) {}
      try { session = window.sessionStorage; } catch (_) {}
      var body = VisitBeacon.payload(view, { local: local, session: session, referrer: document.referrer, host: location.hostname, pathname: location.pathname, search: location.search });
      navigator.sendBeacon('/api/track', new Blob([JSON.stringify(body)], { type: 'application/json' }));
    } catch (_) {}
  }
  document.addEventListener('DOMContentLoaded', function () { beacon('follow'); });
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('[data-out]');
    if (a) beacon('follow-out:' + a.getAttribute('data-out'));
  });
  var loading = false;
  document.addEventListener('focusin', function (e) {
    if (loading || !(e.target.closest && e.target.closest('.newsletter-form'))) return;
    loading = true;
    var form = e.target.closest('.newsletter-form');
    window.__flTurnstile = function () { if (typeof _nlRenderCheck === 'function') _nlRenderCheck(form); };
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=__flTurnstile';
    s.async = true;
    document.head.appendChild(s);
  });
})();
</script>
</body>
</html>`;
}

export async function onRequestGet(context) {
    const { request, env } = context;
    let html;
    try {
        html = renderFollowPage(env && env.ASSETS ? await readRegistry(env, request.url) : null);
    } catch (_) {
        html = renderFollowPage(null);
    }
    return new Response(html, {
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'public, max-age=300',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'strict-origin-when-cross-origin',
        },
    });
}
