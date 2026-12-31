// ============================================================
// Navigation — tab routing, hash-based history, breadcrumb
// ============================================================

function setupNavigation() {
    const searchBox   = document.getElementById('searchBox');
    const searchClear = document.getElementById('searchClear');

    if (!searchBox) {
        Logger.error('Search box not found', undefined, 'NAV');
        return;
    }

    // Tab clicks — sub-nav items are re-rendered per sport, so they're handled by
    // delegation (below); everything else is bound directly.
    // Bind only "standalone" nav-tabs directly; the sub-nav, bottom-nav and menu
    // panel are re-rendered per sport, so they use delegation (handlers survive
    // regeneration). Binding regenerated buttons directly would leave them dead.
    document.querySelectorAll('.nav-tab').forEach(tab => {
        if (tab.closest('#subNav') || tab.closest('#bottomNav') || tab.closest('#menuPanel')) return;
        // The ticker's SCORES button has its own handler (setupTickerNav, js/app.js);
        // binding it here too navigated twice, the second time to a stale data-view.
        if (tab.id === 'tickerScoresBtn') return;
        tab.addEventListener('click', () => navigateWithTransition(tab.dataset.view));
    });
    document.getElementById('subNav')?.addEventListener('click', e => {
        const parent = e.target.closest('.sub-nav-parent');
        if (parent) { e.stopPropagation(); _toggleSubNavMenu(parent); return; }
        const t = e.target.closest('.nav-tab[data-view]');
        if (t) { _closeSubNavMenus(); navigateWithTransition(t.dataset.view); }
    });
    document.addEventListener('click', e => { if (!e.target.closest('.sub-nav-cat')) _closeSubNavMenus(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') _closeSubNavMenus(); });
    window.addEventListener('scroll', () => _closeSubNavMenus(), { passive: true });
    document.getElementById('bottomNav')?.addEventListener('click', e => {
        if (e.target.closest('.bottom-more')) {
            e.stopPropagation();
            const panel = document.getElementById('menuPanel');
            (panel && panel.hidden) ? _openMenu() : _closeMenu();
            return;
        }
        const t = e.target.closest('.nav-tab[data-view]');
        if (t) navigateWithTransition(t.dataset.view);
    });
    document.getElementById('menuPanel')?.addEventListener('click', e => {
        const go = e.target.closest('[data-sport-go]');
        if (go) { _goSport(go.dataset.sportGo); _closeMenu(); return; }
        const t = e.target.closest('.nav-tab[data-view]');
        if (t) { _closeMenu(); navigateWithTransition(t.dataset.view); }
    });
    // Delegated so a re-rendered (data-driven) switcher keeps working — D-026.
    document.querySelector('.sport-switch')?.addEventListener('click', e => {
        const b = e.target.closest('.sport-switch-btn[data-sport]');
        if (!b) return;
        const sp = b.dataset.sport;
        // From a neutral view like Home, AppState.currentSport may already equal
        // sp — it defaults to 'mlb' and stays wherever it was last set even while
        // the visible switcher shows nothing active — which made switchSport()
        // early-return and silently do nothing on click. Same fix
        // _renderSportPicker's card click handler (app.js) already applies.
        _goSport(sp);
        _closeSportSwitchMenu();
    });

    initMenu();
    _initSportSwitchMenu();
    if (typeof initGlobalSearch === 'function') initGlobalSearch();

    // Search (debounced) — MLB does local filter over its own players view.
    // The old bare 'players' (NBA) branch removed here (D-161 follow-up
    // cleanup, 2026-09-14) — searchPlayers() lived in the now-deleted
    // js/players.js/playerDetail.js cluster's reachable-only-via-dead-view
    // path.
    const handleSearch = debounce(async e => {
        const val = e.target.value;
        if (searchClear) searchClear.style.display = val ? 'block' : 'none';
        if (AppState.currentView === 'mlb-players') {
            filterMLBPlayers(val);
        }
    }, 300);
    searchBox.addEventListener('input', handleSearch);

    searchClear?.addEventListener('click', () => {
        searchBox.value = '';
        searchClear.style.display = 'none';
        if (AppState.currentView === 'mlb-players') filterMLBPlayers('');
    });

    // Remember where the reader is on each page so Back/Forward can return there.
    window.addEventListener('scroll', _noteScroll, { passive: true });

    // Browser back / forward
    window.addEventListener('popstate', e => {
        const s = e.state;
        _queueScrollRestore();
        // Null state = address-bar hash edit or a history entry we didn't
        // write. Route through the hash router (sport-aware) — blindly going
        // home here caused cross-sport chimera states (D-038 V2).
        if (!s)                  { _loadFromHash(); return; }
        // 'player'/'team'/'team-game' branches removed here (D-161 follow-up
        // cleanup, 2026-09-14) -- their targets (js/playerDetail.js's
        // showPlayerDetail, js/teams.js's showTeamDetail/showTeamGameDetail)
        // no longer exist. A stale pre-revival history entry hitting this
        // falls through to the generic sport-prefix branch below, which
        // treats an unrecognized bare view as 'nba' and lands on nba-home --
        // graceful, not a thrown error.
        if (s.view === 'mlb-player') {
            // Restore MLB player detail — ensure sport is set correctly
            if (AppState.currentSport !== 'mlb') {
                AppState.currentSport = 'mlb';
                _applySportUI('mlb');
            }
            showMLBPlayerDetail(s.id, s.group || 'hitting');
            return;
        }
        if (s.view === 'mlb-team') {
            if (AppState.currentSport !== 'mlb') {
                AppState.currentSport = 'mlb';
                _applySportUI('mlb');
            }
            _restoreMLBTeamDetail(s.id);
            return;
        }
        if (s.view === 'mlb-scorecard') {
            if (AppState.currentSport !== 'mlb') {
                AppState.currentSport = 'mlb';
                _applySportUI('mlb');
            }
            if (typeof _restoreMLBScorecard === 'function') _restoreMLBScorecard(s.gameId);
            return;
        }
        // Ensure sport UI matches the restored view's sport prefix
        if (typeof s.view === 'string') {
            const sportFromView = s.view.startsWith('mlb-') ? 'mlb'
                : s.view.startsWith('nfl-') ? 'nfl'
                : s.view.startsWith('ncaaf-') ? 'ncaaf'
                : s.view.startsWith('ncaab-') ? 'ncaab'
                : s.view.startsWith('wnba-') ? 'wnba'
                : s.view.startsWith('nhl-') ? 'nhl'
                : s.view.startsWith('nba-') ? 'nba'
                : 'nba';
            if (AppState.currentSport !== sportFromView) {
                AppState.currentSport = sportFromView;
                _applySportUI(sportFromView);
            }
        }
        navigateWithTransition(s.view, false);
    });

    // Apply correct sport UI before hash routing (default sport is mlb)
    _applySportUI(AppState.currentSport);

    // Followed-teams rail (D-103) — rendered once at boot, not on every sport switch
    // (its content is cross-sport and doesn't change when the active sport does; a
    // render-per-switch would also mean redundant _dashTodayGamesFor fetches on rapid
    // sport switching). Re-rendered only when the follow set itself actually changes.
    if (typeof _renderFavRail === 'function') _renderFavRail();
    window.addEventListener('ss:follow-changed', () => {
        if (typeof _renderFavRail === 'function') _renderFavRail();
    });

    // Load from URL hash on first visit
    _loadFromHash();
}

// ── Menu panel ───────────────────────────────────────────────

function initMenu() {
    const btn   = document.getElementById('menuBtn');
    const panel = document.getElementById('menuPanel');
    if (!btn || !panel) return;

    btn.addEventListener('click', e => {
        e.stopPropagation();
        const opening = panel.hidden;
        panel.hidden  = !opening;
        btn.classList.toggle('menu-btn--open', opening);
        btn.setAttribute('aria-expanded', String(opening));
    });

    document.addEventListener('click', e => {
        if (!panel.hidden && !panel.contains(e.target) && e.target !== btn) {
            _closeMenu();
        }
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !panel.hidden) _closeMenu();
    });

    // Close when a menu item is tapped
    panel.querySelectorAll('.nav-tab').forEach(tab => {
        tab.addEventListener('click', _closeMenu);
    });
}

function _openMenu() {
    const btn   = document.getElementById('menuBtn');
    const panel = document.getElementById('menuPanel');
    if (!panel) return;
    panel.hidden = false;
    btn?.classList.add('menu-btn--open');
    btn?.setAttribute('aria-expanded', 'true');
}

function _closeMenu() {
    const btn   = document.getElementById('menuBtn');
    const panel = document.getElementById('menuPanel');
    if (!panel) return;
    panel.hidden = true;
    btn?.classList.remove('menu-btn--open');
    btn?.setAttribute('aria-expanded', 'false');
}

// Mobile sport switcher (2026-08-29) — same trigger+dropdown pattern as
// initMenu/_openMenu/_closeMenu above and .auth-control/.auth-menu in auth.js.
// .sport-switch-trigger only exists visually below 768px (css/main.css); above that
// the pill row is always visible so open/close are no-ops there.
function _initSportSwitchMenu() {
    const trigger = document.getElementById('sportSwitchTrigger');
    const panel   = document.getElementById('sportSwitch');
    if (!trigger || !panel) return;

    trigger.addEventListener('click', e => {
        e.stopPropagation();
        panel.classList.contains('sport-switch--open') ? _closeSportSwitchMenu() : _openSportSwitchMenu();
    });

    document.addEventListener('click', e => {
        if (panel.classList.contains('sport-switch--open') && !panel.contains(e.target) && !trigger.contains(e.target)) {
            _closeSportSwitchMenu();
        }
    });

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') _closeSportSwitchMenu();
    });
}

function _openSportSwitchMenu() {
    const trigger = document.getElementById('sportSwitchTrigger');
    const panel   = document.getElementById('sportSwitch');
    if (!panel) return;
    panel.classList.add('sport-switch--open');
    trigger?.setAttribute('aria-expanded', 'true');
}

function _closeSportSwitchMenu() {
    const trigger = document.getElementById('sportSwitchTrigger');
    const panel   = document.getElementById('sportSwitch');
    if (!panel) return;
    panel.classList.remove('sport-switch--open');
    trigger?.setAttribute('aria-expanded', 'false');
}

// ── Core navigation function ─────────────────────────────────

