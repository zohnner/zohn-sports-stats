// D-228 — "Latest videos" rail: our newest data videos, from /media/videos.json
// (the public entries of the KV video index). Fills every [data-clips-host]
// element; data-clips-sport / data-clips-teams narrow it, data-clips-limit
// sizes it. Renders nothing at all when there is nothing to show.
// The markup and the picking mirror tools/videos/rail.cjs, which the edge
// pages use; tests/videoRail.test.js fails if the two render differently.
const Clips = (() => {
    const SPORT_LABEL = { nfl: 'NFL', ncaaf: 'NCAAF', nba: 'NBA', ncaab: 'NCAAB', mlb: 'MLB', wnba: 'WNBA' };
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

    function ok(v) {
        return !!(v && /^[a-z0-9][a-z0-9-]{2,96}$/.test(String(v.id || '')) && SPORT_LABEL[v.sport]
            && /^\d{4}-\d{2}-\d{2}$/.test(String(v.date || '')) && typeof v.title === 'string' && v.title.trim());
    }
    function prettyDate(d) {
        const [y, m, day] = String(d).split('-').map(Number);
        return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    function pick(list, { story, teams, sport, exclude, limit = 4, fill = true, norm } = {}) {
        const all = (list || []).filter(v => ok(v) && v.id !== exclude);
        const key = t => (norm ? norm(String(t).toUpperCase()) : String(t).toUpperCase());
        const want = new Set((teams || []).map(key));
        const out = [];
        const push = v => { if (out.length < limit && !out.includes(v)) out.push(v); };
        if (story) all.filter(v => v.story === story).forEach(push);
        if (want.size) all.filter(v => (!sport || v.sport === sport) && (v.teams || []).some(t => want.has(key(t)))).forEach(push);
        if (fill) all.filter(v => !sport || v.sport === sport).forEach(push);
        return out;
    }
    function cardHtml(v) {
        return `<li class="vrail-item"><a class="vrail-card" href="${esc(`/videos/${v.id}`)}">` +
            (v.poster ? `<img class="vrail-poster" src="/media/${esc(v.id)}.jpg" alt="" loading="lazy" width="270" height="480">` : '<span class="vrail-poster vrail-poster--none"></span>') +
            `<span class="vrail-meta">${esc(SPORT_LABEL[v.sport])} · <time datetime="${esc(v.date)}">${esc(prettyDate(v.date))}</time></span>` +
            `<span class="vrail-title">${esc(v.title)}</span>` +
            `</a></li>`;
    }
    function railHtml(videos, heading) {
        if (!videos || !videos.length) return '';
        heading = heading || 'Latest videos';
        return `<section class="vrail" aria-label="${esc(heading)}">` +
            `<p class="eyebrow">${esc(heading)}</p>` +
            `<ul class="vrail-list">${videos.map(cardHtml).join('')}</ul>` +
            '<p class="vrail-foot"><a href="/videos">All videos</a> · <a href="/follow">Follow @sportstrata on TikTok</a></p>' +
            `</section>`;
    }

    let list = null;
    function load() {
        if (!list) {
            list = fetch('/media/videos.json')
                .then(r => (r.ok ? r.json() : null)).then(j => (j && Array.isArray(j.videos) ? j.videos : []))
                .catch(() => []);
        }
        return list;
    }
    async function mount(root = document) {
        const hosts = [...root.querySelectorAll('[data-clips-host]:not([data-clips-ready])')];
        if (!hosts.length) return;
        hosts.forEach(h => { h.dataset.clipsReady = '1'; });
        const videos = await load();
        hosts.forEach(h => {
            if (!h.isConnected) return;
            const sport = h.dataset.clipsSport || undefined;
            const teams = (h.dataset.clipsTeams || '').split(',').filter(Boolean);
            const picked = pick(videos, { sport, teams, limit: Number(h.dataset.clipsLimit) || 4 });
            h.innerHTML = railHtml(picked, h.dataset.clipsHeading);
        });
    }
    // A rail right after `anchor` (a sport landing's or team page's stories
    // block): that team's videos first, then the newest in the sport. Placed
    // before the stories load, so it stays put if the stories block is removed.
    async function place(anchor, { sport, teams, norm, heading, limit = 4 } = {}) {
        if (!anchor || !anchor.parentNode) return;
        const host = document.createElement('div');
        host.className = 'video-rail-host';
        anchor.after(host);
        const videos = await load();
        if (!host.isConnected) return;
        const html = railHtml(pick(videos, { sport, teams, norm, limit }), heading);
        if (html) host.innerHTML = html; else host.remove();
    }
    // D-239: a story's video row (tools/videos/rail.cjs storyPlayerHtml) opens
    // the player in place and logs one vplay:<link code> row, which carries no
    // seq, so it is never a page view or an entry. Without this script the row
    // is a link to the watch page.
    function playRow(e) {
        const row = e.target.closest && e.target.closest('.ss-vrow');
        const fig = row && row.closest('.ss-story__video');
        const video = fig && fig.querySelector('video');
        if (!video || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        fig.classList.add('is-open');
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
        const code = fig.dataset.vplay, sport = fig.dataset.sport;
        if (/^[0-9a-z]{6}$/.test(code || '') && SPORT_LABEL[sport] && navigator.sendBeacon) {
            navigator.sendBeacon('/api/track', new Blob([JSON.stringify({ sport, view: `vplay:${code}` })], { type: 'application/json' }));
        }
    }
    if (typeof document !== 'undefined') document.addEventListener('click', playRow);

    return { ok, pick, railHtml, mount, place, playRow };
})();
