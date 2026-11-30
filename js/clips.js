// D-220 — "Latest clips" rail: our newest TikTok posts as links out, from
// content/clips.json. Fills every [data-clips-host] element. Renders nothing
// at all when there are no clips (the host stays empty, no placeholder).
// The markup and the validation mirror tools/clips/clips-core.cjs, which the
// edge pages use; tests/clips.test.js fails if the two render differently.
const Clips = (() => {
    const ACCOUNTS = ['sportstrata', 'checkthetape_'];
    const URL_RE = /^https:\/\/www\.tiktok\.com\/@([a-z0-9_.]+)\/video\/(\d{8,25})$/;
    const SPORT_LABEL = { nfl: 'NFL', ncaaf: 'NCAAF', nba: 'NBA', ncaab: 'NCAAB', mlb: 'MLB', wnba: 'WNBA' };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    function ok(c) {
        const m = c && URL_RE.exec(String(c.url || ''));
        return !!(m && ACCOUNTS.includes(m[1]) && c.account === m[1] && SPORT_LABEL[c.sport]
            && /^\d{4}-\d{2}-\d{2}$/.test(String(c.date || '')) && typeof c.title === 'string' && c.title.trim()
            && c.title.length <= 120);
    }
    function prettyDate(d) {
        const [y, m, day] = String(d).split('-').map(Number);
        return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    function latest(reg, limit) {
        return ((reg && Array.isArray(reg.clips)) ? reg.clips : []).filter(ok)
            .slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, limit);
    }
    function rowHtml(c, utm) {
        const href = utm ? `${c.url}?utm_source=sportstrata&utm_medium=${encodeURIComponent(utm)}` : c.url;
        return `<li class="clip-row"><a class="clip-link" href="${esc(href)}" target="_blank" rel="noopener">` +
            `<span class="clip-meta">${esc(SPORT_LABEL[c.sport] || '')} · <time datetime="${esc(c.date)}">${esc(prettyDate(c.date))}</time> · @${esc(c.account)}</span>` +
            `<span class="clip-title">${esc(c.title)}</span>` +
            `<span class="clip-go">Watch on TikTok <span aria-hidden="true">↗</span></span></a></li>`;
    }
    function railHtml(clips, heading, utm) {
        if (!clips || !clips.length) return '';
        heading = heading || 'Latest clips';
        return `<section class="clips-rail" aria-label="${esc(heading)}">` +
            `<p class="eyebrow">${esc(heading)}</p>` +
            `<ul class="clip-list">${clips.map(c => rowHtml(c, utm)).join('')}</ul>` +
            `<p class="clip-follow"><a href="/follow">Follow @sportstrata on TikTok</a></p></section>`;
    }

    let registry = null;
    function load() {
        if (!registry) {
            registry = fetch('/content/clips.json', { cache: 'no-cache' })
                .then(r => (r.ok ? r.json() : null)).catch(() => null);
        }
        return registry;
    }
    async function mount(root = document) {
        const hosts = [...root.querySelectorAll('[data-clips-host]:not([data-clips-ready])')];
        if (!hosts.length) return;
        hosts.forEach(h => { h.dataset.clipsReady = '1'; });
        const reg = await load();
        hosts.forEach(h => {
            if (!h.isConnected) return;
            h.innerHTML = railHtml(latest(reg, Number(h.dataset.clipsLimit) || 4), null, h.dataset.clipsHost);
        });
    }
    return { ok, latest, railHtml, mount };
})();
