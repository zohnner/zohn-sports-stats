// ============================================================
// GameDay (D-252) — the small moving parts that report a real game event:
// scores landing on Home, the header score strip, the score in the browser
// tab, the sliding sport pill, sorted rows that slide, swipe between sports,
// the share preview and the full-screen scoreboard.
//
// Rules (DESIGN.md Motion): every animation here answers something that just
// happened and plays once. All of it is off under prefers-reduced-motion.
// Styles: css/gameDay.css. Tests: tests/gameDay.test.js
// ============================================================
const GameDay = (() => {
    const esc = s => _escHtml(s == null ? '' : String(s));
    const $ = id => document.getElementById(id);
    const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

    function animate(el, frames, opts) {
        if (!el || !el.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
        return el.animate(frames, { duration: 150, easing: EASE, ...opts });
    }

    // ── Pure decisions ───────────────────────────────────────

    // What changed between two looks at the same card.
    // { status, away, home } → [{ type: 'score', side } | { type: 'final' }]
    function cardEvents(prev, next) {
        if (!prev || !next) return [];
        const out = [];
        if (next.away > prev.away) out.push({ type: 'score', side: 'away' });
        if (next.home > prev.home) out.push({ type: 'score', side: 'home' });
        if (prev.status === 'live' && next.status === 'final') out.push({ type: 'final' });
        return out;
    }

    // The line under a sport in the switcher. Blank when nothing is known:
    // a page that hasn't loaded a sport's games must not claim it has none.
    function sportNote(status, count) {
        if (count && count.live > 0) return `${count.live} live`;
        if (count && count.today > 0) return `${count.today} today`;
        if (!status || status.cls !== 'idle') return '';
        const starts = /starts (\w{3})/.exec(status.label || '');
        return starts ? `back ${starts[1]}` : 'offseason';
    }

    // "BUF 27, GB 30 · End of 3rd" while live; '' otherwise. Final counts only
    // when this tab watched the game go final.
    function tabTitle(m, sawLive) {
        if (!m || !m.hasScore || (m.status !== 'live' && !(m.status === 'final' && sawLive))) return '';
        return `${m.away.abbr} ${m.away.score ?? 0}, ${m.home.abbr} ${m.home.score ?? 0} · ${m.pillLabel}`;
    }

    // A question the search can answer from games already loaded, or ''.
    function searchHint(games) {
        const rank = { live: 0, upcoming: 1, final: 2 };
        const pick = (games || []).map(x => x.m).filter(m => m && m.away.short && m.home.short)
            .sort((a, b) => rank[a.status] - rank[b.status])[0];
        return pick ? `Try “${pick.away.short} at ${pick.home.short}”` : '';
    }

    // -1 previous sport, 1 next, 0 not a swipe: far enough, and clearly sideways.
    function swipeDir(dx, dy) {
        return Math.abs(dx) >= 80 && Math.abs(dx) > 2.5 * Math.abs(dy) ? (dx < 0 ? 1 : -1) : 0;
    }

    // Games for the full-screen board: live, then today's, then (an empty
    // day) the latest finals. At most `cap`.
    function boardGames(entries, now, cap = 24) {
        // The board's day turns over at 4 AM Eastern, so a late final stays up overnight.
        const day = x => new Date(x - 4 * 3600 * 1000).toLocaleDateString('en-US', { timeZone: 'America/New_York' });
        const today = day(now);
        const live = entries.filter(e => e.m.status === 'live');
        const rest = entries.filter(e => e.m.status !== 'live' && e.ts && day(e.ts) === today).sort((a, b) => a.ts - b.ts);
        const picked = [...live, ...rest];
        return (picked.length ? picked : entries.filter(e => e.m.status === 'final').sort((a, b) => b.ts - a.ts)).slice(0, cap).map(e => e.m);
    }

    // ── Scores landing on Home ───────────────────────────────

    const _seen = new Map();
    function readCard(card) {
        const score = [...card.querySelectorAll('.hgc-score')].map(e => parseInt(e.textContent, 10) || 0);
        return { status: card.dataset.gameStatus, away: score[0] || 0, home: score[1] || 0 };
    }
    // Call after the grid re-renders. The first look at a card only records it.
    function land(grid) {
        if (!grid) return;
        grid.querySelectorAll('.home-game-card--strata').forEach(card => {
            const now = readCard(card), prev = _seen.get(card.dataset.gameKey);
            _seen.set(card.dataset.gameKey, now);
            cardEvents(prev, now).forEach(ev => {
                if (ev.type === 'score') {
                    landScore(card.querySelectorAll('.hgc-row')[ev.side === 'away' ? 0 : 1]);
                    animate(card.querySelector('.hgc-dot'), [{ scale: 2.4 }, { scale: 1 }], { duration: 400 });
                } else {
                    animate(card.querySelector('.hgc-pill'), [{ opacity: 0 }, { opacity: 1 }], { duration: 260 });
                    animate(card.querySelector('.hgc-headline'), [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 120, fill: 'backwards' });
                }
            });
        });
        watchFlow(grid);
    }
    function landScore(row) {
        if (!row) return;
        const sweep = document.createElement('span');
        sweep.className = 'gd-sweep';
        const run = animate(row.querySelector('.hgc-score'), [{ transform: 'rotateX(-90deg)' }, { transform: 'none' }], { duration: 240 });
        if (!run) return;
        row.prepend(sweep);
        animate(sweep, [{ transform: 'translateX(-101%)' }, { transform: 'none', offset: 0.45 }, { transform: 'translateX(101%)' }], { duration: 650 });
        setTimeout(() => sweep.remove(), 650);
    }

    // ── Lead line: fetch a game's scores once, then keep up ──

    const REFETCH = 5 * 60 * 1000;
    const _flow = new Map();   // key → { pts, at, status } (pts null: no usable record)
    const _drawn = new Map();  // key → { m, opts } as last drawn
    const _loading = new Map();

    // Scoring points for a card: undefined = not loaded yet, null = none to be had.
    function pointsOf(m, opts) {
        if (opts) _drawn.set(m.key, { m, opts });
        if (!GameStrata.needsPlays(m.sport)) return null;
        let f = _flow.get(m.key);
        if (!f && m.status === 'final') {
            const pts = ApiCache.get('flow_' + m.key);
            if (pts) _flow.set(m.key, f = { pts, at: Date.now(), status: 'final' });
        }
        if (!f) return undefined;
        if (!f.pts) return null;
        if (f.status === 'final') return f.pts;
        // Watched live: carry the line to what the scoreboard says now.
        const next = GameStrata.extend(m, f.pts);
        if (next) f.pts = next; else f.at = 0;
        return f.pts;
    }
    function loadPoints(m) {
        if (!GameStrata.needsPlays(m.sport)) return Promise.resolve(null);
        const f = _flow.get(m.key);
        if (f && f.status === m.status && (f.pts && m.status === 'final' || Date.now() - f.at < REFETCH)) return Promise.resolve(f.pts);
        if (_loading.has(m.key)) return _loading.get(m.key);
        const run = _espnFetch(`/api/${m.sport}?path=/summary&event=${encodeURIComponent(m.id)}`)
            .then(r => { if (!r.ok) throw new Error('summary ' + r.status); return r.json(); })
            .then(d => GameStrata.points(m.sport, d))
            .catch(err => { Logger.warn(`Lead line: no scores for ${m.key}`, err, 'FLOW'); return null; })
            .then(pts => {
                // Keep a line already drawn over a failed refresh.
                _flow.set(m.key, { pts: pts || (f && f.pts) || null, at: Date.now(), status: m.status });
                if (pts && m.status === 'final') ApiCache.set('flow_' + m.key, pts, ApiCache.TTL.DAILY);
                _loading.delete(m.key);
                return _flow.get(m.key).pts;
            });
        _loading.set(m.key, run);
        return run;
    }
    // Put the line, headline and label into a card already on the page.
    function redraw(key) {
        const d = _drawn.get(key);
        if (!d) return;
        document.querySelectorAll(`.home-game-card--strata[data-game-key="${CSS.escape(key)}"]`).forEach(card => {
            const parts = Scorebug.cardParts(d.m, d.opts);
            const flow = card.querySelector('.hgc-flow'), head = card.querySelector('.hgc-head');
            if (flow) flow.outerHTML = parts.flow;
            if (head) head.outerHTML = parts.headHtml;
            card.setAttribute('aria-label', parts.label);
            [...card.querySelectorAll('.hgc-row')].forEach((r, i) => r.style.setProperty('--sweep', parts.pair[i ? 'home' : 'away'].fill));
        });
    }
    let _io = null;
    // Only cards near the screen cost a request.
    function watchFlow(grid) {
        if (_io) _io.disconnect();
        const go = key => { const d = _drawn.get(key); if (d) loadPoints(d.m).then(() => redraw(key)); };
        const cards = [...grid.querySelectorAll('.home-game-card--strata')].filter(c => c.querySelector('.hgc-flow') && !c.dataset.gameKey.startsWith('mlb-'));
        if (typeof IntersectionObserver === 'undefined') { cards.forEach(c => go(c.dataset.gameKey)); return; }
        _io = new IntersectionObserver((seen, io) => seen.forEach(e => {
            if (e.isIntersecting) { io.unobserve(e.target); go(e.target.dataset.gameKey); }
        }), { rootMargin: '200px' });
        cards.forEach(c => _io.observe(c));
    }
    // Mouse over a line: the score at that moment, in the card's footer.
    let _reading = null;
    function readFlow(e) {
        const flow = e.pointerType === 'mouse' && e.target.closest ? e.target.closest('.home-game-card .hgc-flow') : null;
        if (_reading && _reading !== flow) {
            const out = _reading.closest('.home-game-card')?.querySelector('.hgc-read');
            if (out) out.textContent = '';
            _reading.querySelector('.hgc-flow-cursor')?.remove();
        }
        _reading = flow;
        if (!flow) return;
        const card = flow.closest('.home-game-card'), plot = flow.querySelector('.hgc-flow-plot');
        const d = _drawn.get(card.dataset.gameKey), box = plot.getBoundingClientRect();
        const x = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
        const text = d ? GameStrata.readAt(d.m, pointsOf(d.m), x) : '';
        if (!text) return;
        let cur = plot.querySelector('.hgc-flow-cursor');
        if (!cur) { cur = document.createElement('i'); cur.className = 'hgc-flow-cursor'; plot.appendChild(cur); }
        cur.style.left = x * 100 + '%';
        card.querySelector('.hgc-read').textContent = text;
    }

    // ── A Scores page: every game in the card Home uses, by day ──
    // o.normalize(g) → model; o.card(g, m): extra renderScoreCard options;
    // o.picked: a week chosen by hand, or 'day' for a page of one date; o.slateHigh: say so when a game was the week's highest.
    function renderSlate(host, games, o) {
        const models = new Map(games.map(g => [g, o.normalize(g)]));
        const slateHigh = o.slateHigh ? GameStrata.slateHigh([...models.values()]) : null;
        host.innerHTML = `<div class="scores-slate"><div class="scores-days">${Scorebug.daySections(games, Date.now(), o.picked).map(s => `
            <section class="scores-day" style="--n:${s.games.length}">
                ${s.label ? `<h2 class="nfl-gameday-head${s.live ? '' : ' nfl-gameday-head--sub'}">${s.live ? GameKit.statePill('live', 'Live now') + ' ' : ''}${esc(s.label)}</h2>` : ''}
                <div class="home-today-grid home-today-grid--strata scores-grid">${s.games.map(g => {
                    const m = models.get(g);
                    return Scorebug.renderScoreCard(m, { strata: true, slateHigh, pointsOf, go: `${m.sport}-game-${m.id}`, ...(o.card ? o.card(g, m) : {}) });
                }).join('')}</div>
            </section>`).join('')}</div></div>`;
        land(host);
    }

    // ── Sport switcher ───────────────────────────────────────

    let _pillRect = null;
    function notes() {
        document.querySelectorAll('#sportSwitch .sport-switch-btn').forEach(b => {
            let el = b.querySelector('.sport-switch-note');
            if (!el) { el = document.createElement('span'); el.className = 'sport-switch-note'; b.appendChild(el); }
            let text = '';
            try { text = sportNote(_sportPickerStatus(b.dataset.sport), _sportPickerCounts()[b.dataset.sport]); } catch (_) { /* app.js not loaded yet */ }
            el.textContent = text;
            el.classList.toggle('sport-switch-note--live', / live$/.test(text));
        });
    }
    // Call after the switcher re-renders: the pill travels from where it was.
    function slidePill() {
        notes();
        const wrap = $('sportSwitch'), on = wrap && wrap.querySelector('.sport-switch-btn--active');
        const from = _pillRect;
        const box = on && on.offsetWidth ? { x: on.offsetLeft, w: on.offsetWidth } : null;
        _pillRect = box;
        if (!from || !box || from.x === box.x || getComputedStyle(wrap).flexDirection === 'column') return;
        const ghost = document.createElement('i');
        ghost.className = 'gd-pill';
        ghost.style.cssText = `left:${box.x}px;width:${box.w}px;top:${on.offsetTop}px;height:${on.offsetHeight}px`;
        const run = animate(ghost, [{ transform: `translateX(${from.x - box.x}px)`, width: `${from.w}px` }, { transform: 'none', width: `${box.w}px` }]);
        if (!run) return;
        wrap.prepend(ghost);
        on.classList.add('sport-switch-btn--arriving');
        setTimeout(() => { ghost.remove(); on.classList.remove('sport-switch-btn--arriving'); }, 150);
    }

    // ── Logo: home, or refresh when already there ────────────

    const MARK = [[300, 296, 480], [300, 418, 165], [300, 540, 480], [615, 662, 165], [300, 784, 480]];
    let _refreshedAt = 0;
    async function brand() {
        if (AppState.currentView !== 'home' || location.pathname !== '/') { navigateTo('home'); return; }
        window.scrollTo({ top: 0, behavior: 'instant' });
        if (Date.now() - _refreshedAt < 5000) return;
        _refreshedAt = Date.now();
        shiftMark();
        await _updateHomeTicker({ live: true, force: true }).catch(() => {});
        if (AppState.currentView === 'home') _loadHomeTodayGames({ guestsSettled: true });
    }
    function shiftMark() {
        const img = document.querySelector('.brand-logo-img');
        if (!img || !/icon\.svg/.test(img.src) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const mark = document.createElement('span');
        mark.className = 'gd-mark';
        mark.innerHTML = `<svg viewBox="180 218 720 720" width="40" height="40" aria-hidden="true">${MARK.map((r, i) =>
            `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="76" rx="28" class="${i === 2 ? 'gd-mark-mid' : ''}"/>`).join('')}</svg>`;
        img.after(mark);
        img.style.visibility = 'hidden';
        [0, 315, 0, -315, 0].forEach((x, i) => x && animate(mark.querySelectorAll('rect')[i],
            [{ transform: 'none' }, { transform: `translateX(${x}px)`, offset: 0.3 }, { transform: `translateX(${x}px)`, offset: 0.65 }, { transform: 'none' }], { duration: 700, easing: 'ease-in-out' }));
        setTimeout(() => { mark.remove(); img.style.visibility = ''; }, 720);
    }

    // ── Sorted rows slide ────────────────────────────────────

    // rowsOf() returns the rows before and after `render`; keyOf names a row.
    function slideRows(rowsOf, keyOf, render) {
        const before = new Map([...rowsOf()].map(r => [keyOf(r), r.getBoundingClientRect().top]));
        render();
        const vh = window.innerHeight;
        // Measure every row before animating any, so layout is read once.
        [...rowsOf()].map(r => [r, r.getBoundingClientRect().top]).filter(([, top]) => top > -80 && top < vh).forEach(([r, top]) => {
            const was = before.get(keyOf(r));
            if (was === undefined) { animate(r, [{ opacity: 0 }, { opacity: 1 }], { duration: 220 }); return; }
            // A row from far down the table enters from just past the edge.
            const dy = Math.max(-vh, Math.min(vh, was - top));
            if (dy) animate(r, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 220 });
        });
    }

    // ── The game on screen: header strip, tab title, share ───

    let _game = null;      // { view, m, sawLive }
    const NORM = { nfl: 'normalizeNFLGame', ncaaf: 'normalizeNCAAFGame', nba: 'normalizeNBAGame', ncaab: 'normalizeNCAABGame', wnba: 'normalizeWNBAGame' };

    // ESPN /summary header.competitions[0] → the Scorebug model.
    function fromEspn(sport, id, comp, home, away) {
        const type = (comp.status && comp.status.type) || {};
        const side = c => {
            const t = c.team || {}, rec = (c.record || c.records || []);
            return {
                abbr: t.abbreviation, name: t.displayName || t.name, // /summary has no shortDisplayName; a college is known by its school, not its nickname.
                short: t.shortDisplayName || (/^ncaa/.test(sport) && t.location) || t.name || t.abbreviation,
                score: parseInt(c.score, 10) || 0, winner: c.winner === true, logo: (t.logos && t.logos[0] && t.logos[0].href) || t.logo || '',
                color: t.color, altColor: t.alternateColor, rank: c.rank >= 1 && c.rank <= 25 ? c.rank : null,
                record: Array.isArray(rec) && rec[0] ? (rec[0].summary || rec[0].displayValue || '') : '',
            };
        };
        const text = type.shortDetail || type.detail || '';
        const m = Scorebug[NORM[sport]]({
            id, date: comp.date, statusText: text, isLive: type.state === 'in', isFinal: type.state === 'post',
            linescores: { home: _espnLinescores(home), away: _espnLinescores(away) }, homeTeam: side(home), awayTeam: side(away),
        });
        if (m.status === 'live' && text) m.pillLabel = text;
        return m;
    }

    // Called by every game viewer each time its header renders.
    function show(m) {
        if (!m) return;
        const view = AppState.currentView;
        const prev = _game && _game.view === view ? _game : null;
        _game = { view, m, sawLive: m.status === 'live' || !!(prev && prev.sawLive) };
        const title = tabTitle(m, _game.sawLive);
        if (title) document.title = title;
        const bar = document.querySelector('.nlg-topbar');
        if (bar && !bar.querySelector('.gd-share') && m.hasScore) {
            const b = document.createElement('button');
            b.type = 'button'; b.className = 'gd-share'; b.textContent = 'Share';
            b.addEventListener('click', () => shareGame(b));
            bar.appendChild(b);
        }
        strip();
    }
    function strip() {
        const row = document.querySelector('.header-ticker');
        if (!row) return;
        let el = $('gameStrip');
        const on = _game && AppState.currentView === _game.view && pastHeader();
        if (!on) { if (el) { el.classList.remove('gd-strip--on'); el.inert = true; } return; }
        if (!el) {
            el = document.createElement('div');
            el.id = 'gameStrip'; el.className = 'gd-strip';
            el.addEventListener('click', () => window.scrollTo({ top: 0, behavior: _scrollBehavior() }));
            row.appendChild(el);
        }
        const m = _game.m;
        const sig = [m.key, m.away.score, m.home.score, m.pillLabel, m.status].join('|');
        if (el.dataset.sig !== sig) {
            el.dataset.sig = sig;
            const side = s => `<span class="gd-strip-team">${s.logo ? `<img src="${esc(s.logo)}" alt="" data-hide-on-error>` : ''}<span>${esc(s.abbr)}</span>${m.hasScore ? `<b>${esc(s.score ?? 0)}</b>` : ''}</span>`;
            el.innerHTML = `<button type="button" class="gd-strip-btn" aria-label="Back to the top of ${esc(m.away.abbr)} at ${esc(m.home.abbr)}">${side(m.away)}<span class="hgc-pill hgc-pill--${m.pillCls}">${esc(m.pillLabel)}</span>${side(m.home)}</button>`;
        }
        el.inert = false;
        // Next frame, so a strip built just now still slides in.
        requestAnimationFrame(() => el.classList.add('gd-strip--on'));
    }
    function pastHeader() {
        const head = document.querySelector('#main .nlg-header, #main .lg-live-page .lg-header');
        const top = document.querySelector('body > header');
        return !!head && !!top && head.getBoundingClientRect().bottom < top.getBoundingClientRect().bottom;
    }
    // navigateTo calls this: the strip belongs to one view.
    function leave() { _game = null; strip(); }

    // ── Share: see the card before it goes ───────────────────

    // Resolves true when the image was shared or saved, false when closed.
    async function previewShare(blob, fileName, meta) {
        // data:, not blob: — the CSP's img-src allows only the former.
        const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
        const file = new File([blob], fileName, { type: 'image/png' });
        const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
        return new Promise(resolve => {
            const dlg = document.createElement('dialog');
            dlg.className = 'gd-sheet';
            dlg.setAttribute('aria-label', 'Share this card');
            dlg.innerHTML = `<img src="${src}" alt="${esc((meta && (meta.text || meta.title)) || 'Card preview')}">
                <div class="gd-sheet-actions">
                    ${canShare ? '<button type="button" class="gd-sheet-btn gd-sheet-btn--main" data-do="share">Share</button>' : ''}
                    <button type="button" class="gd-sheet-btn${canShare ? '' : ' gd-sheet-btn--main'}" data-do="save">Save image</button>
                    <button type="button" class="gd-sheet-btn" data-do="close">Close</button>
                </div>`;
            let done = false;
            dlg.addEventListener('click', async e => {
                if (e.target === dlg) { dlg.close(); return; }
                const act = e.target.closest('[data-do]')?.dataset.do;
                if (act === 'share') {
                    try { await navigator.share({ files: [file], ...(meta || {}) }); done = true; }
                    catch (err) {
                        if (err && err.name === 'AbortError') return;
                        Logger.warn('navigator.share failed, falling back to download', err, 'SHARE');
                        _shcDownloadBlob(blob, fileName); done = true;
                    }
                } else if (act === 'save') { _shcDownloadBlob(blob, fileName); done = true; }
                if (act) dlg.close();
            });
            dlg.addEventListener('close', () => { dlg.remove(); resolve(done); });
            document.body.appendChild(dlg);
            dlg.showModal();
            animate(dlg, [{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }]);
        });
    }

    // The game card as a 600x315 image: both teams, the lead line, the headline.
    function gameCard(m, pts) {
        const el = document.createElement('div');
        el.className = 'shc-card gd-card';
        const head = GameStrata.headline(m, { points: pts });
        const row = s => `<div class="gd-card-row${m.status === 'final' && !s.winner && (m.away.winner || m.home.winner) ? ' gd-card-row--lost' : ''}">
                ${s.logo ? `<span class="gd-card-logo"><img src="${esc(s.logo)}" crossorigin="anonymous" alt=""></span>` : ''}
                <span class="gd-card-name">${s.rank ? `<small>${esc(s.rank)}</small> ` : ''}${esc(s.short || s.name)}</span><span class="gd-card-score">${esc(s.score ?? 0)}</span></div>`;
        // The card is always dark, whatever the site's theme.
        el.innerHTML = `${row(m.away)}${Scorebug.flowHtml(m, pts, GameStrata.colors(m, '#0f182a'))}${row(m.home)}
            <div class="gd-card-head">${esc(head ? head.text : m.pillLabel)}</div>
            <div class="gd-card-foot">${head ? `${esc(m.pillLabel)} · ` : ''}SportStrata · ${esc(typeof SITE_DOMAIN !== 'undefined' ? SITE_DOMAIN : location.hostname)}</div>`;
        return el;
    }
    async function shareGame(btn) {
        if (!_game || btn.disabled) return;
        const m = _game.m;
        btn.disabled = true;
        await loadPoints(m);
        btn.disabled = false;
        const line = `${m.away.abbr} ${m.away.score ?? 0}, ${m.home.abbr} ${m.home.score ?? 0}`;
        shareCardElement({ cardEl: gameCard(m, pointsOf(m) ?? null), fileName: `${m.away.abbr}-${m.home.abbr}-sportstrata.png`.toLowerCase(), title: line, text: `${line} (${m.pillLabel})`, btn });
    }

    // ── Follow stars take the team's color ───────────────────

    // A team color that reads as an icon on a card (3:1), or ''.
    function starColor(sport, abbr) {
        let c = null;
        if (sport === 'mlb' && typeof getMLBTeamColors === 'function') c = getMLBTeamColors(abbr);
        else {
            const t = (AppState[sport + 'Games'] || []).flatMap(g => [g.homeTeam, g.awayTeam]).find(x => x && x.abbr === abbr);
            const own = sport === 'nfl' && typeof getNFLTeamColor === 'function' ? getNFLTeamColor(abbr) : null;
            c = { primary: own || (t && t.color ? '#' + t.color : null), secondary: t && t.altColor ? '#' + t.altColor : null };
        }
        const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg-surface').trim();
        return [c && c.primary, c && c.secondary].find(x => /^#[0-9a-f]{6}$/i.test(x || '') && _contrastRatio(x, bg) >= 3) || '';
    }
    // Theme change: team colors are picked against the card, so pick again.
    function retheme() { tintStars(); _drawn.forEach((_, key) => redraw(key)); }
    function tintStars(root) {
        (root || document).querySelectorAll('.auth-follow-star--active[data-follow-type="team"]').forEach(s => {
            const c = starColor(s.dataset.followSport, s.dataset.followId);
            if (c) s.style.setProperty('--star', c); else s.style.removeProperty('--star');
        });
    }

    // ── Swipe between sports (touch, section pages only) ─────

    function initSwipe() {
        const main = $('main');
        if (!main) return;
        let start = null;
        const sideScroller = el => {
            for (let n = el; n && n !== main; n = n.parentElement) {
                if (n.scrollWidth > n.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true;
            }
            return false;
        };
        main.addEventListener('touchstart', e => {
            const t = e.touches[0];
            const sport = _sportOfView(AppState.currentView);
            // The screen edges belong to the browser's own Back gesture.
            start = e.touches.length === 1 && sport && _viewSection(AppState.currentView) && SPORTS.some(s => s.id === sport)
                && t.clientX > 28 && t.clientX < window.innerWidth - 28
                && !e.target.closest('input, select, textarea, canvas, [role="slider"]') && !sideScroller(e.target)
                ? { x: t.clientX, y: t.clientY, sport } : null;
        }, { passive: true });
        main.addEventListener('touchmove', e => {
            if (!start) return;
            const dx = e.touches[0].clientX - start.x, dy = e.touches[0].clientY - start.y;
            if (e.touches.length > 1 || Math.abs(dy) > 60) { settle(); start = null; return; }
            if (Math.abs(dx) > 24 && Math.abs(dx) > 2.5 * Math.abs(dy)) $('playersGrid')?.style.setProperty('translate', `${Math.round(dx * 0.35)}px`);
        }, { passive: true });
        const settle = () => $('playersGrid')?.style.removeProperty('translate');
        main.addEventListener('touchcancel', () => { settle(); start = null; }, { passive: true });
        main.addEventListener('touchend', e => {
            if (!start) return;
            settle();
            const t = e.changedTouches[0], dir = swipeDir(t.clientX - start.x, t.clientY - start.y);
            const next = dir && SPORTS[SPORTS.findIndex(s => s.id === start.sport) + dir];
            start = null;
            if (!next) return;
            _goSport(next.id);
            animate($('playersGrid'), [{ opacity: 0, transform: `translateX(${dir * 40}px)` }, { opacity: 1, transform: 'none' }]);
        }, { passive: true });
    }

    // ── Scoreboard mode: one screen, big digits ──────────────

    let _board = null;
    async function boardLoad() {
        const entries = [];
        await Promise.all(_homeTabSports().map(async sp => {
            if (_homeSportIsOff(sp)) return;
            try {
                const cfg = sp === 'mlb' ? { fetch: () => fetchMLBSchedule(1), normalize: Scorebug.normalizeMLBGame } : _homeSportTabCfg(sp);
                const live = (AppState[sp + 'Games'] || []).some(g => g.isLive);
                const games = await cfg.fetch(live ? { fresh: true } : {});
                if (sp !== 'mlb') AppState[sp + 'Games'] = games;
                games.forEach(g => entries.push({ m: cfg.normalize(g), ts: new Date(g.date || g.gameDate || NaN).getTime() || 0 }));
            } catch (err) { Logger.warn(`Scoreboard mode: ${sp} failed`, err, 'SCOREBOARD'); }
        }));
        return boardGames(entries, Date.now());
    }
    function boardDraw() {
        if (!_board) return;
        const cols = Math.max(1, Math.floor(window.innerWidth / 420));
        const per = cols * Math.max(1, Math.floor((window.innerHeight - 80) / 230));
        const pages = Math.max(1, Math.ceil(_board.games.length / per));
        _board.page %= pages;
        _board.el.style.setProperty('--cols', Math.min(cols, _board.games.length || 1));
        const side = (m, s, k) => `<div class="gd-board-row"${m.status === 'final' && s.winner ? (c => ` style="background:${esc(c.fill)};color:${c.ink}"`)(GameStrata.colors(m)[k]) : ''}>
            <span class="gd-board-logo">${s.logo ? `<img src="${esc(s.logo)}" alt="" data-hide-on-error>` : ''}</span><span class="gd-board-abbr">${esc(s.abbr)}</span><span class="gd-board-score">${m.hasScore ? esc(s.score ?? 0) : ''}</span></div>`;
        _board.el.querySelector('.gd-board-grid').innerHTML = _board.games.length
            ? _board.games.slice(_board.page * per, (_board.page + 1) * per).map(m => `<div class="gd-board-game">${side(m, m.away, 'away')}${side(m, m.home, 'home')}<span class="hgc-pill hgc-pill--${m.pillCls}">${esc(m.pillLabel)}</span></div>`).join('')
            : `<p class="gd-board-empty">${_board.loaded ? 'Quiet night. No games on any board.' : 'Loading scores…'}</p>`;
        _board.el.querySelector('.gd-board-page').textContent = pages > 1 ? `${_board.page + 1} of ${pages}` : '';
    }
    async function scoreboard() {
        if (_board) return;
        const el = document.createElement('dialog');
        el.className = 'gd-board';
        el.setAttribute('aria-label', 'Scoreboard');
        el.innerHTML = `<div class="gd-board-bar"><span class="gd-board-title">SportStrata</span><span class="gd-board-page"></span><button type="button" class="gd-sheet-btn" data-do="close">Close</button></div><div class="gd-board-grid"></div>`;
        const board = _board = { el, games: [], page: 0, loaded: false, timers: [], lock: null };
        const refresh = async () => { const games = await boardLoad(); if (_board !== board) return; board.games = games; board.loaded = true; boardDraw(); };
        el.querySelector('[data-do]').addEventListener('click', () => el.close());
        el.addEventListener('close', () => {
            board.timers.forEach(clearInterval);
            window.removeEventListener('resize', boardDraw);
            if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
            if (board.lock) board.lock.release().catch(() => {});
            el.remove(); _board = null;
        });
        document.body.appendChild(el);
        el.showModal();
        el.requestFullscreen?.().catch(() => {});
        // Keep a TV awake where the browser allows it.
        navigator.wakeLock?.request('screen').then(l => { if (_board === board) board.lock = l; else l.release(); }).catch(() => {});
        window.addEventListener('resize', boardDraw);
        boardDraw();
        board.timers.push(setInterval(() => { if (!document.hidden) refresh(); }, 30000), setInterval(() => { board.page++; boardDraw(); }, 12000));
        await refresh();
    }

    function init() {
        let queued = false;
        window.addEventListener('scroll', () => {
            if (!_game || queued) return;
            queued = true;
            requestAnimationFrame(() => { queued = false; strip(); });
        }, { passive: true });
        document.addEventListener('pointermove', readFlow, { passive: true });
        window.addEventListener('ss:follow-changed', () => tintStars());
        initSwipe();
    }

    return { init, land, renderSlate, pointsOf, retheme, notes, slidePill, brand, slideRows, fromEspn, show, leave, previewShare, shareGame, gameCard, starColor, tintStars, scoreboard,
        _pure: { cardEvents, sportNote, tabTitle, searchHint, swipeDir, boardGames }, searchHint };
})();
if (typeof window !== 'undefined') window.GameDay = GameDay;