// D-149 — first-party page-view log (functions/api/track.js), the answer to "which
// sport/page actually gets traffic" that Cloudflare Web Analytics can't give this site
// (no custom dimensions, and unconfirmed support for the hash-based routing every
// in-app nav uses). Fire-and-forget via sendBeacon so it never delays rendering (G1).
// sendBeacon can't set a custom header, so a Blob with an explicit type is what makes
// the request arrive as JSON on the Function side. D-183 adds seq/isNew/ref/path via
// VisitBeacon.payload() (js/visitBeacon.js).
// An installed launch: Android/desktop report display-mode, iOS navigator.standalone.
function _isStandalone() {
    try { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { return false; }
}

function _trackPageView(view) {
    if (typeof navigator === 'undefined' || !navigator.sendBeacon || typeof VisitBeacon === 'undefined') return;
    let local = null, session = null;
    try { local = window.localStorage; } catch { /* blocked storage -> isNew stays null */ }
    try { session = window.sessionStorage; } catch { /* in-memory seq fallback */ }
    const body = VisitBeacon.payload(view, {
        local, session,
        referrer: document.referrer, host: location.hostname,
        pathname: location.pathname, search: location.search,
        ua: navigator.userAgent, standalone: _isStandalone(),
    });
    const blob = new Blob([JSON.stringify(body)], { type: 'application/json' });
    navigator.sendBeacon('/api/track', blob);
}

// Back/Forward returns the reader to where they were on that page. Positions
// are kept per address as the reader scrolls (any way of leaving a page then
// works). popstate reads the target before anything scrolls; navigateTo jumps
// there once the re-rendered view is tall enough, gives up if the reader
// scrolls first, and after 3s goes as far as the page allows.
const _scrollMemo = new Map();
let _scrollRaf = 0, _scrollRestore = null, _scrollRestoreToken = 0;
function _scrollKey() { return location.pathname + location.hash; }
function _noteScroll() {
    if (_scrollRaf) return;
    _scrollRaf = requestAnimationFrame(() => {
        _scrollRaf = 0;
        const k = _scrollKey();
        _scrollMemo.delete(k);
        _scrollMemo.set(k, window.scrollY);
        if (_scrollMemo.size > 50) _scrollMemo.delete(_scrollMemo.keys().next().value);
    });
}
function _queueScrollRestore() {
    const key = _scrollKey();
    const y = _scrollMemo.get(key);
    _scrollRestore = y > 0 ? { key, y } : null;
}
function _takeScrollRestore() {
    const r = _scrollRestore;
    _scrollRestore = null;
    return r && r.key === _scrollKey() ? r.y : 0;
}
function _restoreScroll(y) {
    const token = ++_scrollRestoreToken;
    if (!(y > 0)) return;
    const stop = () => { if (token === _scrollRestoreToken) _scrollRestoreToken++; };
    const evs = ['wheel', 'touchstart', 'keydown', 'mousedown'];
    evs.forEach(ev => window.addEventListener(ev, stop, { passive: true }));
    const done = () => evs.forEach(ev => window.removeEventListener(ev, stop));
    const t0 = performance.now();
    const tick = () => {
        if (token !== _scrollRestoreToken) return done();
        const max = document.documentElement.scrollHeight - window.innerHeight;
        if (max >= y || performance.now() - t0 > 3000) {
            window.scrollTo({ top: Math.min(y, Math.max(max, 0)), behavior: 'instant' });
            return done();
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

// Crossfades the old view into the new one (View Transitions, 150ms). The
// browser captures the old page first and runs navigateTo a frame later, so
// use this only where navigating is the caller's last act; anything that
// writes into the page right after navigateTo() must keep calling it directly.
let _navInTransition = false;
function navigateWithTransition(view, push = true) {
    const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof document.startViewTransition !== 'function' || reduce || document.visibilityState !== 'visible') {
        navigateTo(view, push);
        return;
    }
    document.startViewTransition(() => {
        _navInTransition = true;
        try { navigateTo(view, push); } finally { _navInTransition = false; }
    });
}

function navigateTo(view, push = true) {
    if (window.StatsCharts) StatsCharts.destroyAll();
    if (typeof stopLiveGamePolling === 'function') stopLiveGamePolling();
    if (typeof stopLiveScorecardPolling === 'function') stopLiveScorecardPolling();
    if (typeof stopNFLLiveGame === 'function') stopNFLLiveGame();

    // Scroll to top on every navigation; Back/Forward then returns to the
    // reader's place once the view has rendered (_restoreScroll below).
    const _restoreY = push ? 0 : _takeScrollRestore();
    window.scrollTo({ top: 0, behavior: 'instant' });

    // Sync all matching nav tabs (waffle panel + mobile)
    document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll(`.nav-tab[data-view="${view}"]`).forEach(t => t.classList.add('active'));
    if (typeof _syncSubNavParents === 'function') _syncSubNavParents(view);
    AppState.currentView = view;
    _rememberPlace(view);
    if (typeof GameDay !== 'undefined') GameDay.leave();
    _trackPageView(view);

    // Restore playersGrid class for non-home views
    const grid = document.getElementById('playersGrid');
    if (grid && view !== 'home') grid.className = 'players-grid';

    // Show/hide search bar and view header
    const isNBAPlayers = view === 'players';
    const isMLBPlayers = view === 'mlb-players';
    const isHome       = view === 'home';
    document.getElementById('searchBar')?.style.setProperty('display',
        (isNBAPlayers || isMLBPlayers) ? 'block' : 'none'
    );
    document.getElementById('viewHeader')?.style.setProperty('display',
        (isNBAPlayers || isMLBPlayers || isHome) ? 'none' : 'block'
    );

    // Clean up sport-specific filter UI when switching views
    if (!isNBAPlayers) document.getElementById('positionFilters')?.remove();
    if (!isMLBPlayers) document.getElementById('mlbGroupToggle')?.remove();
    // The football week pickers sit outside #playersGrid, so nothing else clears them.
    if (view !== 'nfl-games') document.getElementById('nflScoresNav')?.remove();
    if (view !== 'ncaaf-scores') document.getElementById('ncaafScoresNav')?.remove();

    // Update search placeholder
    const searchBox = document.getElementById('searchBox');
    if (searchBox) {
        searchBox.placeholder = isMLBPlayers
            ? 'Filter by name or team…'
            : 'Search players by name or team…';
        if (isMLBPlayers || isNBAPlayers) searchBox.value = '';
    }

    _syncSportChrome(view);
    setBreadcrumb(view, null);

    if (push) history.pushState({ view }, '', `#${view}`);
    _updatePageMeta(view);
    renderCurrentView(view);
    _restoreScroll(_restoreY);

    // Entrance animation — restarts on every navigation, unless a view
    // transition is already crossfading the page in.
    const _grid = document.getElementById('playersGrid');
    if (_grid && !_navInTransition) {
        _grid.classList.remove('view-enter');
        requestAnimationFrame(() => _grid.classList.add('view-enter'));
    }
}

// The sport a view belongs to ('nfl' for 'nfl-games', 'nfl-game-401'), or null
// for a shared view (home, news, account).
function _sportOfView(view) {
    const m = /^(mlb|nfl|nhl|ncaaf|ncaab|wnba|nba)-/.exec(String(view || ''));
    return m ? m[1] : null;
}

// A sport view always renders under its own sport's chrome. Callers used to
// have to call switchSport() first, and most links from Home didn't: Home's
// "All scores" and Tonight's Stakes cards opened a sport page under Home's nav,
// with AppState.currentSport still naming whatever sport was visited last.
// AppState._sportUI is what _applySportUI last drew; on Home it is 'home' even
// while currentSport keeps its old value, so both are checked.
function _syncSportChrome(view) {
    const sp = _sportOfView(view);
    if (!sp || (AppState.currentSport === sp && AppState._sportUI === sp)) return;
    const changed = AppState.currentSport !== sp;
    AppState.currentSport = sp;
    if (typeof _applySportUI === 'function') _applySportUI(sp);
    if (changed && typeof _seedSportTicker === 'function') _seedSportTicker(sp);
}

// ── Sport switching ───────────────────────────────────────────

// Fetches the given sport's current scoreboard and seeds the shared
// #scoreTicker with it. Extracted from switchSport() (2026-08-14, D-094) so
// the same per-sport logic can also run on a cold/deep-linked page load --
// previously only switchSport()'s in-app path had this, and js/app.js's boot
// sequence unconditionally seeded MLB regardless of the actual landing
// sport, racing (and often losing to) the view's own ticker seed. See
// DECISIONS.md D-094.
function _seedSportTicker(sport) {
    if (sport === 'mlb') {
        fetchMLBSchedule(7).then(games => {
            AppState.mlbGames = AppState.mlbGames.length ? AppState.mlbGames : games;
            updateMLBTicker(games);
        }).catch(() => {});
    } else if (sport === 'nfl') {
        if (typeof fetchNFLScoreboard === 'function') {
            fetchNFLScoreboard().then(games => {
                AppState.nflGames = games;
                updateNFLTicker(games);
            }).catch(() => {});
        }
    } else if (sport === 'nhl') {
        if (typeof fetchNHLScoreboard === 'function') {
            fetchNHLScoreboard().then(data => {
                AppState.nhlGames = data.games;
                updateNHLTicker(data.games);
            }).catch(() => {});
        }
    } else if (sport === 'ncaaf') {
        if (typeof fetchNCAAFScoreboard === 'function') {
            fetchNCAAFScoreboard().then(games => {
                AppState.ncaafGames = games;
                if (typeof updateNCAAFTicker === 'function') updateNCAAFTicker(games);
            }).catch(() => {});
        }
    } else if (sport === 'ncaab') {
        if (typeof fetchNCAABScoreboard === 'function') {
            fetchNCAABScoreboard().then(games => {
                AppState.ncaabGames = games;
                if (typeof updateNCAABTicker === 'function') updateNCAABTicker(games);
            }).catch(() => {});
        }
    } else if (sport === 'wnba') {
        if (typeof fetchWNBAScoreboard === 'function') {
            fetchWNBAScoreboard().then(games => {
                AppState.wnbaGames = games;
                if (typeof updateWNBATicker === 'function') updateWNBATicker(games);
            }).catch(() => {});
        }
    } else if (sport === 'nba') {
        if (typeof fetchNBAScoreboard === 'function') {
            fetchNBAScoreboard().then(games => {
                AppState.nbaGames = games;
                if (typeof updateNBATicker === 'function') updateNBATicker(games);
            }).catch(() => {});
        }
    }
}

// A person picking a sport in the header switcher or the home menu. Unlike a
// bare switchSport(), which code calls before routing somewhere itself, this
// keeps the reader's section and keeps the address bar truthful.
function _goSport(sp) {
    // switchSport() returns early when the sport is already current, which it
    // can be on a neutral view like Home.
    const same = sp === AppState.currentSport;
    const storiesHref = same ? null : _switchStoriesHref(sp, location.pathname, AppState.currentView);
    if (storiesHref) { location.assign(storiesHref); return; }
    const meta = SPORTS_META[sp];
    // Coming from a page with no section of its own (Home, a game, a player),
    // return to where the reader last was in that sport. Picking the sport
    // already on screen goes to its landing page.
    const back = _sportOfView(AppState.currentView) !== sp && !_viewSection(AppState.currentView) && AppState._lastPlace?.[sp];
    const view = back || (same ? (meta ? meta.defaultView : sp + '-players') : _switchTarget(sp, AppState.currentView));
    // navigateTo() only rewrites the hash, so leaving an edge-rendered path
    // page left the old path in the address bar (/mlb/stories#nfl-home).
    // From a path page, write the new view's own path instead.
    const fromPath = location.pathname !== '/';
    if (same) { _applySportUI(sp); navigateTo(view, !fromPath); }
    else switchSport(sp, view, !fromPath);
    if (fromPath) history.pushState({ view }, '', `${_viewPath(view) || '/'}#${view}`);
}

// The last section page read in each sport, for this visit only.
function _rememberPlace(view) {
    const sp = _sportOfView(view);
    if (sp && _viewSection(view)) (AppState._lastPlace = AppState._lastPlace || {})[sp] = view;
}

// The section a view belongs to, so a sport switch can keep it: 'standings'
// from 'nfl-standings', 'scores' from either scores spelling, 'news' as is.
// Entity and tool views (a player, a game, Draft HQ) have no section.
function _viewSection(view) {
    const v = String(view || '');
    if (v === 'news') return 'news';
    const m = /^(?:mlb|nfl|ncaaf|ncaab|wnba|nba)-([a-z]+)$/.exec(v);
    if (!m) return null;
    return (m[1] === 'games' || m[1] === 'scores') ? 'scores' : m[1];
}

// Where a sport switch lands: the same section in the new sport when that
// sport's nav offers it, else the sport's landing page. It used to be the
// landing page every time, so Standings -> other sport's Standings took two
// clicks and a re-orientation.
function _switchTarget(sport, fromView) {
    const cfg = SPORTS_META[sport] || SPORTS_META.mlb;
    const section = _viewSection(fromView);
    if (!section || section === 'home') return cfg.defaultView;
    if (section === 'news') return 'news';
    if (section === 'scores') return _SPORT_SCORES_VIEW[sport] || `${sport}-games`;
    const want = `${sport}-${section}`;
    const offered = (SUB_NAV_TABS[sport] || [])
        .flatMap(t => (t.cols ? t.cols.flatMap(c => c.items) : [t])).some(t => t.v === want);
    return offered ? want : cfg.defaultView;
}

// On a stories page the switcher goes to the new sport's stories, when it has any.
function _switchStoriesHref(sport, pathname, view) {
    if (view !== 'static-page' || !/^\/(?:[a-z]+\/)?stories(?:\/|$)/.test(pathname)) return null;
    const href = `/${sport}/stories`;
    return (SUB_NAV_TABS[sport] || []).some(t => t.href === href) ? href : null;
}


function switchSport(sport, view, push = true) {
    if (sport === AppState.currentSport) return;
    AppState.currentSport = sport;

    document.getElementById('positionFilters')?.remove();
    document.getElementById('mlbGroupToggle')?.remove();

    const cfg = SPORTS_META[sport] || SPORTS_META.mlb;

    _applySportUI(sport);

    _seedSportTicker(sport);

    navigateTo(view || cfg.defaultView, push);
}

// ── Breadcrumb ───────────────────────────────────────────────

// `.icon` fields lived here until the 2026-09-07 emoji-removal audit found
// setBreadcrumb() below only ever reads `.label` -- dead code, removed
// rather than converted to SVG (nothing renders it).
const _NAV_META = {
    home:            { label: 'Home' },
    'nfl-home':      { label: 'NFL Home' },
    players:         { label: 'Players' },
    leaders:         { label: 'Leaders' },
    teams:           { label: 'Teams' },
    games:           { label: 'Scores' },
    standings:       { label: 'Standings' },
    builder:         { label: 'Builder' },
    'mlb-players':   { label: 'MLB Players' },
    'mlb-leaders':   { label: 'MLB Leaders' },
    'mlb-teams':     { label: 'MLB Teams' },
    'mlb-games':     { label: 'MLB Scores' },
    'mlb-standings': { label: 'MLB Standings' },
    'mlb-builder':   { label: 'Stat Builder' },
    'mlb-prep':      { label: 'Game Prep' },
    'mlb-highlight-card': { label: 'Highlight Card' },
    'mlb-compare':   { label: 'Compare' },
    'mlb-scorecard': { label: 'Scorecard' },
    'nfl-rankings':  { label: 'Draft HQ · ADP Rankings' },
    'nfl-draftkit':  { label: 'Draft HQ' },
    'nfl-mock':      { label: 'Draft HQ · Mock Draft' },
    'nfl-mydrafts':  { label: 'Draft HQ · My Drafts' },
    // In-Season tools sit outside Draft HQ (D-111) — 'Draft HQ' now names the
    // specific hub page (nfl-draftkit) instead of standing in for the whole
    // Fantasy area, so "Draft HQ · Waiver Wire" would misdescribe a page
    // that isn't reachable through Draft HQ's own nav strip anymore.
    'nfl-myleague':  { label: 'Fantasy · My League' },
    'nfl-compare':   { label: 'Player Compare' },
    'nfl-leaders':   { label: 'NFL Stats' },
    'nfl-trending':  { label: 'Fantasy · Trending' },
    'nfl-injuries':  { label: 'Fantasy · Injury Report' },
    'nfl-waivers':   { label: 'Fantasy · Waiver Wire' },
    'nfl-teams':     { label: 'NFL Teams' },
    'nfl-games':     { label: 'NFL Scores' },
    'nfl-standings': { label: 'NFL Standings' },
    'nfl-playoff-path': { label: 'NFL Playoff Path' },
    'nfl-highlight-card': { label: 'Highlight Card' },
    'nfl-sos':       { label: 'Draft HQ · Schedule' },
    'nfl-pickem':    { label: "Pick'em Confidence Helper" },
    'nfl-leagues':   { label: "Pick'em Leagues" },
    'nhl-players':   { label: 'NHL Leaders' },
    'nhl-leaders':   { label: 'NHL Leaders' },
    'nhl-teams':     { label: 'NHL Teams' },
    'nhl-games':     { label: 'NHL Scores' },
    'nhl-standings': { label: 'NHL Standings' },
    'ncaaf-scores':    { label: 'College Scores' },
    'ncaaf-standings': { label: 'College Standings' },
    'ncaaf-teams':     { label: 'College Teams' },
    'ncaaf-rankings':  { label: 'CFB Rankings' },
    'ncaaf-playoff':   { label: 'College Football Playoff' },
    'ncaaf-leaders':   { label: 'CFB Leaders' },
    'mlb-home':        { label: 'MLB' },
    'ncaaf-home':      { label: 'College Football' },
    'ncaab-scores':    { label: 'College Scores' },
    'ncaab-standings': { label: 'College Standings' },
    'ncaab-teams':     { label: 'College Teams' },
    'ncaab-rankings':  { label: 'CBB Rankings' },
    'ncaab-leaders':   { label: 'College Basketball Leaders' },
    'ncaab-home':      { label: 'College Basketball' },
    'wnba-scores':     { label: 'WNBA Scores' },
    'wnba-standings':  { label: 'WNBA Standings' },
    'wnba-teams':      { label: 'WNBA Teams' },
    'wnba-leaders':    { label: 'WNBA Leaders' },
    'wnba-playoffs':   { label: 'WNBA Playoff Picture' },
    'wnba-home':       { label: 'WNBA' },
    'nba-scores':      { label: 'NBA Scores' },
    'nba-standings':   { label: 'NBA Standings' },
    'nba-teams':       { label: 'NBA Teams' },
    'nba-leaders':     { label: 'NBA Leaders' },
    'nba-home':        { label: 'NBA' },
    'arcade':        { label: 'Arcade' },
};

// Account and Dashboard own the whole content column. They render into a
// takeover node and hide <main>'s standard children instead of replacing
// main.innerHTML, which destroyed #playersGrid and #searchBar (and their
// listeners): every view after them rendered into nothing until a reload.
// Hidden with inline display, since `hidden` loses to rules like
// .players-grid { display: grid }.
function _mainTakeover() {
    const main = document.getElementById('main');
    if (!main) return null;
    let host = document.getElementById('mainTakeover');
    if (!host) {
        [...main.children].forEach(c => { c.dataset.takeoverDisplay = c.style.display; c.style.display = 'none'; });
        host = document.createElement('div');
        host.id = 'mainTakeover';
        main.appendChild(host);
    }
    return host;
}
// Called by every non-takeover render path: renderCurrentView, and
// setBreadcrumb for detail renderers reached without navigateTo.
function _releaseMainTakeover() {
    const host = document.getElementById('mainTakeover');
    if (!host) return;
    host.remove();
    document.querySelectorAll('#main > [data-takeover-display]').forEach(c => {
        c.style.display = c.dataset.takeoverDisplay;
        delete c.dataset.takeoverDisplay;
    });
}

function setBreadcrumb(root, current) {
    _releaseMainTakeover();
    const el = document.getElementById('breadcrumb');
    if (!el) return;
    const meta = _NAV_META[root] || { label: root, icon: '' };
    if (current) {
        el.innerHTML = `
            <button class="breadcrumb-link" onclick="navigateTo('${root}')">${meta.label}</button>
            <span class="breadcrumb-sep">›</span>
            <span class="breadcrumb-current">${current}</span>
        `;
        document.title = `${current} — SportStrata`;
    } else {
        el.innerHTML = `<span class="breadcrumb-root">${meta.label}</span>`;
        const label = meta.label || root;
        document.title = label === 'Home' ? 'SportStrata — MLB Analytics' : `${label} — SportStrata`;
    }
}

// A11y: make onclick "link" rows/chips keyboard-activatable (Enter/Space).
// They carry role="button" tabindex="0" so they're focusable; this fires their click.
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target;
    if (t && t.classList && (t.classList.contains('nfl-lrow--link') || t.classList.contains('ncaaf-team-chip--link'))) {
        e.preventDefault();
        t.click();
    }
});

// ── View renderer ────────────────────────────────────────────

function renderCurrentView(view) {
    Logger.info(`View → ${view}`, undefined, 'NAV');

    // Home has a hero search — two identical search affordances 100px apart
    // is one decision nobody made (D-038 V5). ⌘K still works everywhere.
    document.body.classList.toggle('view-home', view === 'home');

    // Sport landing pages (D-045) — clean per-sport home
    const _homeMatch = view.match(/^(mlb|nfl|ncaaf|ncaab|wnba|nba)-home$/);
    if (_homeMatch && typeof _renderSportLanding === 'function') { _renderSportLanding(_homeMatch[1]); return; }

    // Account management (D-031) — sport-agnostic, same pattern as the home dispatch above
    if (view === 'account') { if (typeof renderAccountView === 'function') renderAccountView(); return; }

    // My Dashboard (D-069 cont'd) — sport-agnostic personalized view, same pattern
    if (view === 'dashboard') { if (typeof renderDashboardView === 'function') renderDashboardView(); return; }
    _releaseMainTakeover();

    // Sport-specific views
    if (view.startsWith('mlb-')) { _renderMLBView(view); return; }
    if (view.startsWith('nfl-')) { _renderNFLView(view); return; }
    if (view.startsWith('nhl-')) { _renderNHLView(view); return; }
    if (view.startsWith('ncaaf-')) { _renderNCAAFView(view); return; }
    if (view.startsWith('ncaab-')) { _renderNCAABView(view); return; }
    if (view.startsWith('wnba-')) { _renderWNBAView(view); return; }
    if (view.startsWith('nba-')) { _renderNBAView(view); return; }

    // Legacy bare-name NBA routes ('players'/'leaders'/'teams'/'games'/
    // 'standings'/'builder') removed here (D-161 follow-up cleanup,
    // 2026-09-14) — nothing points at them any more (see the SPORTS comment
    // above), and their target functions in js/teams.js/js/games.js/
    // js/playerDetail.js no longer exist (those 3 files were deleted in the
    // same pass, confirmed to have zero live external callers first). Their
    // sibling js/players.js/js/leaderboards.js/js/standings.js files are
    // KEPT despite their own bare-view routes also being dead here, because
    // each contains one small function real live features depend on:
    // loadStatsForPlayers() (Arcade's "Who Am I?"), _buildPillControl() (MLB
    // Leaderboards' filter pills), and _parseStreak() (home/MLB/NFL standings
    // streak badges) respectively — see DECISIONS.md D-161 for the full
    // audit that found this and corrected the original "these 5 files are
    // dead, safe to delete" claim.
    const viewCount = document.getElementById('viewResultCount');
    switch (view) {
        case 'home':
            loadHome();
            break;

        case 'arcade':
            if (viewCount) viewCount.textContent = 'Arcade';
            loadArcade();
            break;

        case 'news':
            if (viewCount) viewCount.textContent = 'News';
            loadNews(AppState.currentSport);
            break;

        default:
            Logger.error(`Unknown view: ${view}`, undefined, 'NAV');
    }
}

function _renderMLBView(view) {
    // Dynamic scorecard route — entry is normally via loadMLBScorecard() directly,
    // but handle the case where navigateTo receives the full view string.
    if (view.startsWith('mlb-scorecard-')) {
        const gameId = parseInt(view.slice('mlb-scorecard-'.length), 10);
        if (!isNaN(gameId) && typeof _restoreMLBScorecard === 'function') {
            _restoreMLBScorecard(gameId);
        }
        return;
    }

    const viewCount = document.getElementById('viewResultCount');
    // Hide search bar for all MLB views except players
    const isPlayersView = view === 'mlb-players';
    if (!isPlayersView) {
        document.getElementById('searchBar')?.style.setProperty('display', 'none');
        document.getElementById('viewHeader')?.style.setProperty('display', 'block');
        document.getElementById('mlbGroupToggle')?.remove();
    }

    const team = /^mlb-team-(\d+)$/.exec(view);
    if (team) { showMLBTeamDetail(Number(team[1]), false); return; }

    if (view.startsWith('mlb-live-')) {
        const gamePk = parseInt(view.slice('mlb-live-'.length), 10);
        if (viewCount) viewCount.textContent = 'Live Game';
        if (!isNaN(gamePk) && typeof showMLBLiveGame === 'function') showMLBLiveGame(gamePk);
        return;
    }

    switch (view) {
        case 'mlb-players':
            if ((AppState.mlbPlayers?.['hitting']?.length || 0) === 0) {
                loadMLBPlayers();
            } else {
                _renderMLBGroupToggle();
                displayMLBPlayers(AppState.mlbStatsGroup);
            }
            break;

        case 'mlb-leaders':
            if (viewCount) viewCount.textContent = 'MLB Leaders';
            loadMLBLeaderboards();
            break;

        case 'mlb-teams':
            if (viewCount) viewCount.textContent = 'MLB Teams';
            if (AppState.mlbTeams.length === 0) {
                loadMLBTeams();
            } else {
                displayMLBTeams(AppState.mlbTeams);
            }
            break;

        case 'mlb-games':
            if (viewCount) viewCount.textContent = 'MLB Scores';
            loadMLBGames();
            break;

        case 'mlb-builder':
            if (viewCount) viewCount.textContent = 'Stat Builder';
            displayStatBuilder();
            break;

        case 'mlb-prep':
            if (viewCount) viewCount.textContent = 'Game Prep';
            displayGamePrep();
            break;

        case 'mlb-highlight-card':
            if (viewCount) viewCount.textContent = 'Highlight Card';
            displayMLBHighlightCard();
            break;

        case 'mlb-compare':
            if (viewCount) viewCount.textContent = 'Compare Players';
            loadMLBCompare();
            break;

        case 'mlb-standings':
            if (viewCount) viewCount.textContent = 'MLB Standings';
            if (AppState.mlbStandings) {
                displayMLBStandings(AppState.mlbStandings, AppState._mlbStandingsLeague || 'AL');
            } else {
                loadMLBStandings();
            }
            break;

        default:
            Logger.error(`Unknown MLB view: ${view}`, undefined, 'NAV');
    }
}

// Cross-surface offseason signal (P3-029): one strip pointing users to the
// surfaces that work year-round. Session-dismissible, re-surfaces next session.
// N-6 (Vera/Kael): only the offseason-affected stat surfaces — Scores/Standings/Teams.
// Players/Rankings/Trending/Leaders deliver year-round, so the strip is redundant there.
const _NFL_STRIP_VIEWS = new Set(['nfl-games', 'nfl-teams']);
// nfl-game-{id}, optionally with the viewer's active tab: nfl-game-{id}-box.
const _NFL_GAME_VIEW_RE = /^nfl-game-([A-Za-z0-9]+)(?:-(pbp|box|team|analytics|fantasy))?$/;

function _syncNFLOffseasonStrip(view) {
    document.getElementById('nflOffseasonStrip')?.remove();
    if (!_NFL_STRIP_VIEWS.has(view)) return;
    if (typeof _nflIsOffseason !== 'function' || !_nflIsOffseason()) return;
    if (sessionStorage.getItem('ss_nfl_offseason_dismissed') === '1') return;

    const main = document.querySelector('main');
    const grid = document.getElementById('playersGrid');
    if (!main || !grid) return;

    const strip = document.createElement('div');
    strip.id = 'nflOffseasonStrip';
    strip.className = 'nfl-offseason-strip';
    strip.setAttribute('role', 'status');
    strip.setAttribute('aria-live', 'polite');
    strip.innerHTML = `<span class="nfl-offseason-strip__msg">NFL is in the offseason — preseason returns in August, the regular season in September. Standings &amp; tools are open year-round:
            <button class="nfl-offseason-strip__link" data-view="nfl-leaders">Stats</button> ·
            <button class="nfl-offseason-strip__link" data-view="nfl-standings">Standings</button> ·
            <button class="nfl-offseason-strip__link" data-view="nfl-rankings">Rankings</button> ·
            <button class="nfl-offseason-strip__link" data-view="nfl-mock">Mock Draft</button></span>
        <button class="nfl-offseason-strip__close" type="button" aria-label="Dismiss offseason notice">${_iconSvg('x', 14)}</button>`;
    main.insertBefore(strip, grid);

    strip.querySelector('.nfl-offseason-strip__close').addEventListener('click', () => {
        sessionStorage.setItem('ss_nfl_offseason_dismissed', '1');
        strip.remove();
    });
    strip.querySelectorAll('.nfl-offseason-strip__link').forEach(b => {
        b.addEventListener('click', () => navigateTo(b.dataset.view));
    });
}

function _renderNFLView(view) {
    const viewCount = document.getElementById('viewResultCount');
    document.getElementById('searchBar')?.style.setProperty('display', 'none');
    document.getElementById('viewHeader')?.style.setProperty('display', 'block');
    _syncNFLOffseasonStrip(view);
    if (view.startsWith('nfl-player-espn-')) {
        if (viewCount) viewCount.textContent = 'NFL Player';
        showNFLEspnPlayer(view.slice('nfl-player-espn-'.length));
        return;
    }
    if (view.startsWith('nfl-player-')) {
        if (viewCount) viewCount.textContent = 'NFL Player';
        showNFLPlayerDetail(view.slice('nfl-player-'.length));
        return;
    }
    if (/^nfl-leaders(?:$|[-~])/.test(view)) {
        if (viewCount) viewCount.textContent = 'NFL Stats';
        loadNFLStats(view);
        return;
    }
    if (view.startsWith('nfl-team-')) {
        if (viewCount) viewCount.textContent = 'NFL Team';
        showNFLTeamDetail(view.slice('nfl-team-'.length));
        return;
    }
    if (view.startsWith('nfl-playoff-path')) {
        if (viewCount) viewCount.textContent = 'NFL Playoff Path';
        if (typeof loadNFLPlayoffPath === 'function') loadNFLPlayoffPath(view);
        return;
    }
    if (view.startsWith('nfl-game-')) {
        if (viewCount) viewCount.textContent = 'NFL Game';
        const m = _NFL_GAME_VIEW_RE.exec(view);
        if (m && typeof showNFLGame === 'function') showNFLGame(m[1], m[2]);
        return;
    }

    switch (view) {
        case 'nfl-mock':
            if (viewCount) viewCount.textContent = 'Mock Draft';
            if (typeof loadMockDraft === 'function') loadMockDraft();
            break;
        case 'nfl-mydrafts':
            if (viewCount) viewCount.textContent = 'Draft HQ · My Drafts';
            if (typeof loadNFLMyDrafts === 'function') loadNFLMyDrafts();
            break;
        case 'nfl-myleague':
            if (viewCount) viewCount.textContent = 'Draft HQ · My League';
            if (typeof loadNFLMyLeague === 'function') loadNFLMyLeague();
            break;
        case 'nfl-draftkit':
            if (viewCount) viewCount.textContent = 'Draft HQ · Value Board';
            if (typeof loadDraftKit === 'function') loadDraftKit();
            break;
        case 'nfl-sos':
            if (viewCount) viewCount.textContent = 'Draft HQ · Schedule';
            if (typeof loadNFLSOS === 'function') loadNFLSOS();
            break;
        case 'nfl-players':
            if (viewCount) viewCount.textContent = 'NFL Stats';
            loadNFLStats('nfl-leaders');
            break;
        case 'nfl-rankings':
            if (viewCount) viewCount.textContent = 'Draft HQ · Rankings';
            loadNFLRankings();
            break;
        case 'nfl-compare':
            if (viewCount) viewCount.textContent = 'Player Compare';
            loadNFLCompare();
            break;
        case 'nfl-powerrankings':
            if (viewCount) viewCount.textContent = 'NFL Power Rankings';
            if (typeof loadNFLPowerRankings === 'function') loadNFLPowerRankings();
            break;
        case 'nfl-trending':
            if (viewCount) viewCount.textContent = 'Draft HQ · Trending';
            loadNFLLeaderboards();
            break;
        case 'nfl-injuries':
            if (viewCount) viewCount.textContent = 'Draft HQ · Injury Report';
            if (typeof loadNFLInjuries === 'function') loadNFLInjuries();
            break;
        case 'nfl-waivers':
            if (viewCount) viewCount.textContent = 'Draft HQ · Waiver Wire';
            if (typeof loadNFLWaivers === 'function') loadNFLWaivers();
            break;
        case 'nfl-pickem':
            if (viewCount) viewCount.textContent = "Pick'em Confidence Helper";
            if (typeof loadNFLPickem === 'function') loadNFLPickem();
            break;
        case 'nfl-leagues':
            if (viewCount) viewCount.textContent = "Pick'em Leagues";
            if (typeof loadNFLLeagues === 'function') loadNFLLeagues();
            break;
        case 'nfl-teams':
            if (viewCount) viewCount.textContent = 'NFL Teams';
            if (AppState.nflTeams.length) displayNFLTeams(AppState.nflTeams);
            else loadNFLTeams();
            break;
        case 'nfl-games':
            if (viewCount) viewCount.textContent = 'NFL Scores';
            loadNFLGames();
            break;
        case 'nfl-standings':
            if (viewCount) viewCount.textContent = 'NFL Standings';
            if (AppState.nflStandings?.length) displayNFLStandings(AppState.nflStandings);
            else loadNFLStandings();
            break;
        case 'nfl-highlight-card':
            if (viewCount) viewCount.textContent = 'Highlight Card';
            displayNFLHighlightCard();
            break;
        // 'nfl-home' has no case here — renderCurrentView() intercepts every `{sport}-home`
        // view via the D-045 _renderSportLanding route above, so this switch never sees it.
        // A case here (calling the now-removed loadNFLHome()) was confirmed-dead code — see D-076.
        default:
            Logger.error(`Unknown NFL view: ${view}`, undefined, 'NAV');
    }
}

function _renderNHLView(view) {
    const viewCount = document.getElementById('viewResultCount');
    document.getElementById('searchBar')?.style.setProperty('display', 'none');
    document.getElementById('viewHeader')?.style.setProperty('display', 'block');

    switch (view) {
        case 'nhl-players':
        case 'nhl-leaders':
            if (viewCount) viewCount.textContent = 'NHL Leaders';
            loadNHLLeaderboards();
            break;
        case 'nhl-teams':
            if (viewCount) viewCount.textContent = 'NHL Teams';
            if (AppState.nhlTeams.length) displayNHLTeams(AppState.nhlTeams);
            else loadNHLTeams();
            break;
        case 'nhl-games':
            if (viewCount) viewCount.textContent = 'NHL Scores';
            loadNHLGames();
            break;
        case 'nhl-standings':
            if (viewCount) viewCount.textContent = 'NHL Standings';
            if (AppState.nhlStandings?.length) displayNHLStandings(AppState.nhlStandings);
            else loadNHLStandings();
            break;
        default:
            Logger.error(`Unknown NHL view: ${view}`, undefined, 'NAV');
    }
}

// ── History restoration ──────────────────────────────────────

async function _restoreMLBTeamDetail(teamId) {
    Logger.info(`Restoring MLB team detail ${teamId}`, undefined, 'NAV');
    if (AppState.currentSport !== 'mlb') {
        AppState.currentSport = 'mlb';
        _applySportUI('mlb');
    }
    if (AppState.mlbTeams.length === 0) {
        AppState.mlbTeams = await fetchMLBTeams();
    }
    showMLBTeamDetail(teamId, false);
}

async function _restoreMLBPlayerDetail(playerId, group) {
    Logger.info(`Restoring MLB player detail ${playerId} (${group})`, undefined, 'NAV');
    if (AppState.currentSport !== 'mlb') {
        AppState.currentSport = 'mlb';
        _applySportUI('mlb');
    }
    if (!AppState.mlbPlayers?.[group]?.length) {
        const grid = document.getElementById('playersGrid');
        if (grid) {
            grid.className = '';
            grid.style.cssText = 'display:block';
            grid.innerHTML = `
                <div class="player-detail-skeleton" style="padding:1.5rem;max-width:900px;margin:0 auto">
                    <div style="display:flex;gap:1rem;align-items:center;margin-bottom:1.5rem">
                        <div class="skeleton-line" style="width:64px;height:64px;border-radius:50%;flex-shrink:0"></div>
                        <div style="flex:1;display:flex;flex-direction:column;gap:0.5rem">
                            <div class="skeleton-line" style="height:18px;width:180px"></div>
                            <div class="skeleton-line" style="height:13px;width:100px"></div>
                        </div>
                    </div>
                    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:0.75rem;margin-bottom:1.25rem">
                        ${Array(16).fill('<div class="skeleton-line" style="height:48px;border-radius:var(--radius)"></div>').join('')}
                    </div>
                    ${Array(3).fill('<div class="skeleton-card" style="margin-bottom:0.75rem;height:80px"></div>').join('')}
                </div>`;
        }
        try {
            const splits = await fetchMLBLeagueStats(group, MLB_SEASON);
            if (!AppState.mlbPlayers) AppState.mlbPlayers = {};
            if (!AppState.mlbPlayerStats) AppState.mlbPlayerStats = {};
            AppState.mlbPlayers[group]    = [];
            AppState.mlbPlayerStats[group] = {};
            splits.forEach(split => {
                const id = split.player?.id;
                if (!id) return;
                AppState.mlbPlayerStats[group][id] = { ...split.stat, player_id: id };
                AppState.mlbPlayers[group].push({
                    id,
                    fullName: split.player.fullName || '—',
                    teamId:   split.team?.id,
                    teamName: split.team?.name,
                    teamAbbr: split.team?.abbreviation,
                    position: split.position?.abbreviation,
                });
            });
        } catch (err) {
            const g = document.getElementById('playersGrid');
            if (g) ErrorHandler.handle(g, err, () => _restoreMLBPlayerDetail(playerId, group), { tag: 'MLB', title: "Couldn't load player stats" });
            return;
        }
    }
    AppState.mlbStatsGroup = group;
    showMLBPlayerDetail(playerId, group);
}

async function _restoreMLBComparison(group, id1, id2) {
    Logger.info(`Restoring MLB comparison ${id1} vs ${id2} (${group})`, undefined, 'NAV');
    await _restoreMLBPlayerDetail(id1, group);
    requestAnimationFrame(() => {
        const sel = document.getElementById('mlb-cmp-select-b');
        if (!sel) return;
        sel.value = String(id2);
        sel.dispatchEvent(new Event('change'));
    });
}

// The server named a route this copy of the router has no branch for, so the
// HTML is newer than this script: the service worker served a cached
// navigation.js from before the route shipped (#142, D-211). Reload once, after
// the new worker takes over, instead of booting to home. One try per route per
// session, so a route that is really unknown still lands on home.
function _staleCodeReload(route, env = {
    storage: (() => { try { return window.sessionStorage; } catch (_) { return null; } })(),
    sw: navigator.serviceWorker,
    reload: () => location.reload(),
    wait: ms => new Promise(r => setTimeout(r, ms)),
}) {
    const key = `zs_route_reload:${route}`;
    try {
        if (!env.storage || env.storage.getItem(key)) return false;
        env.storage.setItem(key, '1');
    } catch (_) { return false; }
    Logger.warn('Server route unknown to this script; reloading for fresh code', { route }, 'NAV');
    const changed = env.sw ? new Promise(r => env.sw.addEventListener('controllerchange', r, { once: true })) : Promise.resolve();
    const update = env.sw && env.sw.getRegistration ? env.sw.getRegistration().then(reg => reg && reg.update()).catch(() => {}) : Promise.resolve();
    update.then(() => Promise.race([changed, env.wait(3000)])).then(() => env.reload());
    return true;
}

function _loadFromHash() {
    // D-041 Phase 1: edge-prerendered path URLs (e.g. /mlb/team/nyy) set window.__SS_ROUTE
    // so the SPA boots straight to the entity. Additive — normal loads never set it.
    // In-app moves to a view with no path of its own keep the old path and set
    // only the hash (/mlb#arcade), so a hash naming a different view is where
    // the reader was: it wins over the path's route, or a refresh lands on the hub.
    const _bootHash = window.location.hash.slice(1).toLowerCase();
    if (window.__SS_ROUTE && _bootHash && !_bootHash.startsWith(String(window.__SS_ROUTE).toLowerCase())) {
        window.__SS_ROUTE = '';
    }
    if (window.__SS_ROUTE) {
        const _r = window.__SS_ROUTE; window.__SS_ROUTE = '';
        let _m;
        // Edge-rendered content pages with no SPA view behind them (glossaries,
        // stories): render nav chrome for the sport and return before navigateTo(),
        // which would overwrite the prerendered #playersGrid and <head> (D-167).
        if ((_m = /^static-page-(home|mlb|nfl|ncaaf|ncaab|wnba|nba)$/.exec(_r))) {
            AppState.currentSport = _m[1];
            AppState.currentView = 'static-page';
            if (typeof _applySportUI === 'function') _applySportUI(_m[1]);
            document.getElementById('searchBar')?.style.setProperty('display', 'none');
            // D-187: per-story reads, not just the first page of a visit (D-183 entry_path).
            const _story = /^\/[a-z]+\/stories\/([a-z0-9-]+)$/.exec(location.pathname);
            _trackPageView(_story ? `story:${_story[1]}`.slice(0, 64) : _r);
            return;
        }
        if ((_m = /^mlb-team-(\d+)$/.exec(_r))) {
            AppState.currentSport = 'mlb';
            if (typeof _applySportUI === 'function') _applySportUI('mlb');
            if (typeof _restoreMLBTeamDetail === 'function') { _trackPageView(_r); _restoreMLBTeamDetail(parseInt(_m[1], 10)); return; }
        } else if ((_m = /^mlb-player-(\d+)(?:-(hitting|pitching))?$/.exec(_r))) {
            AppState.currentSport = 'mlb';
            if (typeof _applySportUI === 'function') _applySportUI('mlb');
            if (typeof _restoreMLBPlayerDetail === 'function') { _trackPageView(_r); _restoreMLBPlayerDetail(parseInt(_m[1], 10), _m[2] || 'hitting'); return; }
        } else if ((_m = /^mlb-live-(\d+)$/.exec(_r))) {
            AppState.currentSport = 'mlb';
            if (typeof _applySportUI === 'function') _applySportUI('mlb');
            navigateTo(_r); return;
        } else if (/^nfl-team-([A-Za-z]+)$/.test(_r)) {
            AppState.currentSport = 'nfl';
            if (typeof _applySportUI === 'function') _applySportUI('nfl');
            navigateTo(_r); return;
        } else if ((_m = _NFL_GAME_VIEW_RE.exec(_r))) {
            AppState.currentSport = 'nfl';
            if (typeof _applySportUI === 'function') _applySportUI('nfl');
            // The edge route names the game; a tab in the hash (#nfl-game-X-box) wins.
            const _h = _NFL_GAME_VIEW_RE.exec(location.hash.slice(1));
            navigateTo(_h && _h[1] === _m[1] ? _h[0] : _r); return;
        } else if (/^nfl-playoff-path(-[A-Za-z]{2,3})?$/.test(_r)) {
            // No push: the page writes its own path URL (_ppSyncUrl).
            AppState.currentSport = 'nfl';
            if (typeof _applySportUI === 'function') _applySportUI('nfl');
            navigateTo(_r, false); return;
        } else if (/^nfl-player-([A-Za-z0-9]+)$/.test(_r)) {
            AppState.currentSport = 'nfl';
            if (typeof _applySportUI === 'function') _applySportUI('nfl');
            navigateTo(_r); return;
        } else if (/^ncaaf-(team|player)-(\d+)$/.test(_r)) {
            AppState.currentSport = 'ncaaf';
            if (typeof _applySportUI === 'function') _applySportUI('ncaaf');
            navigateTo(_r); return;
        } else if (/^ncaaf-game-(\d+)$/.test(_r)) {
            // D-132: paired with functions/ncaaf/game/[id].js, which sets this
            // __SS_ROUTE value -- without this branch the edge-rendered game page's
            // own hydration hint fell through to the generic sport-view branch
            // below, which doesn't know how to start a live poll for a specific
            // game (same gap that made #ncaaf-game-{id} silently land on home).
            AppState.currentSport = 'ncaaf';
            if (typeof _applySportUI === 'function') _applySportUI('ncaaf');
            navigateTo(_r); return;
        } else if ((_m = /^(nba|ncaab|wnba)-game-(\d+)$/.exec(_r))) {
            // Paired with functions/_bballGame.js (/{nba,ncaab,wnba}/game/{id}).
            AppState.currentSport = _m[1];
            if (typeof _applySportUI === 'function') _applySportUI(_m[1]);
            navigateTo(_r); return;
        } else if (/^(mlb|nfl|nhl|ncaaf|ncaab|wnba|nba)-[a-z]+$/.test(_r) || /^(wnba|nba)-player-\d+$/.test(_r) || /^nba-team-[A-Z]{2,4}$/.test(_r)) {
            // nba was missing here and the player pattern had no branch at all, so
            // every /nba/* and /{wnba,nba}/player/* edge page booted to home (D-180).
            const _sp = _r.split('-')[0];
            AppState.currentSport = _sp;
            if (typeof _applySportUI === 'function') _applySportUI(_sp);
            navigateTo(_r); return;
        }
        if (_staleCodeReload(_r)) return;
    }
    const hash = window.location.hash.slice(1);
    if (!hash) { navigateTo('home', false); return; }

    const mlbPlayerMatch     = hash.match(/^mlb-player-(\d+)(?:-(hitting|pitching))?$/);
    const mlbTeamMatch       = hash.match(/^mlb-team-(\d+)$/);
    const mlbCompareMatch    = hash.match(/^mlb-compare-(hitting|pitching)-(\d+)-(\d+)$/);
    const mlbScorecardMatch  = hash.match(/^mlb-scorecard-(\d+)$/);
    const mlbLiveMatch       = hash.match(/^mlb-live-(\d+)$/);
    const nflEspnMatch       = hash.match(/^nfl-player-espn-(\d+)$/);
    const nflStatsMatch      = /^nfl-leaders[-~]/.test(hash);
    const nflPlayerMatch     = hash.match(/^nfl-player-([A-Za-z0-9]+)$/);
    const nflTeamMatch       = hash.match(/^nfl-team-([A-Za-z]+)$/);
    const nflCompareMatch    = hash.match(/^nfl-compare-([A-Za-z0-9]+)-([A-Za-z0-9]+)$/);
    const nflGameMatch       = hash.match(_NFL_GAME_VIEW_RE);
    const ncaafPlayerMatch   = hash.match(/^ncaaf-player-(\d+)$/);
    const ncaafTeamMatch     = hash.match(/^ncaaf-team-(\d+)$/);
    const ncaafGameMatch     = hash.match(/^ncaaf-game-(\d+)$/);
    const wnbaPlayerMatch    = hash.match(/^wnba-player-(\d+)$/);
    const wnbaGameMatch      = hash.match(/^wnba-game-([A-Za-z0-9]+)$/);
    const ncaabGameMatch     = hash.match(/^ncaab-game-([A-Za-z0-9]+)$/);
    const ncaabTeamMatch     = hash.match(/^ncaab-team-(\d+)$/);
    // D-185: neither had a branch, so a refreshed or shared #nba-game-{id} /
    // #nba-player-{id} landed on home.
    const nbaGameMatch       = hash.match(/^nba-game-([A-Za-z0-9]+)$/);
    const nbaPlayerMatch     = hash.match(/^nba-player-(\d+)$/);
    const nbaTeamMatch       = hash.match(/^nba-team-([A-Za-z]{2,4})$/);

    // Cold-load restores below that bypass navigateTo() still log the entry view.
    if (mlbCompareMatch || mlbScorecardMatch || mlbPlayerMatch || mlbTeamMatch) _trackPageView(hash);

    if (mlbCompareMatch) {
        _restoreMLBComparison(mlbCompareMatch[1], parseInt(mlbCompareMatch[2]), parseInt(mlbCompareMatch[3]));
    } else if (mlbScorecardMatch) {
        AppState.currentSport = 'mlb';
        _applySportUI('mlb');
        if (typeof _restoreMLBScorecard === 'function') {
            _restoreMLBScorecard(parseInt(mlbScorecardMatch[1]));
        }
    } else if (mlbLiveMatch) {
        AppState.currentSport = 'mlb';
        _applySportUI('mlb');
        navigateTo('mlb-live-' + mlbLiveMatch[1], false);
    } else if (mlbPlayerMatch) {
        _restoreMLBPlayerDetail(parseInt(mlbPlayerMatch[1]), mlbPlayerMatch[2] || 'hitting');
    } else if (mlbTeamMatch) {
        _restoreMLBTeamDetail(parseInt(mlbTeamMatch[1]));
    } else if (nflStatsMatch) {
        AppState.currentSport = 'nfl';
        _applySportUI('nfl');
        navigateTo(hash, false);
    } else if (nflEspnMatch) {
        AppState.currentSport = 'nfl';
        _applySportUI('nfl');
        AppState.currentView = 'nfl-player-espn-' + nflEspnMatch[1];
        showNFLEspnPlayer(nflEspnMatch[1]);
    } else if (nflPlayerMatch) {
        AppState.currentSport = 'nfl';
        _applySportUI('nfl');
        navigateTo('nfl-player-' + nflPlayerMatch[1], false);
    } else if (ncaafPlayerMatch) {
        AppState.currentSport = 'ncaaf';
        _applySportUI('ncaaf');
        navigateTo('ncaaf-player-' + ncaafPlayerMatch[1], false);
    } else if (wnbaPlayerMatch) {
        AppState.currentSport = 'wnba';
        _applySportUI('wnba');
        navigateTo('wnba-player-' + wnbaPlayerMatch[1], false);
    } else if (wnbaGameMatch) {
        AppState.currentSport = 'wnba';
        _applySportUI('wnba');
        navigateTo('wnba-game-' + wnbaGameMatch[1], false);
    } else if (ncaabGameMatch) {
        AppState.currentSport = 'ncaab';
        _applySportUI('ncaab');
        navigateTo('ncaab-game-' + ncaabGameMatch[1], false);
    } else if (nbaGameMatch || nbaPlayerMatch || nbaTeamMatch) {
        AppState.currentSport = 'nba';
        _applySportUI('nba');
        navigateTo(hash, false);
    } else if (ncaafTeamMatch) {
        AppState.currentSport = 'ncaaf';
        _applySportUI('ncaaf');
        navigateTo('ncaaf-team-' + ncaafTeamMatch[1], false);
    } else if (ncaabTeamMatch) {
        AppState.currentSport = 'ncaab';
        _applySportUI('ncaab');
        navigateTo('ncaab-team-' + ncaabTeamMatch[1], false);
    } else if (ncaafGameMatch) {
        // D-132: mirrors nflGameMatch below -- was entirely missing, so a fresh
        // load of #ncaaf-game-{id} (a typed URL, bookmark, or shared hash link)
        // silently fell through to home instead of the game.
        AppState.currentSport = 'ncaaf';
        _applySportUI('ncaaf');
        navigateTo('ncaaf-game-' + ncaafGameMatch[1], false);
    } else if (nflTeamMatch) {
        AppState.currentSport = 'nfl';
        _applySportUI('nfl');
        navigateTo('nfl-team-' + nflTeamMatch[1], false);
    } else if (nflCompareMatch) {
        AppState.currentSport = 'nfl';
        _applySportUI('nfl');
        AppState.currentView = 'nfl-compare';
        loadNFLCompare();
    } else if (nflGameMatch) {
        AppState.currentSport = 'nfl';
        _applySportUI('nfl');
        navigateTo(nflGameMatch[0], false);
    } else {
        // Malformed deep-link? Warn if hash looks like it was meant to be a known pattern
        const knownPrefixes = ['player-', 'team-', 'mlb-player-', 'mlb-compare-', 'mlb-live-', 'mlb-scorecard-'];
        if (knownPrefixes.some(p => hash.startsWith(p))) {
            Logger.warn(`Unrecognised hash: #${hash} — falling back to home`, undefined, 'NAV');
            ErrorHandler.toast(`Link not found (#${hash}) — showing home view.`, 'warn', { duration: 4000 });
            navigateTo('home', false);
            return;
        }

        const mlbViews = ['mlb-home', 'mlb-players', 'mlb-leaders', 'mlb-teams', 'mlb-games', 'mlb-standings', 'mlb-builder', 'mlb-prep', 'mlb-compare', 'mlb-highlight-card'];
        const nflViews = ['nfl-home', 'nfl-players', 'nfl-rankings', 'nfl-draftkit', 'nfl-sos', 'nfl-leaders', 'nfl-powerrankings', 'nfl-trending', 'nfl-injuries', 'nfl-waivers', 'nfl-pickem', 'nfl-leagues', 'nfl-teams', 'nfl-games', 'nfl-standings', 'nfl-playoff-path', 'nfl-mock', 'nfl-mydrafts', 'nfl-myleague', 'nfl-compare', 'nfl-highlight-card'];
        const nhlViews = ['nhl-players', 'nhl-leaders', 'nhl-teams', 'nhl-games', 'nhl-standings'];
        const ncaafViews = ['ncaaf-home', 'ncaaf-scores', 'ncaaf-standings', 'ncaaf-teams', 'ncaaf-rankings', 'ncaaf-playoff', 'ncaaf-leaders', 'ncaaf-powerrankings'];
        const ncaabViews = ['ncaab-home', 'ncaab-scores', 'ncaab-standings', 'ncaab-teams', 'ncaab-rankings', 'ncaab-leaders', 'ncaab-powerrankings'];
        const wnbaViews = ['wnba-home', 'wnba-scores', 'wnba-standings', 'wnba-teams', 'wnba-leaders', 'wnba-playoffs', 'wnba-powerrankings'];
        // nba-* array added D-161 follow-up (2026-09-14) -- this was missing
        // entirely (unlike every other sport above), a real bug live-verified
        // via a fresh puppeteer page load: #nba-scores/#nba-standings/etc.
        // fell through all the way to the final catch-all below and landed on
        // home instead of the real view, while the identical #wnba-scores/
        // #ncaaf-scores links already worked correctly. `home`/`arcade`/`news`
        // are the real remaining sport-agnostic bare views (the old NBA-only
        // 'players'/'leaders'/'teams'/'games'/'standings'/'builder' entries
        // that used to live in this array are gone -- their target routes no
        // longer exist, see the switch-case removal above).
        const nbaViews = ['nba-home', 'nba-scores', 'nba-standings', 'nba-teams', 'nba-leaders', 'nba-powerrankings'];
        const sharedViews = ['home', 'arcade', 'news'];
        if (mlbViews.includes(hash)) {
            AppState.currentSport = 'mlb';
            _applySportUI('mlb');
            navigateTo(hash, false);
        } else if (nflViews.includes(hash) || /^nfl-playoff-path-[a-z]{2,3}$/i.test(hash)) {
            AppState.currentSport = 'nfl';
            _applySportUI('nfl');
            navigateTo(hash, false);
        } else if (nhlViews.includes(hash)) {
            AppState.currentSport = 'nhl';
            _applySportUI('nhl');
            navigateTo(hash, false);
        } else if (ncaafViews.includes(hash)) {
            AppState.currentSport = 'ncaaf';
            _applySportUI('ncaaf');
            navigateTo(hash, false);
        } else if (ncaabViews.includes(hash)) {
            AppState.currentSport = 'ncaab';
            _applySportUI('ncaab');
            navigateTo(hash, false);
        } else if (wnbaViews.includes(hash)) {
            AppState.currentSport = 'wnba';
            _applySportUI('wnba');
            navigateTo(hash, false);
        } else if (nbaViews.includes(hash)) {
            AppState.currentSport = 'nba';
            _applySportUI('nba');
            navigateTo(hash, false);
        } else if (hash === 'account' || hash === 'dashboard') {
            // Mobile audit fix (2026-08-09): these sport-agnostic account-system views
            // aren't part of any per-sport view array above, so they fell through to the
            // nbaViews-only check below and silently bounced to home on a refresh or a
            // shared/bookmarked #account or #dashboard link -- confirmed live (found while
            // auditing the newly-added #dashboard route). Neither belongs in nbaViews
            // (they're not NBA views), so they get their own explicit pass-through instead.
            navigateTo(hash, false);
        } else {
            navigateTo(sharedViews.includes(hash) ? hash : 'home', false);
        }
    }
}

// Updates brand text/icon for the active sport
// Per-sport sub-nav tab sets. NFL is the D-012 light surface: Scores/Standings/Teams.
// D-103 (2026-08-15): "Analytics" split into "Stats & Leaders" (pure stat-browsing)
// and "Tools" (Builder/Prep/Highlight/Arcade) — the old single dropdown mixed both,
// which is exactly the mislabel flagged 2026-08-10 and reopened in D-102/D-103.
// `children` (a flat item array) is now `cols` (an array of {t?, items} groups) so a
// dropdown can render as one or several labeled columns in the full-width mega-panel
// (see _renderSubNav). A `cols` entry with no `t` renders as an untitled single column.
const SUB_NAV_TABS = {
    // Home (the D-042 front door) and sport-neutral pages (/stories, /about)
    // render this cross-sport set. They used to borrow MLB's, so "Stories" on
    // the home page silently meant MLB stories. Nothing here may be scoped to
    // one sport (tests/homeNav.test.js).
    home: [
        { v: 'home', l: 'Today' },
        { href: '/stories', l: 'Stories' },
        { href: '/videos', l: 'Videos' },
        { href: '/about', l: 'About' },
    ],
    mlb: [
        { v: 'mlb-players', l: 'Players' },
        { v: 'mlb-teams', l: 'Teams' },
        { v: 'mlb-standings', l: 'Standings' },
        { l: 'Stats & Leaders', cols: [
            { items: [{ v: 'mlb-leaders', l: 'Leaders' }, { v: 'mlb-compare', l: 'Compare' }] },
        ] },
        { l: 'Tools', cols: [
            { items: [
                { v: 'mlb-builder', l: 'Stat Builder' }, { v: 'mlb-prep', l: 'Game Prep' },
                { v: 'mlb-highlight-card', l: 'Highlight Card' }, { v: 'arcade', l: 'Arcade' },
            ] },
        ] },
        { href: '/mlb/stories', l: 'Stories' },
        { v: 'news', l: 'News' },
    ],
    nfl: [
        { v: 'nfl-leaders', l: 'Stats' },
        { v: 'nfl-teams', l: 'Teams' },
        { v: 'nfl-standings', l: 'Standings' },
        { l: 'Analytics', cols: [
            { items: [{ v: 'nfl-playoff-path', l: 'Playoff Path' }, { v: 'nfl-powerrankings', l: 'Power Rankings' }, { v: 'nfl-compare', l: 'Compare' }, { v: 'nfl-highlight-card', l: 'Highlight Card' }] },
        ] },
        // Grouped into Draft Prep / In-Season (D-103) — mirrors what MENU_TABS.nfl's
        // mobile grouping already did; the desktop dropdown was the one place this
        // 10-item list still rendered flat. `nfl-compare` dropped from here (was
        // listed in both Analytics and Fantasy before this pass) — it's reachable
        // from Stats & Leaders now, no view lost, just one path instead of two.
        { l: 'Fantasy', cols: [
            { t: 'Draft Prep', items: [
                { v: 'nfl-draftkit', l: 'Draft HQ' }, { v: 'nfl-rankings', l: 'ADP Rankings' },
                { v: 'nfl-sos', l: 'Schedule' }, { v: 'nfl-mock', l: 'Mock Draft' }, { v: 'nfl-mydrafts', l: 'My Drafts' },
            ] },
            { t: 'In-Season', items: [
                { v: 'nfl-myleague', l: 'My League' }, { v: 'nfl-trending', l: 'Trending' },
                { v: 'nfl-injuries', l: 'Injury Report' }, { v: 'nfl-waivers', l: 'Waiver Wire' },
                { v: 'nfl-pickem', l: "Pick'em" }, { v: 'nfl-leagues', l: 'Leagues' },
            ] },
        ] },
        { href: '/nfl/stories', l: 'Stories' },
        { v: 'news', l: 'News' },
    ],
    ncaaf: [
        { v: 'ncaaf-scores', l: 'Scores' },
        { v: 'ncaaf-standings', l: 'Standings' },
        { v: 'ncaaf-teams', l: 'Teams' },
        { v: 'ncaaf-rankings', l: 'Rankings' },
        { v: 'ncaaf-playoff', l: 'Playoff' },
        { v: 'ncaaf-leaders', l: 'Leaders' },
        { v: 'ncaaf-powerrankings', l: 'Power Rankings' },
        { href: '/ncaaf/stories', l: 'Stories' },
        { v: 'news', l: 'News' },
    ],
    ncaab: [
        { v: 'ncaab-scores', l: 'Scores' },
        { v: 'ncaab-standings', l: 'Standings' },
        { v: 'ncaab-teams', l: 'Teams' },
        { v: 'ncaab-rankings', l: 'Rankings' },
        { v: 'ncaab-leaders', l: 'Leaders' },
        { v: 'ncaab-powerrankings', l: 'Power Rankings' },
        { href: '/ncaab/stories', l: 'Stories' },
        { v: 'news', l: 'News' },
    ],
    wnba: [
        { v: 'wnba-scores', l: 'Scores' },
        { v: 'wnba-standings', l: 'Standings' },
        { v: 'wnba-teams', l: 'Teams' },
        { v: 'wnba-leaders', l: 'Leaders' },
        { v: 'wnba-playoffs', l: 'Playoff Picture' },
        { v: 'wnba-powerrankings', l: 'Power Rankings' },
        { v: 'news', l: 'News' },
    ],
    // nba (D-161): flat Scores/Standings/Teams/Leaders/News, same shape as
    // ncaab's — but Leaders is real here (unlike ncaab's deferral), matching
    // wnba's own v1 scope instead.
    nba: [
        { v: 'nba-scores', l: 'Scores' },
        { v: 'nba-standings', l: 'Standings' },
        { v: 'nba-teams', l: 'Teams' },
        { v: 'nba-leaders', l: 'Leaders' },
        { v: 'nba-powerrankings', l: 'Power Rankings' },
        { href: '/nba/stories', l: 'Stories' },
        { v: 'news', l: 'News' },
    ],
};

// Nav items with an href are edge-rendered pages (Stories), not SPA views:
// navigateTo() never sees them, so their active state comes from the path.
function _navLinkCurrent(href) {
    return location.pathname === href || location.pathname.startsWith(href + '/');
}

function _renderSubNav(sport) {
    const nav = document.getElementById('subNav');
    if (!nav) return;
    const tabs = SUB_NAV_TABS[sport] || SUB_NAV_TABS.mlb;
    nav.setAttribute('aria-label', `${(sport || 'mlb').toUpperCase()} navigation`);
    nav.innerHTML = tabs.map((t, i) => {
        if (t.cols) {
            const menuId = `subcat-${sport}-${i}`;
            const childViews = t.cols.flatMap(c => c.items).flatMap(c => [c.v, ...(c.also || [])]).join(' ');
            // D-103: full-width mega-panel, one or more labeled columns per dropdown
            // (was a single flat flyout list — see _toggleSubNavMenu for why the
            // positioning got simpler, not just the markup).
            const cols = t.cols.map(col => `<div class="mega-col">
                ${col.t ? `<h4>${col.t}</h4>` : ''}
                ${col.items.map(c => `<button class="nav-tab sub-nav-drop-item" data-view="${c.v}" role="menuitem">${c.l}</button>`).join('')}
            </div>`).join('');
            return `<div class="sub-nav-cat" data-children="${childViews}">
                <button class="nav-tab sub-nav-parent" type="button" aria-haspopup="true" aria-expanded="false" aria-controls="${menuId}">${t.l}<span class="sub-nav-caret" aria-hidden="true">▾</span></button>
                <div class="sub-nav-menu mega-panel" id="${menuId}" role="menu" hidden><div class="mega-grid" style="--cols:${t.cols.length}">${cols}</div></div>
            </div>`;
        }
        if (t.href) return `<a class="nav-tab sub-nav-item${_navLinkCurrent(t.href) ? ' active' : ''}" href="${t.href}">${t.l}</a>`;
        return `<button class="nav-tab sub-nav-item" data-view="${t.v}">${t.l}</button>`;
    }).join('');
    nav.querySelectorAll(`.nav-tab[data-view="${AppState.currentView}"]`).forEach(t => t.classList.add('active'));
    _syncSubNavParents(AppState.currentView);
}

// Category-dropdown controller (D-026 P2, widened to a full-width mega-panel D-103).
// The panel is `position: absolute; left:0; right:0; top:100%` against `header`
// (already `position: sticky`, which establishes the containing block) — spans the
// full header width regardless of which pillar tab opened it, so no per-button
// getBoundingClientRect() positioning is needed anymore (the old per-trigger-anchored
// flyout used position:fixed + JS-computed left/top because .sub-nav is overflow-x:auto,
// which would've clipped an absolutely-positioned child of *that* element specifically —
// anchoring to `header` instead sidesteps the clip entirely).
function _syncSubNavParents(view) {
    document.querySelectorAll('#subNav .sub-nav-cat').forEach(cat => {
        const kids = (cat.dataset.children || '').split(' ');
        const parent = cat.querySelector('.sub-nav-parent');
        if (parent) parent.classList.toggle('active', kids.includes(view));
    });
}
function _closeSubNavMenus() {
    document.querySelectorAll('#subNav .sub-nav-menu:not([hidden])').forEach(m => { m.hidden = true; });
    document.querySelectorAll('#subNav .sub-nav-parent[aria-expanded="true"]').forEach(p => p.setAttribute('aria-expanded', 'false'));
}
function _toggleSubNavMenu(parent) {
    const cat = parent.closest('.sub-nav-cat');
    const menu = cat && cat.querySelector('.sub-nav-menu');
    if (!menu) return;
    const willOpen = menu.hidden;
    _closeSubNavMenus();
    if (willOpen) {
        menu.hidden = false;
        parent.setAttribute('aria-expanded', 'true');
    }
}

const _NAV_ICONS = {
    search:    '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg>',
    players:   '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5" r="2.5"/><path d="M3 14c0-2.8 2.2-5 5-5s5 2.2 5 5"/></svg>',
    leaders:   '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 2h6v4a3 3 0 01-6 0V2z"/><path d="M5 5H3a2 2 0 002 2"/><path d="M11 5h2a2 2 0 01-2 2"/><path d="M8 9v2.5M6 13h4"/></svg>',
    scores:    '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3.5" width="12" height="10.5" rx="1.5"/><path d="M2 7.5h12M5.5 1.5v4M10.5 1.5v4"/></svg>',
    standings: '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 13.5V10M7 13.5V6M11.5 13.5V3"/><path d="M1.5 13.5h13"/></svg>',
    extra:     '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="10" height="11" rx="1"/><path d="M6.5 3a1.5 1.5 0 013 0"/><path d="M5.5 7.5h5M5.5 10.5h3.5"/></svg>',
    teams:     '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.5L2.5 4v4C2.5 11.5 5 14 8 15c3-1 5.5-3.5 5.5-7V4L8 1.5z"/></svg>',
    builder:   '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2L14 5 6 13H3v-3L11 2z"/><path d="M9 4l3 3"/></svg>',
    compare:   '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="3" width="5" height="10" rx="1"/><rect x="9.5" y="3" width="5" height="10" rx="1"/></svg>',
    arcade:    '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="4.5" width="13" height="7" rx="2.5"/><path d="M5 8h2M6 7v2"/><circle cx="11" cy="7.5" r="0.75" fill="currentColor" stroke="none"/><circle cx="13" cy="7.5" r="0.75" fill="currentColor" stroke="none"/></svg>',
    trending:  '<svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 11l4-4 3 3 5-6"/><path d="M11 4h3v3"/></svg>',
};

// D-103: 'Stats' renamed 'Stats & Leaders' and Compare moved into it (was
// mislabeled under 'Tools' on both sports — Compare is stat-browsing, not a
// tool) to match the desktop mega-menu's Stats & Leaders / Tools split.
const MENU_TABS = {
    // `sports: true` expands to one button per SPORTS entry: on mobile the
    // switcher shows only the active sport, and home has none.
    home: [
        { group:'SportStrata' },
        { v:'home', l:'Today', i:'scores' }, { href:'/stories', l:'Stories', i:'trending' },
        { href:'/videos', l:'Videos', i:'trending' },
        { v:'arcade', l:'Arcade', i:'arcade' }, { href:'/about', l:'About', i:'extra' },
        { group:'Sports' },
        { sports: true },
    ],
    mlb: [
        { group:'Stats & Leaders' },
        { v:'mlb-players', l:'Players', i:'players' }, { v:'mlb-leaders', l:'Leaders', i:'leaders' },
        { v:'mlb-teams', l:'Teams', i:'teams' }, { v:'mlb-standings', l:'Standings', i:'standings' },
        { v:'mlb-games', l:'Scores', i:'scores' }, { v:'mlb-compare', l:'Compare', i:'compare' }, { href:'/mlb/stories', l:'Stories', i:'extra' }, { v:'news', l:'News', i:'extra' },
        { group:'Tools' },
        { v:'mlb-builder', l:'Stat Builder', i:'builder' },
        { v:'mlb-prep', l:'Game Prep', i:'extra' }, { v:'mlb-highlight-card', l:'Highlight Card', i:'extra' }, { v:'arcade', l:'Arcade', i:'arcade' },
    ],
    nfl: [
        { group:'Stats & Leaders' },
        { v:'nfl-leaders', l:'Stats', i:'leaders' },
        { v:'nfl-teams', l:'Teams', i:'teams' }, { v:'nfl-standings', l:'Standings', i:'standings' },
        { v:'nfl-playoff-path', l:'Playoff Path', i:'standings' },
        { v:'nfl-games', l:'Scores', i:'scores' }, { v:'nfl-compare', l:'Compare', i:'compare' },
        { v:'nfl-powerrankings', l:'Power Rankings', i:'leaders' }, { href:'/nfl/stories', l:'Stories', i:'extra' }, { v:'news', l:'News', i:'extra' },
        { group:'Draft Prep' },
        { v:'nfl-draftkit', l:'Draft HQ', i:'extra' }, { v:'nfl-rankings', l:'ADP Rankings', i:'extra' },
        { v:'nfl-sos', l:'Schedule', i:'extra' }, { v:'nfl-mock', l:'Mock Draft', i:'extra' },
        { v:'nfl-mydrafts', l:'My Drafts', i:'extra' },
        { group:'In-Season' },
        { v:'nfl-myleague', l:'My League', i:'extra' },
        { v:'nfl-trending', l:'Trending', i:'extra' }, { v:'nfl-injuries', l:'Injury Report', i:'extra' },
        { v:'nfl-waivers', l:'Waiver Wire', i:'extra' }, { v:'nfl-pickem', l:"Pick'em", i:'extra' },
        { v:'nfl-leagues', l:'Leagues', i:'extra' },
        { group:'Tools' },
        { v:'nfl-highlight-card', l:'Highlight Card', i:'extra' },
    ],
    ncaaf: [
        { group:'College Football' },
        { v:'ncaaf-scores', l:'Scores', i:'scores' }, { v:'ncaaf-standings', l:'Standings', i:'standings' },
        { v:'ncaaf-teams', l:'Teams', i:'teams' }, { v:'ncaaf-rankings', l:'Rankings', i:'leaders' },
        { v:'ncaaf-playoff', l:'Playoff', i:'standings' },
        { v:'ncaaf-leaders', l:'Leaders', i:'leaders' }, { v:'ncaaf-powerrankings', l:'Power Rankings', i:'leaders' },
        { href:'/ncaaf/stories', l:'Stories', i:'extra' }, { v:'news', l:'News', i:'extra' },
    ],
    ncaab: [
        { group:'College Basketball' },
        { v:'ncaab-scores', l:'Scores', i:'scores' }, { v:'ncaab-standings', l:'Standings', i:'standings' },
        { v:'ncaab-teams', l:'Teams', i:'teams' }, { v:'ncaab-rankings', l:'Rankings', i:'leaders' },
        { v:'ncaab-leaders', l:'Leaders', i:'leaders' },
        { v:'ncaab-powerrankings', l:'Power Rankings', i:'leaders' }, { href:'/ncaab/stories', l:'Stories', i:'extra' },
        { v:'news', l:'News', i:'extra' },
    ],
    wnba: [
        { group:'WNBA' },
        { v:'wnba-scores', l:'Scores', i:'scores' }, { v:'wnba-standings', l:'Standings', i:'standings' },
        { v:'wnba-teams', l:'Teams', i:'teams' }, { v:'wnba-leaders', l:'Leaders', i:'leaders' },
        { v:'wnba-playoffs', l:'Playoff Picture', i:'leaders' }, { v:'wnba-powerrankings', l:'Power Rankings', i:'leaders' },
        { v:'news', l:'News', i:'extra' },
    ],
    nba: [
        { group:'NBA' },
        { v:'nba-scores', l:'Scores', i:'scores' }, { v:'nba-standings', l:'Standings', i:'standings' },
        { v:'nba-teams', l:'Teams', i:'teams' }, { v:'nba-leaders', l:'Leaders', i:'leaders' },
        { v:'nba-powerrankings', l:'Power Rankings', i:'leaders' }, { href:'/nba/stories', l:'Stories', i:'extra' },
        { v:'news', l:'News', i:'extra' },
    ],
};

function _renderMenuPanel(sport) {
    const panel = document.getElementById('menuPanel');
    const grid = panel && panel.querySelector('.menu-grid');
    if (!grid) return;
    const tabs = MENU_TABS[sport] || MENU_TABS.mlb;
    grid.setAttribute('aria-label', `${(sport || 'mlb').toUpperCase()} navigation`);
    const items = tabs.flatMap(t => (t.sports ? SPORTS.map(s => ({ sport: s.id, l: s.label, i: 'teams' })) : [t]));
    grid.innerHTML = items.map(t => t.group
        ? `<div class="menu-section" role="presentation">${t.group}</div>`
        : t.sport
            ? `<button class="nav-tab menu-item" type="button" data-sport-go="${t.sport}"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span>${t.l}</span></button>`
        : t.href
            ? `<a class="nav-tab menu-item${_navLinkCurrent(t.href) ? ' active' : ''}" href="${t.href}"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span>${t.l}</span></a>`
            : `<button class="nav-tab menu-item" data-view="${t.v}"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span>${t.l}</span></button>`
    ).join('');
    grid.querySelectorAll(`.nav-tab[data-view="${AppState.currentView}"]`).forEach(t => t.classList.add('active'));
}

const BOTTOM_NAV_TABS = {
    home: [
        { v: 'home', l: 'Today', i: 'scores' }, { href: '/stories', l: 'Stories', i: 'trending' },
        { search: true, l: 'Search', i: 'search' }, { href: '/videos', l: 'Videos', i: 'leaders' },
        { more: true, l: 'More', i: 'extra' },
    ],
    mlb: [
        { v: 'mlb-games', l: 'Scores', i: 'scores' }, { v: 'mlb-players', l: 'Players', i: 'players' },
        { v: 'mlb-leaders', l: 'Leaders', i: 'leaders' }, { v: 'mlb-standings', l: 'Standings', i: 'standings' },
        { more: true, l: 'More', i: 'extra' },
    ],
    nfl: [
        { v: 'nfl-games', l: 'Scores', i: 'scores' }, { v: 'nfl-leaders', l: 'Stats', i: 'leaders' },
        { v: 'nfl-standings', l: 'Standings', i: 'standings' }, { v: 'nfl-teams', l: 'Teams', i: 'teams' },
        { more: true, l: 'More', i: 'extra' },
    ],
    ncaaf: [
        { v: 'ncaaf-scores', l: 'Scores', i: 'scores' }, { v: 'ncaaf-standings', l: 'Standings', i: 'standings' },
        { v: 'ncaaf-leaders', l: 'Leaders', i: 'leaders' }, { v: 'ncaaf-teams', l: 'Teams', i: 'teams' },
        { more: true, l: 'More', i: 'extra' },
    ],
    ncaab: [
        { v: 'ncaab-scores', l: 'Scores', i: 'scores' }, { v: 'ncaab-standings', l: 'Standings', i: 'standings' },
        { v: 'ncaab-rankings', l: 'Rankings', i: 'leaders' }, { v: 'ncaab-teams', l: 'Teams', i: 'teams' },
        { more: true, l: 'More', i: 'extra' },
    ],
    wnba: [
        { v: 'wnba-scores', l: 'Scores', i: 'scores' }, { v: 'wnba-standings', l: 'Standings', i: 'standings' },
        { v: 'wnba-leaders', l: 'Leaders', i: 'leaders' }, { v: 'wnba-teams', l: 'Teams', i: 'teams' },
        { more: true, l: 'More', i: 'extra' },
    ],
    nba: [
        { v: 'nba-scores', l: 'Scores', i: 'scores' }, { v: 'nba-standings', l: 'Standings', i: 'standings' },
        { v: 'nba-leaders', l: 'Leaders', i: 'leaders' }, { v: 'nba-teams', l: 'Teams', i: 'teams' },
        { more: true, l: 'More', i: 'extra' },
    ],
};

function _renderBottomNav(sport) {
    const nav = document.getElementById('bottomNav');
    if (!nav) return;
    const tabs = BOTTOM_NAV_TABS[sport] || BOTTOM_NAV_TABS.mlb;
    nav.innerHTML = tabs.map(t => t.more
        ? `<button class="nav-tab bottom-more" type="button" aria-label="More options"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span class="bottom-nav-label">${t.l}</span></button>`
        : t.search
            ? `<button class="nav-tab" type="button" aria-label="Search (Ctrl K)" onclick="if(typeof openGlobalSearch==='function')openGlobalSearch()"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span class="bottom-nav-label">${t.l}</span></button>`
        : t.href
            ? `<a class="nav-tab${_navLinkCurrent(t.href) ? ' active' : ''}" href="${t.href}"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span class="bottom-nav-label">${t.l}</span></a>`
        : `<button class="nav-tab" data-view="${t.v}"><span class="nav-icon">${_NAV_ICONS[t.i] || ''}</span><span class="bottom-nav-label">${t.l}</span></button>`
    ).join('');
    nav.querySelectorAll(`.nav-tab[data-view="${AppState.currentView}"]`).forEach(t => t.classList.add('active'));
}

// Data-driven sport switcher (D-026) — add a sport by adding one entry here.
// Only functional sports are listed: NBA waits on P1-006 (BDL key), NHL on
// promotion from preview — surfacing a broken sport tab is worse than omitting it.
// ncaab (D-052, ratified 2026-08-10): registry entry added as P1 — a pure enabler,
// deliberately NOT yet in the ordered SPORTS list below, so it stays invisible in
// the switcher/picker band until its data layer (functions/api/ncaab.js, js/ncaab.js,
// Scores view) ships in P2. Same phasing discipline D-042 used for NCAAF.
// `icon` values are _ICON keys (js/config.js), not emoji, since 2026-09-07's
// site-wide emoji-removal pass -- render sites must use _iconSvg(meta.icon)
// into .innerHTML, not .textContent (see _renderSportSwitch/_applySportUI below).
// Single source of truth for "the scores view for this sport" — mlb/nfl/nhl
// use `{sport}-games`, ncaaf/ncaab/wnba/nba use `{sport}-scores`. Root-caused
// bug (D-161 follow-up, 2026-09-14): the ticker SCORES button's click handler
// (js/app.js's setupTickerNav) used to keep its OWN hardcoded copy of this
// map, independently of `_applySportUI`'s dataset.view assignment below — the
// two had drifted apart (the handler's copy still said `nba: 'games'`, the
// pre-registry bare-name view, and never had ncaaf/ncaab/wnba entries at
// all, silently falling through to that same dead 'games' view for every
// sport but mlb/nfl/nhl). One map, read by both, so they can't drift again.
const _SPORT_SCORES_VIEW = {
    mlb: 'mlb-games', nfl: 'nfl-games', nhl: 'nhl-games',
    ncaaf: 'ncaaf-scores', ncaab: 'ncaab-scores', wnba: 'wnba-scores', nba: 'nba-scores',
};
const SPORTS_META = {
    nba:   { id: 'nba',   label: 'NBA',   icon: 'basketball', sub: 'NBA Analytics',    defaultView: 'nba-home',     accent: 'var(--accent)' },
    mlb:   { id: 'mlb',   label: 'MLB',   icon: 'baseball',   sub: 'MLB Analytics',    defaultView: 'mlb-home',     accent: 'var(--accent)' },
    nfl:   { id: 'nfl',   label: 'NFL',   icon: 'football',   sub: 'NFL Analytics',    defaultView: 'nfl-home',     accent: 'var(--accent)' },
    nhl:   { id: 'nhl',   label: 'NHL',   icon: 'puck',       sub: 'NHL Analytics',    defaultView: 'nhl-players',  accent: 'var(--accent)' },
    ncaaf: { id: 'ncaaf', label: 'NCAAF', icon: 'football',   sub: 'College Football', defaultView: 'ncaaf-home',   accent: 'var(--accent)' },
    ncaab: { id: 'ncaab', label: 'NCAAB', icon: 'basketball', sub: 'College Basketball', defaultView: 'ncaab-home', accent: 'var(--accent)' },
    wnba:  { id: 'wnba',  label: 'WNBA',  icon: 'basketball', sub: 'WNBA',              defaultView: 'wnba-home',  accent: 'var(--accent)' },
};
// Ordered list shown in the sport switcher + home picker band (the live barbell + college sports).
// ncaab added here in P2 (D-052) — its data layer (functions/api/ncaab.js, js/ncaab.js) and
// Scores/Standings/Teams/Rankings views now exist, so it's safe to surface.
// wnba added D-092 (owner override of D-052's calendar-gap recommendation — see
// DECISIONS.md D-092) — data layer ships in the same pass as this registry entry,
// so no phased hold-back needed (unlike ncaab's P1/P2/P3 split).
// nba added D-161 (2026-09-14, owner-directed revival) — replaces the dead
// Ball Don't Lie v1 data layer with the same ESPN-proxy-clone pattern used
// by every sport since D-042 (see functions/api/nba.js, js/nba.js). Old
// bare-name NBA views ('players'/'teams'/'games'/'standings', still handled
// by the legacy switch at the bottom of renderCurrentView) are now dead code
// -- nothing in SUB_NAV_TABS/MENU_TABS/BOTTOM_NAV_TABS/defaultView points at
// them anymore, but they're left in place rather than deleted this session
// (see DECISIONS.md D-161 continuation) since js/teams.js and js/games.js's
// exact blast radius wasn't re-verified under this pass's time budget.
const SPORTS = ['mlb', 'nfl', 'ncaaf', 'ncaab', 'wnba', 'nba'].map(id => SPORTS_META[id]);

function _renderSportSwitch(sport) {
    const wrap = document.getElementById('sportSwitch') || document.querySelector('.sport-switch');
    if (!wrap) return;
    wrap.innerHTML = SPORTS.map(s => {
        const on = s.id === sport;
        return `<button class="sport-switch-btn${on ? ' sport-switch-btn--active' : ''}" data-sport="${s.id}" aria-pressed="${on}">${s.label}</button>`;
    }).join('');
    // Mobile trigger (2026-08-29 rework, see css/main.css) mirrors whichever sport is
    // active so .sport-switch-trigger always reads correctly even though the full list
    // now lives in a dropdown instead of an inline row. sport === null is the neutral
    // Home state (_renderSportSwitch(null)) — no sport reads as active.
    const meta = SPORTS_META[sport];
    const triggerIcon = document.getElementById('sportSwitchTriggerIcon');
    const triggerLabel = document.getElementById('sportSwitchTriggerLabel');
    // .innerHTML, not .textContent (2026-09-07 emoji removal) -- meta.icon is
    // now an _ICON key rendered as SVG, not a raw emoji character.
    if (triggerIcon) triggerIcon.innerHTML = _iconSvg(meta ? meta.icon : 'house', 14);
    if (triggerLabel) triggerLabel.textContent = meta ? meta.label : 'Sports';
    if (typeof GameDay !== 'undefined') GameDay.slidePill();
}

// Followed-teams rail (D-103, DECISIONS.md) — a compact, cross-sport strip of the
// user's followed teams so checking on them doesn't require picking a sport first
// (the JTBD gap Vera named: today that's a minimum of two decisions). Deliberately
// NOT inside <header> — the header's rendered height is load-bearing for scroll-offset
// math throughout the JS (see CLAUDE.md "Header Layout"), and this rail is optional,
// personalized content that shouldn't force every session to carry that risk. It
// renders as the first element of the normal document flow, right above <main>,
// scrolling away with the page rather than staying pinned — a deliberate scope
// narrowing from the reimagine concept's pinned-header placement (see ISSUES.md).
//
// Fully signed-out capable: AuthState.follows already works logged-out (js/auth.js) —
// this is a new renderer against existing data, not a new data layer. Reuses the exact
// resolution helpers the Dashboard view already built (_dashGroupFollows/_dashTeamLogo/
// _dashTodayGamesFor, js/app.js) so logo/live-enrichment coverage matches Dashboard's
// own disclosed scope exactly: logos resolve for mlb/nfl only, live "today" enrichment
// for mlb/nfl/ncaaf only. ncaab/wnba followed teams render as text-only chips with no
// live state — a pre-existing gap this rail inherits from Dashboard, not one it
// introduces (see ISSUES.md "Fav rail — extend logo/live coverage to ncaab/wnba").
// D-103 follow-up (2026-08-15): fav-rail chips originally always sent the user
// to the sport's generic Teams list (`${sport}-teams`) regardless of which team
// they clicked — reported live post-ship. Each sport's real team-detail route
// needs a different key, so this resolves per sport rather than reusing one
// view for all of them:
//   nfl   — `nfl-team-{abbr}`   — abbreviation is the route key directly, and
//                                 _renderNFLView (navigation.js) has a real
//                                 `view.startsWith('nfl-team-')` branch, so
//                                 navigateTo() reaches showNFLTeamDetail fine.
//   mlb   — needs the numeric MLB Stats API team id, resolved from
//                                 AppState.mlbTeams (fetched here if not already
//                                 populated) by `.abbreviation`. Deliberately
//                                 calls showMLBTeamDetail(id) directly rather
//                                 than navigateTo('mlb-team-'+id): unlike NFL/
//                                 NCAAF, _renderMLBView's switch (navigation.js)
//                                 has no `mlb-team-` case at all — every other
//                                 call site in js/mlb.js reaches team detail by
//                                 calling showMLBTeamDetail() directly, which
//                                 does its own render + pushState + breadcrumb.
//                                 Routing this through navigateTo() logged
//                                 "Unknown MLB view: mlb-team-118" and silently
//                                 fell through to nothing — caught live 2026-08-15.
//   ncaaf — `ncaaf-team-{id}`   — needs the numeric ESPN team id; resolved from
//                                 fetchNCAAFStandings() (ApiCache-backed, same
//                                 call the Standings/Teams views already make)
//                                 by `.abbr`. _renderNCAAFView (js/ncaaf.js) DOES
//                                 have a `view.startsWith('ncaaf-team-')` branch,
//                                 so navigateTo() is correct here (unlike MLB).
//   nba   — `nba-team-{abbr}`   — ESPN abbr; showNBATeam (js/nba.js) aliases
//                                 the long forms (SAS, GSW, ...) itself.
//   ncaab — `ncaab-team-{id}`   — ESPN team id, resolved from fetchNCAABStandings()
//                                 by abbreviation, the NCAAF pattern (#116).
//   wnba — no team-detail view exists yet (its Teams-view chips aren't links
//          either, see js/wnba.js), so the Teams-list fallback is correct.
// Any lookup failure (offline, id not found, API error) falls back to the
// sport's Teams list rather than doing nothing.
async function _favRailGoToTeam(sport, abbr, fallbackView) {
    if (AppState.currentSport !== sport) {
        AppState.currentSport = sport;
        if (typeof _applySportUI === 'function') _applySportUI(sport);
    }

    if (sport === 'nfl') {
        navigateTo('nfl-team-' + abbr);
        return;
    }

    if (sport === 'mlb') {
        try {
            if (typeof fetchMLBTeams === 'function') {
                if (!AppState.mlbTeams || AppState.mlbTeams.length === 0) {
                    AppState.mlbTeams = await fetchMLBTeams();
                }
                const team = (AppState.mlbTeams || []).find(t => t.abbreviation === abbr);
                if (team && typeof showMLBTeamDetail === 'function') { showMLBTeamDetail(team.id); return; }
            }
        } catch (err) {
            Logger.warn('Fav-rail MLB team lookup failed', err, 'NAV');
        }
        navigateTo(fallbackView);
        return;
    }

    if (sport === 'ncaaf') {
        try {
            if (typeof fetchNCAAFStandings === 'function') {
                const season = (typeof _ncaaf !== 'undefined' && _ncaaf.season) ||
                    (typeof NCAAF_LAST_SEASON !== 'undefined' ? NCAAF_LAST_SEASON : undefined);
                const confs = await fetchNCAAFStandings(season);
                let found = null;
                for (const c of (confs || [])) {
                    found = (c.teams || []).find(t => t.abbr === abbr);
                    if (found) break;
                }
                if (found) { navigateTo('ncaaf-team-' + found.id); return; }
            }
        } catch (err) {
            Logger.warn('Fav-rail NCAAF team lookup failed', err, 'NAV');
        }
        navigateTo(fallbackView);
        return;
    }

    if (sport === 'nba') {
        navigateTo('nba-team-' + abbr);
        return;
    }

    if (sport === 'ncaab') {
        try {
            if (typeof fetchNCAABStandings === 'function' && typeof NCAAB_LAST_SEASON !== 'undefined') {
                const confs = await fetchNCAABStandings(NCAAB_LAST_SEASON);
                const found = _ncaabFindStanding(confs, null, abbr);
                if (found && found.row.id) { navigateTo('ncaab-team-' + found.row.id); return; }
            }
        } catch (err) {
            Logger.warn('Fav-rail NCAAB team lookup failed', err, 'NAV');
        }
        navigateTo(fallbackView);
        return;
    }

    // wnba — no team-detail view yet
    navigateTo(fallbackView);
}

async function _renderFavRail() {
    const host = document.getElementById('favRail');
    if (!host) return;

    if (typeof AuthState === 'undefined' || !AuthState.follows || !AuthState.follows.size ||
        typeof _dashGroupFollows !== 'function') {
        host.hidden = true;
        host.innerHTML = '';
        return;
    }

    const bySport = _dashGroupFollows();
    const teamEntries = [];
    Object.keys(bySport).forEach(sport => {
        (bySport[sport].teams || []).forEach(abbr => teamEntries.push({ sport, abbr }));
    });

    if (!teamEntries.length) {
        host.hidden = true;
        host.innerHTML = '';
        return;
    }

    host.hidden = false;
    const esc = typeof _escHtml === 'function' ? _escHtml : (s => String(s));
    host.innerHTML = '<span class="fr-label">Following</span>' + teamEntries.map(({ sport, abbr }) => {
        const logo = typeof _dashTeamLogo === 'function' ? _dashTeamLogo(sport, abbr) : null;
        const logoHtml = logo
            ? `<img class="fr-logo-img" src="${esc(logo)}" alt="" data-hide-on-error>`
            : `<span class="fr-logo" aria-hidden="true">${esc(abbr.slice(0, 2))}</span>`;
        // Fallback destination when a chip's specific team-detail route can't be
        // resolved (NCAAB/WNBA have no team-detail view yet; MLB/NCAAF id lookups
        // can fail) — the sport's Teams list is uniformly `${sport}-teams`
        // (confirmed against SUB_NAV_TABS/BOTTOM_NAV_TABS above) — deliberately NOT
        // app.js's _SPORT_TEAMS_VIEW/_SPORT_LABEL consts here: this function can run
        // at boot from setupNavigation() (called from app.js's own top-level code,
        // itself above where those consts are declared later in app.js), and a
        // `typeof` check on a not-yet-initialized `const` throws (TDZ), it doesn't
        // safely return 'undefined' like it would for a truly undeclared name. Use
        // this file's own already-initialized SPORTS_META instead.
        const view = `${sport}-teams`;
        const label = (SPORTS_META[sport] && SPORTS_META[sport].label) || sport.toUpperCase();
        return `<button class="fr-chip" data-fr-sport="${esc(sport)}" data-fr-abbr="${esc(abbr)}" data-fr-view="${esc(view)}">
            ${logoHtml}<span class="fr-team">${esc(abbr)}</span>
            <span class="fr-score" data-fr-score hidden></span>
            <span class="fr-state" data-fr-state>${esc(label)}</span>
        </button>`;
    }).join('');

    host.querySelectorAll('.fr-chip').forEach(chip => {
        chip.addEventListener('click', () => _favRailGoToTeam(
            chip.dataset.frSport, chip.dataset.frAbbr, chip.dataset.frView
        ));
    });

    // Live/today enrichment — fire-and-forget per sport so one slow or failing sport
    // never blocks another's chips from updating. Matches Dashboard's own mlb/nfl/ncaaf
    // scope exactly (_dashTodayGamesFor returns [] for any other sport).
    if (typeof _dashTodayGamesFor !== 'function') return;
    Object.keys(bySport).forEach(async sport => {
        const abbrs = bySport[sport].teams || [];
        if (!abbrs.length) return;
        let games = [];
        try { games = await _dashTodayGamesFor(sport, abbrs); } catch (_) { return; }
        games.forEach(g => {
            [g.home, g.away].forEach(side => {
                if (!side || !side.abbr) return;
                const chip = host.querySelector(`.fr-chip[data-fr-sport="${sport}"][data-fr-abbr="${side.abbr}"]`);
                if (!chip) return;
                const stateEl = chip.querySelector('[data-fr-state]');
                const scoreEl = chip.querySelector('[data-fr-score]');
                if (g.status === 'live') chip.classList.add('live');
                if (stateEl) stateEl.textContent = g.pillLabel || (g.status === 'live' ? 'Live' : g.status === 'final' ? 'Final' : 'Today');
                if (scoreEl && side.score != null) { scoreEl.textContent = side.score; scoreEl.hidden = false; }
            });
        });
    });
}

// The search covers every sport it indexes at once, whichever sport is
// active, so the prompt never names one (it read "Search MLB players" on
// home and "Search NCAAF players" where no NCAAF player is searchable).
function _applySportSearchPlaceholder() {
    const ph = 'Search players, teams, stats…';
    const box = document.getElementById('searchBox'); if (box) box.placeholder = ph;
    const modal = document.getElementById('searchModalInput'); if (modal) modal.placeholder = ph;
    const gbtn = document.getElementById('globalSearchBtn'); if (gbtn) gbtn.setAttribute('data-label', ph);
}

function _applySportUI(sport) {
    AppState._sportUI = sport;
    const brandIcon = document.getElementById('brandIcon');
    const brandSub  = document.getElementById('brandSub');
    // Home is the sport-agnostic front door (D-042): neutral brand, no sport forced
    // active in the switcher; the home picker band is the launchpad. The nav
    // surfaces render their own cross-sport 'home' set, never one sport's.
    if (sport === 'home') {
        // .innerHTML, not .textContent (2026-09-07 emoji removal) -- 'house'
        // is an _ICON key rendered as SVG, not a raw emoji character.
        if (brandIcon) brandIcon.innerHTML = _iconSvg('house', 20);
        if (brandSub)  brandSub.textContent  = 'Multi-Sport Analytics';
        document.getElementById('nflOffseasonStrip')?.remove();
        _renderSubNav('home');
        _renderBottomNav('home');
        _renderMenuPanel('home');
        _renderSportSwitch(null);
        _applySportSearchPlaceholder();
        return;
    }
    const meta = SPORTS_META[sport] || SPORTS_META.mlb;
    // .innerHTML, not .textContent (2026-09-07 emoji removal) -- meta.icon is
    // now an _ICON key rendered as SVG, not a raw emoji character.
    if (brandIcon) brandIcon.innerHTML = _iconSvg(meta.icon, 20);
    if (brandSub)  brandSub.textContent  = meta.sub;
    if (sport !== 'nfl') document.getElementById('nflOffseasonStrip')?.remove();
    const tickerScoresBtn = document.getElementById('tickerScoresBtn');
    if (tickerScoresBtn) tickerScoresBtn.dataset.view = _SPORT_SCORES_VIEW[sport] || `${sport}-games`;
    _renderSubNav(sport);
    _renderBottomNav(sport);
    _renderMenuPanel(sport);
    _renderSportSwitch(sport);
    _applySportSearchPlaceholder(sport);
}

// ── Utility ──────────────────────────────────────────────────

// ── SEO meta tag updates on each route change ─────────────────

const _PAGE_META = {
    'home':          { title: 'SportStrata — Today in Sports: Live Scores, Stats & Stories', desc: 'Live scores and today\'s games across MLB, the NFL, college football, the NBA, college basketball and the WNBA, with standings, stat leaders and SportStrata Stories.' },
    'mlb-players':   { title: 'SportStrata — MLB Players',    desc: 'Browse MLB player stats for hitting and pitching. Sortable, filterable, shareable.' },
    'mlb-leaders':   { title: 'SportStrata — MLB Leaders',    desc: 'MLB statistical leaders in batting average, ERA, home runs, and more.' },
    'mlb-teams':     { title: 'SportStrata — MLB Teams',      desc: 'MLB team rosters, stats, and recent results for all 30 teams.' },
    'mlb-games':     { title: 'SportStrata — MLB Scores',     desc: 'Live MLB scores, game results, and upcoming schedule.' },
    'mlb-standings': { title: 'SportStrata — MLB Standings',  desc: 'Current MLB standings by division and league.' },
    'mlb-builder':   { title: 'SportStrata — Stat Builder',   desc: 'Build custom MLB stats with any formula. Save and compare.' },
    'mlb-prep':      { title: 'SportStrata — Game Prep',      desc: 'Broadcast-ready MLB game prep sheets with pitcher matchups and key stats.' },
    'mlb-highlight-card': { title: 'SportStrata — Highlight Card Studio', desc: 'Build an animated, shareable highlight card for any player from a recent MLB game.' },
    'mlb-compare':   { title: 'SportStrata — Compare Players', desc: 'Side-by-side MLB player comparison with stat bars and percentile rings.' },
    'mlb-scorecard': { title: 'SportStrata — Game Scorecard',  desc: 'Play-by-play baseball scorecard for any MLB game.' },
    'arcade':        { title: 'SportStrata — Arcade',         desc: 'Baseball trivia and mini-games powered by real MLB data.' },
    'news':          { title: 'SportStrata — News',           desc: 'Latest NFL, MLB, and NCAAF headlines, injuries, and storylines.' },
    'nfl-sos':       { title: 'SportStrata — NFL Strength of Schedule', desc: 'Fantasy strength of schedule by position, weighted for the fantasy playoffs.' },
    'nfl-playoff-path': { title: 'What Does Your Team Need to Make the Playoffs? NFL Playoff Scenarios | SportStrata', desc: 'NFL playoff scenarios for all 32 teams: what your team must do, the help it needs, and who to root for this week.' },
    'nfl-pickem':    { title: "SportStrata — NFL Pick'em Confidence Helper", desc: "Rank each week's NFL games by confidence, blending DraftKings' line with ESPN's own model." },
    'nfl-leagues':   { title: "SportStrata — NFL Pick'em Leagues", desc: "Private NFL pick'em leagues with frozen spreads, kickoff locks, confidence points and graded standings." },
    'nfl-highlight-card': { title: 'SportStrata — NFL Highlight Card Studio', desc: 'Build an animated, shareable highlight card for any player from a recent NFL game.' },
    'ncaab-scores':    { title: 'SportStrata — College Basketball Scores',    desc: 'Live NCAA men\'s basketball scores and today\'s scoreboard.' },
    'ncaab-standings': { title: 'SportStrata — College Basketball Standings', desc: 'NCAA men\'s basketball standings by conference.' },
    'ncaab-teams':     { title: 'SportStrata — College Basketball Teams',     desc: 'Browse NCAA men\'s basketball teams by conference.' },
    'ncaab-rankings':  { title: 'SportStrata — College Basketball Rankings',  desc: 'AP and Coaches Poll Top 25 for NCAA men\'s basketball.' },
    'ncaab-leaders':   { title: 'SportStrata — College Basketball Leaders',   desc: 'NCAA men\'s basketball statistical leaders: points, rebounds, assists, steals, blocks and threes per game.' },
    'wnba-scores':     { title: 'SportStrata — WNBA Scores',    desc: 'Live WNBA scores and today\'s scoreboard.' },
    'wnba-standings':  { title: 'SportStrata — WNBA Standings', desc: 'WNBA standings by conference.' },
    'wnba-teams':      { title: 'SportStrata — WNBA Teams',     desc: 'Browse WNBA teams by conference.' },
    'wnba-leaders':    { title: 'SportStrata — WNBA Leaders',    desc: 'WNBA statistical leaders: points, rebounds, assists, steals, blocks.' },
    'wnba-playoffs':   { title: 'SportStrata — WNBA Playoff Picture', desc: 'Top-8-overall WNBA playoff picture, updated from live conference standings.' },
    'nba-scores':      { title: 'SportStrata — NBA Scores',    desc: 'Live NBA scores and today\'s scoreboard.' },
    'nba-standings':   { title: 'SportStrata — NBA Standings', desc: 'NBA standings by conference and division.' },
    'nba-teams':       { title: 'SportStrata — NBA Teams',     desc: 'Browse NBA teams by conference and division.' },
    'nba-leaders':     { title: 'SportStrata — NBA Leaders',   desc: 'NBA statistical leaders: points, rebounds, assists, steals, blocks.' },
    // NCAAF was the one sport missing here entirely (found in the NBA revival
    // sweep, 2026-09-14) — ncaab/wnba/nba all got entries when they shipped,
    // but ncaaf-* views fell through to _PAGE_META['home']'s MLB copy on
    // every client-side route change since D-042.
    'ncaaf-home':      { title: 'SportStrata — College Football', desc: 'NCAA college football scores, rankings, standings, and stat leaders.' },
    'ncaaf-scores':    { title: 'SportStrata — College Football Scores', desc: 'Live NCAA college football scores and today\'s scoreboard.' },
    'ncaaf-standings': { title: 'SportStrata — College Football Standings', desc: 'NCAA college football standings by conference.' },
    'ncaaf-teams':     { title: 'SportStrata — College Football Teams', desc: 'Browse NCAA college football teams by conference.' },
    'ncaaf-rankings':  { title: 'SportStrata — College Football Rankings', desc: 'AP, Coaches, and CFP Top 25 for NCAA college football.' },
    'ncaaf-playoff':   { title: 'SportStrata — College Football Playoff Bracket', desc: 'The 12-team College Football Playoff: projected field from the committee ranking, then the official bracket with live scores.' },
    'ncaaf-leaders':   { title: 'SportStrata — College Football Leaders', desc: 'NCAA college football statistical leaders by category.' },
};

// The edge templates write the canonical server-side (with the entity's real
// slug). Read via getAttribute: the .href property resolves an empty value to
// the current URL, query string included.
const _SERVER_CANON = (typeof document !== 'undefined')
    ? (document.getElementById('canonicalLink')?.getAttribute('href') || '')
    : '';

// Never echo the query string: utm/fbclid variants each claimed to be their own
// canonical, which Search Console reported as "Google chose different canonical".
function _canonicalUrl(serverCanon, host, pathname) {
    return serverCanon || `https://${host}${pathname}`;
}

// The edge-rendered path URL a hash view has (functions/_shell.js failSafeRoute,
// inverted), or null. Navigation only rewrites the hash, so without this every
// view reached in-app would keep the canonical of the page the visit began on.
const _PATH_SINGLE_VIEWS = new Set(['mlb-leaders', 'mlb-standings', 'nfl-leaders', 'nfl-standings', 'nfl-pickem',
    'ncaaf-standings', 'ncaaf-rankings', 'ncaaf-playoff', 'ncaaf-leaders', 'ncaab-standings', 'ncaab-leaders', 'wnba-standings', 'wnba-leaders', 'nba-standings', 'nba-leaders']);
function _viewPath(view) {
    const v = String(view || '');
    if (v === 'home') return '/';
    let m = /^(mlb|nfl|ncaaf|ncaab|wnba|nba)-home$/.exec(v);
    if (m) return `/${m[1]}`;
    if (_PATH_SINGLE_VIEWS.has(v)) return '/' + v.replace('-', '/');
    if ((m = /^nfl-playoff-path(?:-([A-Z]{2,3}))?$/i.exec(v))) return `/nfl/playoff-path${m[1] ? `/${m[1].toLowerCase()}` : ''}`;
    if ((m = /^nfl-team-([A-Z0-9]{2,4})$/i.exec(v))) return `/nfl/team/${m[1].toLowerCase()}`;
    if ((m = _NFL_GAME_VIEW_RE.exec(v))) return `/nfl/game/${m[1]}`;
    if ((m = /^nfl-player-([a-z0-9]+)$/i.exec(v))) return `/nfl/player/${m[1]}`;
    if ((m = /^ncaaf-(team|player|game)-(\d+)$/.exec(v))) return `/ncaaf/${m[1]}/${m[2]}`;
    if ((m = /^mlb-live-(\d+)$/.exec(v))) return `/mlb/game/${m[1]}`;
    if ((m = /^(mlb|wnba|nba)-player-(\d+)$/.exec(v))) return `/${m[1]}/player/${m[2]}`;
    if ((m = /^nba-team-([A-Z]{2,4})$/i.exec(v))) return `/nba/team/${m[1].toLowerCase()}`;
    if ((m = /^(nba|ncaab|wnba)-game-(\d+)$/.exec(v))) return `/${m[1]}/game/${m[2]}`;
    if (/^nfl-leaders[-~]/.test(v)) return '/nfl/leaders';
    return null;
}

let _canonBootView = null;

function _updatePageMeta(view) {
    const m = _PAGE_META[view] || _PAGE_META['home'];
    document.title = m.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', m.desc);
    document.getElementById('ogTitle')?.setAttribute('content', m.title);
    document.getElementById('ogDescription')?.setAttribute('content', m.desc);
    const _canonHost = (typeof SITE_DOMAIN !== 'undefined') ? SITE_DOMAIN : location.host;
    if (_canonBootView === null) _canonBootView = view;
    // A path page's first view keeps the server canonical (it carries the slug).
    const _path = (view === _canonBootView && location.pathname !== '/') ? null : _viewPath(view);
    const _canonUrl = _path ? `https://${_canonHost}${_path}` : _canonicalUrl(_SERVER_CANON, _canonHost, location.pathname);
    document.getElementById('ogUrl')?.setAttribute('content', _canonUrl);
    document.getElementById('canonicalLink')?.setAttribute('href', _canonUrl);
}

function debounce(func, timeout = 300) {
    let timer;
    return function (...args) {
        clearTimeout(timer);
        timer = setTimeout(() => func.apply(this, args), timeout);
    };
}

if (typeof window !== 'undefined') {
    window.setupNavigation   = setupNavigation;
    window.navigateTo        = navigateTo;
    window.setBreadcrumb     = setBreadcrumb;
    window._mainTakeover     = _mainTakeover;
    window.renderCurrentView = renderCurrentView;
    window.switchSport       = switchSport;
    window.debounce          = debounce;
    window.initMenu          = initMenu;
    window._renderFavRail    = _renderFavRail;
}
