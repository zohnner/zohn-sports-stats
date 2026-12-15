// ============================================================
// SportStrata — Global Search (UX-007) + Recently Viewed (UX-006)
//
// Cmd/Ctrl+K opens overlay. Searches MLB/NFL/NCAAF players + teams across
// already-loaded (or lazily-warmed) AppState data. NBA has no live search
// surface (D-161 follow-up, 2026-09-14 — removed the old BDL-era blocks
// rather than port them; no bulk player pool exists and there's no
// team-detail route to click into, matching NCAAB/WNBA precedent) but
// Recently Viewed still supports NBA players via _recentAction.
// Recently viewed persisted to localStorage (last 10).
// ============================================================

// ── Recently Viewed ───────────────────────────────────────────

const _RECENTS_KEY = 'zs_recents';
const _RECENTS_MAX = 10;

function _loadRecents() {
    try {
        const parsed = JSON.parse(localStorage.getItem(_RECENTS_KEY) || '[]');
        if (!Array.isArray(parsed)) return [];
        // Drop malformed entries (must have at minimum id, sport, type, name)
        return parsed.filter(r => r && r.id != null && r.sport && r.type && r.name);
    } catch (_) { return []; }
}

// entry: { id, sport, type: 'player'|'team', name, sub, badge }
function addRecent(entry) {
    if (!entry || entry.id == null || !entry.sport || !entry.type || !entry.name) return;
    const list = _loadRecents().filter(r => !(r.id === entry.id && r.sport === entry.sport));
    list.unshift(entry);
    if (list.length > _RECENTS_MAX) list.length = _RECENTS_MAX;
    try { localStorage.setItem(_RECENTS_KEY, JSON.stringify(list)); } catch (_) {}
}

// ── State ─────────────────────────────────────────────────────

let _searchOpen       = false;
let _searchSelIdx     = -1;
let _searchFlatItems  = [];   // flat array of { action } for keyboard nav
let _searchReturnFocus = null; // element to return focus to on close

// ── Open / Close ──────────────────────────────────────────────

function openGlobalSearch() {
    const overlay = document.getElementById('searchOverlay');
    const input   = document.getElementById('searchModalInput');
    if (!overlay || !input) return;
    _searchReturnFocus = document.activeElement;
    overlay.hidden = false;
    _searchOpen    = true;
    _searchSelIdx  = -1;
    input.value    = '';
    input.placeholder = (typeof GameDay !== 'undefined' && GameDay.searchHint(_cmdTodayGames())) || 'Search players, teams, stats…';
    // Lazily warm the NFL player pool so NFL is searchable even before visiting an NFL view.
    if (typeof fetchNFLSleeperPool === 'function' && (typeof _nflPool === 'undefined' || !_nflPool)) {
        fetchNFLSleeperPool().then(() => {
            const box = document.getElementById('searchModalInput');
            if (_searchOpen && box && box.value.trim()) _renderResults(box.value.trim().toLowerCase());
        }).catch(() => {});
    }
    // Warm the NFL team list so teams are searchable before visiting an NFL view (N-2).
    if (typeof fetchNFLTeams === 'function' && !(AppState.nflTeams && AppState.nflTeams.length)) {
        fetchNFLTeams().then(t => {
            AppState.nflTeams = t;
            const box = document.getElementById('searchModalInput');
            if (_searchOpen && box && box.value.trim()) _renderResults(box.value.trim().toLowerCase());
        }).catch(() => {});
    }
    // Warm MLB leader splits so Ask-bar answers work before visiting Leaders (D-039).
    if (typeof _fetchMLBLeaderSplits === 'function' && !AppState.mlbLeaderSplits) {
        _fetchMLBLeaderSplits(MLB_SEASON).then(() => {
            const box = document.getElementById('searchModalInput');
            if (_searchOpen && box && box.value.trim()) _renderResults(box.value.trim().toLowerCase());
        }).catch(() => {});
    }
    // Warm NCAAF teams (from the standings tree — no flat team list exists
    // elsewhere, D-043 3c) so NCAAF teams are searchable before visiting an
    // NCAAF view. No player warm here — NCAAF has no player search surface
    // (D-042's data-sparsity deferral); adding one would misrepresent coverage.
    if (typeof fetchNCAAFStandings === 'function' && !(AppState.ncaafTeams && AppState.ncaafTeams.length)) {
        const season = (typeof _ncaaf !== 'undefined' && _ncaaf.season) || (typeof NCAAF_LAST_SEASON !== 'undefined' ? NCAAF_LAST_SEASON : undefined);
        fetchNCAAFStandings(season).then(confs => {
            AppState.ncaafTeams = (confs || []).flatMap(c => c.teams || []).filter(t => t.id);
            const box = document.getElementById('searchModalInput');
            if (_searchOpen && box && box.value.trim()) _renderResults(box.value.trim().toLowerCase());
        }).catch(() => {});
    }
    // NBA teams (one cached standings read) and the story indexes: both
    // warmed only when the palette opens, never on page load.
    const rerender = () => {
        const box = document.getElementById('searchModalInput');
        if (_searchOpen && box && box.value.trim()) _renderResults(box.value.trim().toLowerCase());
    };
    if (typeof fetchNBAStandings === 'function' && !AppState._cmdNBATeams && typeof _nba !== 'undefined' && _nba.season) {
        fetchNBAStandings(_nba.season).then(confs => {
            AppState._cmdNBATeams = (confs || []).flatMap(c => c.teams || []).filter(t => t.abbr);
            rerender();
        }).catch(() => {});
    }
    if (typeof fetchAllStories === 'function' && !AppState._cmdStories) {
        fetchAllStories().then(list => { AppState._cmdStories = list || []; rerender(); }).catch(() => {});
    }
    _renderResults('');
    // Delay so backdrop paint doesn't steal the focus event
    requestAnimationFrame(() => input.focus());
}

function closeGlobalSearch() {
    const overlay = document.getElementById('searchOverlay');
    if (overlay) overlay.hidden = true;
    _searchOpen = false;
    _searchReturnFocus?.focus();
    _searchReturnFocus = null;
}

function _searchFocusable() {
    return [
        document.getElementById('searchModalInput'),
        document.getElementById('searchModalClose'),
        ...document.querySelectorAll('#searchModalResults .search-result-item'),
    ].filter(Boolean);
}

// ── Recent action builder ─────────────────────────────────────

function _recentAction(r) {
    // D-161 follow-up (2026-09-14): these two used to call showPlayerDetail()/
    // showTeamDetail() (js/playerDetail.js, js/teams.js) — the pre-registry
    // BDL-shaped functions. js/nba.js's displayNBAPlayerDetail already calls
    // addRecent() with real ESPN athlete ids, so a genuinely-new NBA recent
    // entry hitting the old function with an ESPN id (not a BDL id) would
    // have been broken on click. NBA has no team-detail route (matches
    // NCAAB/WNBA), so a team recent falls back to the Teams list.
    if (r.type === 'player' && r.sport === 'nba') {
        return () => { closeGlobalSearch(); if (AppState.currentSport !== 'nba') switchSport('nba'); if (typeof showNBAPlayer === 'function') showNBAPlayer(r.id); };
    }
    if (r.type === 'player' && r.sport === 'mlb') {
        return () => { closeGlobalSearch(); showMLBPlayerDetail(r.id); };
    }
    if (r.type === 'team' && r.sport === 'nba') {
        return () => { closeGlobalSearch(); if (AppState.currentSport !== 'nba') switchSport('nba'); navigateTo('nba-teams'); };
    }
    if (r.type === 'team' && r.sport === 'mlb') {
        return () => { closeGlobalSearch(); if (AppState.currentSport !== 'mlb') switchSport('mlb'); showMLBTeamDetail(r.id); };
    }
    if (r.type === 'player' && r.sport === 'nfl') {
        return () => { closeGlobalSearch(); _nflSearchGo(r.id); };
    }
    return () => closeGlobalSearch();
}

// Switch into NFL context (header/nav) then open a player detail.
function _nflSearchGo(id) {
    if (AppState.currentSport !== 'nfl') {
        AppState.currentSport = 'nfl';
        if (typeof _applySportUI === 'function') _applySportUI('nfl');
    }
    navigateTo('nfl-player-' + id);
}

// ── Search ────────────────────────────────────────────────────

function _doSearch(q) {
    q = q.trim().toLowerCase();
    _renderResults(q);
}

// ── Ranking (command palette, D-216) ───────────────────────────
// One score for every kind of result so teams, players, games and pages
// rank against each other on the same scale. Exact > prefix > the initials
// of a multi-word name ("lac" → Los Angeles Clippers) > a word prefix >
// a substring > the query's letters in order. 0 means no match.
const CmdRank = {
    score(q, text) {
        q = String(q || '').trim().toLowerCase();
        const t = String(text || '').toLowerCase();
        if (!q || !t) return 0;
        if (t === q) return 100;
        // Several words: each must match on its own (no scattered letters),
        // so "nba st" finds NBA Standings, not any long name with n, b, a, s, t.
        const parts = q.split(/\s+/).filter(Boolean);
        if (parts.length > 1) {
            if (t.startsWith(q)) return 90;
            const each = parts.map(p => { const sc = CmdRank.score(p, t); return sc >= 45 ? sc : 0; });
            return each.every(Boolean) ? Math.round(each.reduce((a, b) => a + b, 0) / each.length) - 5 : 0;
        }
        if (t.startsWith(q)) return 85;
        const words = t.split(/[\s\-·.,'/()]+/).filter(Boolean);
        if (words.length > 1 && q.length > 1 && words.map(w => w[0]).join('').startsWith(q)) return 72;
        if (words.some(w => w.startsWith(q))) return 64;
        if (t.includes(q)) return 45;
        if (q.length < 3) return 0;
        let i = 0;
        for (const ch of t) if (ch === q[i]) i++;
        return i === q.length ? 12 + Math.round(20 * q.length / t.length) : 0;
    },
    best(q, fields) { return Math.max(0, ...fields.map(f => CmdRank.score(q, f))); },
    top(q, items, fieldsOf, n) {
        return items.map(x => ({ x, sc: CmdRank.best(q, fieldsOf(x)) }))
            .filter(r => r.sc > 0)
            .sort((a, b) => b.sc - a.sc)
            .slice(0, n);
    },
};

// Leave the palette for a view, switching the sport's header and nav first.
function _cmdGo(sport, view) {
    closeGlobalSearch();
    if (sport && sport !== AppState.currentSport && typeof switchSport === 'function') switchSport(sport, view);
    else navigateTo(view);
}

const _CMD_SPORT_LABEL = { mlb: 'MLB', nfl: 'NFL', ncaaf: 'NCAAF', ncaab: 'NCAAB', wnba: 'WNBA', nba: 'NBA' };
const _CMD_GAME_VIEW = { nfl: 'nfl-game-', ncaaf: 'ncaaf-game-', nba: 'nba-game-', ncaab: 'ncaab-game-', wnba: 'wnba-game-' };
const _CMD_NORMALIZE = {
    mlb: 'normalizeMLBGame', nfl: 'normalizeNFLGame', ncaaf: 'normalizeNCAAFGame',
    nba: 'normalizeNBAGame', ncaab: 'normalizeNCAABGame', wnba: 'normalizeWNBAGame',
};

// Today's games across every sport, from what the page already fetched
// (home, ticker, a scores page). The palette never fetches a scoreboard.
function _cmdTodayGames() {
    if (typeof Scorebug === 'undefined' || typeof _homeLoadedGames !== 'function') return [];
    const out = [];
    for (const sport of Object.keys(_CMD_NORMALIZE)) {
        let games = [];
        try { games = _homeLoadedGames(sport) || []; } catch (_) {}
        for (const g of games) {
            try { out.push({ sport, raw: g, m: Scorebug[_CMD_NORMALIZE[sport]](g) }); } catch (_) {}
        }
    }
    return out;
}

// The one-line score a result carries, in the mono numeric voice.
function _cmdScoreLine(m) {
    if (!m) return '';
    return m.hasScore
        ? `${m.away.abbr} ${m.away.score ?? 0}–${m.home.score ?? 0} ${m.home.abbr} · ${m.pillLabel}`
        : `${m.away.abbr} @ ${m.home.abbr} · ${m.pillLabel}`;
}

function _cmdGameAction(sport, g, m) {
    return () => {
        if (sport === 'mlb') {
            closeGlobalSearch();
            if (AppState.currentSport !== 'mlb' && typeof switchSport === 'function') switchSport('mlb', 'mlb-games');
            if (typeof openMLBGame === 'function') openMLBGame(g.gamePk, m.status === 'live');
            return;
        }
        _cmdGo(sport, _CMD_GAME_VIEW[sport] + m.id);
    };
}

// Every destination in the per-sport nav tables, plus the shared pages.
function _cmdPages() {
    const out = [
        { name: 'Today', sub: 'Live scores across every sport', run: () => _cmdGo(null, 'home') },
        { name: 'Stories', sub: 'SportStrata Stories', run: () => { closeGlobalSearch(); location.assign('/stories'); } },
        { name: 'About & methodology', sub: 'Sources and how every model works', run: () => { closeGlobalSearch(); location.assign('/about'); } },
        { name: 'Scoreboard mode', sub: 'Full-screen scores for a TV', run: () => { closeGlobalSearch(); GameDay.scoreboard(); } },
        { name: 'Toggle light / dark theme', sub: 'Command', run: () => { closeGlobalSearch(); if (typeof _applyTheme === 'function') _applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light'); } },
    ];
    if (typeof SUB_NAV_TABS === 'undefined' || typeof SPORTS === 'undefined') return out;
    const walk = (sport, items) => (items || []).forEach(t => {
        if (t.v && !t.v.startsWith(sport + '-')) return;
        if (t.v) out.push({ name: `${_CMD_SPORT_LABEL[sport]} ${t.l}`, sub: 'Page', sport, run: () => _cmdGo(sport, t.v) });
        else if (t.href) out.push({ name: `${_CMD_SPORT_LABEL[sport]} ${t.l}`, sub: 'Page', sport, run: () => { closeGlobalSearch(); location.assign(t.href); } });
        if (t.children) walk(sport, t.children);
        if (t.cols) t.cols.forEach(c => walk(sport, c.items));
        if (t.items) walk(sport, t.items);
    });
    // SPORTS holds the SPORTS_META entries themselves, in switcher order.
    for (const entry of SPORTS) {
        const sport = typeof entry === 'string' ? entry : entry && entry.id;
        if (!sport || !SUB_NAV_TABS[sport]) continue;
        const meta = (typeof SPORTS_META !== 'undefined' && SPORTS_META[sport]) || null;
        if (meta && meta.defaultView) out.push({ name: `${_CMD_SPORT_LABEL[sport]}`, sub: 'Sport home', sport, run: () => _cmdGo(sport, meta.defaultView) });
        walk(sport, SUB_NAV_TABS[sport]);
    }
    return out;
}

// Today's game for a team, if one is loaded, as a mono score line.
function _cmdTeamToday(games, sport, abbr) {
    if (!abbr) return '';
    const hit = games.find(x => x.sport === sport && (x.m.away.abbr === abbr || x.m.home.abbr === abbr));
    return hit ? _cmdScoreLine(hit.m) : '';
}

function _buildGroups(q) {
    const groups = [];
    const games = _cmdTodayGames();

    // ── Today's games (live first, then by match) ──
    const gameHits = CmdRank.top(q, games, x => [
        x.m.away.abbr, x.m.home.abbr, x.m.away.name, x.m.home.name,
        `${x.m.away.abbr} ${x.m.home.abbr}`, `${x.m.away.name} at ${x.m.home.name}`,
    ], 12).sort((a, b) => (b.sc >= 45) - (a.sc >= 45) || (b.x.m.status === 'live') - (a.x.m.status === 'live') || b.sc - a.sc).slice(0, 5)
        .map(({ x, sc }) => ({
            id: x.m.key, sc, sport: x.sport, type: 'game',
            name: `${x.m.away.name} at ${x.m.home.name}`,
            mono: _cmdScoreLine(x.m), live: x.m.status === 'live',
            badge: _CMD_SPORT_LABEL[x.sport],
            action: _cmdGameAction(x.sport, x.raw, x.m),
        }));
    if (gameHits.length) groups.push({ label: 'Games today', items: gameHits });

    // ── Teams, every sport with a team page ──
    const teamPool = [
        ...(AppState.mlbTeams || []).map(t => {
            const abbr = t.abbrev || t.abbreviation || '';
            return { sport: 'mlb', id: t.id, name: t.name, abbr,
                avatarUrl: typeof getMLBTeamLogoByAbbr === 'function' ? getMLBTeamLogoByAbbr(abbr) : '',
                teamColor: typeof getMLBTeamColors === 'function' ? getMLBTeamColors(abbr)?.primary : '',
                run: () => { closeGlobalSearch(); if (AppState.currentSport !== 'mlb') switchSport('mlb'); showMLBTeamDetail(t.id); } };
        }),
        ...(AppState.nflTeams || []).map(t => ({ sport: 'nfl', id: t.abbr, name: t.name, abbr: t.abbr,
            avatarUrl: t.logo || (typeof getNFLTeamLogoUrl === 'function' ? getNFLTeamLogoUrl(t.abbr) : ''), teamColor: t.color,
            run: () => _cmdGo('nfl', 'nfl-team-' + t.abbr) })),
        ...(AppState.ncaafTeams || []).map(t => ({ sport: 'ncaaf', id: t.id, name: t.name, abbr: t.abbr, avatarUrl: t.logo || '',
            run: () => _cmdGo('ncaaf', 'ncaaf-team-' + t.id) })),
        ...(AppState._cmdNBATeams || []).map(t => ({ sport: 'nba', id: t.abbr, name: t.name, abbr: t.abbr, avatarUrl: t.logo || '',
            run: () => _cmdGo('nba', 'nba-team-' + t.abbr) })),
    ];
    const teamHits = CmdRank.top(q, teamPool, t => [t.name, t.abbr], 6).map(({ x: t, sc }) => ({
        id: t.id, sc, sport: t.sport, type: 'team', name: t.name,
        sub: `${_CMD_SPORT_LABEL[t.sport]} · ${t.abbr || ''}`,
        mono: _cmdTeamToday(games, t.sport, t.abbr),
        badge: _CMD_SPORT_LABEL[t.sport], avatarUrl: t.avatarUrl, teamColor: t.teamColor,
        action: t.run,
    }));
    if (teamHits.length) groups.push({ label: 'Teams', items: teamHits });

    // ── MLB players (deduplicated across hitting and pitching) ──
    let mlbPool = [...(AppState.mlbPlayers?.hitting || []), ...(AppState.mlbPlayers?.pitching || [])];
    // Cold sessions: the leader splits are warmed on open (D-039), so name
    // search reads them when the Players view hasn't filled the pools.
    if (!mlbPool.length && AppState.mlbLeaderSplits) {
        mlbPool = ['hitting', 'pitching'].flatMap(g => (AppState.mlbLeaderSplits[g] || []).map(s => ({
            id: s.player?.id, fullName: s.player?.fullName || '',
            teamName: s.team?.name || '', teamAbbr: s.team?.abbreviation || '',
            position: s.position?.abbreviation || '', _qGroup: g,
        })));
    }
    const mlbSeen = new Set();
    mlbPool = mlbPool.filter(p => p && p.id != null && !mlbSeen.has(p.id) && mlbSeen.add(p.id));
    const mlbHits = CmdRank.top(q, mlbPool, p => [p.fullName, p.teamAbbr], 6).map(({ x: p, sc }) => {
        const hitStats = AppState.mlbPlayerStats?.hitting?.[p.id];
        const pitStats = AppState.mlbPlayerStats?.pitching?.[p.id];
        const rate = v => String(v).replace(/^0\./, '.');
        const stat = hitStats?.avg ? `AVG ${rate(hitStats.avg)}` : pitStats?.era ? `ERA ${parseFloat(pitStats.era).toFixed(2)}` : '';
        return {
            id: p.id, sc, sport: 'mlb', type: 'player', name: p.fullName || `Player ${p.id}`,
            sub: `${p.teamAbbr || '—'} · ${p.position || '—'}`, mono: stat, badge: 'MLB',
            avatarUrl: typeof getMLBPlayerHeadshotUrl === 'function' ? getMLBPlayerHeadshotUrl(p.id) : '',
            teamColor: typeof getMLBTeamColors === 'function' ? getMLBTeamColors(p.teamAbbr)?.primary : '',
            action: () => { closeGlobalSearch(); showMLBPlayerDetail(p.id, p._qGroup); },
        };
    });
    if (mlbHits.length) groups.push({ label: 'MLB Players', items: mlbHits });

    // ── NFL players (Sleeper pool, warmed on open) ──
    const nflPool = (typeof _nflPool !== 'undefined' && _nflPool) ? _nflPool : [];
    const nflHits = CmdRank.top(q, nflPool, p => [p.full_name], 6).map(({ x: p, sc }) => ({
        id: p.player_id, sc, sport: 'nfl', type: 'player', name: p.full_name,
        sub: `${p.team || 'FA'} · ${p.position || '—'}${p.number != null && p.number !== '' ? ` · #${p.number}` : ''}`,
        mono: p._adp ? `ADP ${p._adp}` : '', badge: 'NFL',
        avatarUrl: typeof getNFLSleeperHeadshot === 'function' ? getNFLSleeperHeadshot(p.player_id) : '',
        action: () => {
            closeGlobalSearch();
            _nflSearchGo(p.player_id);
            addRecent({ id: p.player_id, sport: 'nfl', type: 'player', name: p.full_name, sub: `${p.team || 'FA'} · ${p.position || ''}`, badge: 'NFL' });
        },
    }));
    if (nflHits.length) groups.push({ label: 'NFL Players', items: nflHits });

    // ── Stories (index files, fetched once per session on open) ──
    const storyHits = CmdRank.top(q, AppState._cmdStories || [], st => [st.title, ...(st.teams || [])], 4).map(({ x: st, sc }) => ({
        id: st.url, sc, sport: st.sport, type: 'story', name: st.title,
        sub: `${_CMD_SPORT_LABEL[st.sport] || ''} story · ${st.date || ''}`, badge: _CMD_SPORT_LABEL[st.sport] || 'Story',
        action: () => { closeGlobalSearch(); location.assign(st.url); },
    }));
    if (storyHits.length) groups.push({ label: 'Stories', items: storyHits });

    // ── Pages and commands ──
    const pageHits = CmdRank.top(q, _cmdPages(), pg => [pg.name], 5).map(({ x: pg, sc }) => ({
        id: pg.name, sc, sport: pg.sport || '', type: 'page', name: pg.name, sub: pg.sub,
        badge: pg.sport ? _CMD_SPORT_LABEL[pg.sport] : 'Go', action: pg.run,
    }));
    if (pageHits.length) groups.push({ label: 'Go to', items: pageHits });

    // The group holding the strongest hit leads; ties keep the order above.
    const best = g => Math.max(...g.items.map(i => i.sc || 0));
    return groups.map((g, i) => ({ g, i })).sort((a, b) => best(b.g) - best(a.g) || a.i - b.i).map(x => x.g);
}

// ── Render ────────────────────────────────────────────────────

function _renderResults(q) {
    const container = document.getElementById('searchModalResults');
    if (!container) return;
    _searchSelIdx = -1;
    _searchFlatItems = [];

    if (!q) {
        const recents = _loadRecents();
        const teach = (typeof qaTeachHtml === 'function') ? qaTeachHtml() : '';
        if (!recents.length) {
            container.innerHTML = teach + `<div class="search-empty">Type a team, player, game or page. Today's live scores show inline.</div>`;
            return;
        }
        // Rebuild action closures (they're stripped on JSON serialisation)
        _searchFlatItems = recents.map(r => ({ ...r, action: _recentAction(r) }));
        container.innerHTML = teach + _groupHtml('Recently Viewed', recents.map((r, i) => _itemHtml(r, i)));
        _attachHandlers();
        return;
    }

    // Ask-bar answer panel (D-039) — additive; qa items are pushed FIRST so
    // the data-idx values qaBuild writes align with _searchFlatItems order.
    // When a parse leaves leftover tokens ("judge hr"), the name search runs
    // on the leftovers so both the answer AND the player surface.
    const qa = (typeof qaBuild === 'function') ? qaBuild(q) : null;
    const groups = _buildGroups(qa && qa.leftover ? qa.leftover : q);
    if (!groups.length && !qa) {
        container.innerHTML = `<div class="search-empty">No results for <strong>${_esc(q)}</strong></div>`;
        _appendNflAllTime(q);
        return;
    }

    let html = '';
    if (qa) { _searchFlatItems.push(...qa.items); html += qa.html; }
    groups.forEach(g => {
        const base = _searchFlatItems.length;
        _searchFlatItems.push(...g.items);
        html += _groupHtml(g.label, g.items.map((item, i) => _itemHtml(item, base + i)));
    });
    container.innerHTML = html;
    _attachHandlers();
    _appendNflAllTime(q);
}

// Async "All-Time Players" section (current + retired) via ESPN search. Appends
// below the local results so retired players are reachable from ⌘K. Debounced + cached.
let _nflSearchTimer = null;
function _appendNflAllTime(q) {
    clearTimeout(_nflSearchTimer);
    if (!q || q.length < 2) return;
    _nflSearchTimer = setTimeout(async () => {
        const box = document.getElementById('searchModalInput');
        if (!box || box.value.trim().toLowerCase() !== q) return;          // stale query
        let results = [];
        try { const r = await _espnFetch(`/api/nflsearch?q=${encodeURIComponent(q)}`); if (r.ok) results = (await r.json()).results || []; } catch (err) { Logger.warn('NFL all-time search fetch failed', err, 'SEARCH'); }
        const box2 = document.getElementById('searchModalInput');
        const container = document.getElementById('searchModalResults');
        if (!container || !box2 || box2.value.trim().toLowerCase() !== q) return;
        if (!results.length) return;
        const shown = new Set([...container.querySelectorAll('.search-result-name')].map(e => e.textContent.trim().toLowerCase()));
        const items = results.filter(pl => !shown.has((pl.name || '').toLowerCase())).slice(0, 6);
        if (!items.length) return;
        const emptyEl = container.querySelector('.search-empty'); if (emptyEl) emptyEl.remove();
        const rows = items.map(pl => {
            const initials = (pl.name || '').split(' ').map(w => w[0] || '').slice(0, 2).join('').toUpperCase();
            return `<button class="search-result-item" onclick="closeGlobalSearch();if(AppState.currentSport!=='nfl'){AppState.currentSport='nfl';if(typeof _applySportUI==='function')_applySportUI('nfl');}navigateTo('nfl-player-espn-${pl.id}')">
                <span class="search-result-avatar search-result-avatar--img"><img src="${_esc(pl.headshot)}" alt="" loading="lazy" data-hide-on-error style="width:100%;height:100%;border-radius:50%;object-fit:cover"><span class="search-avatar-fallback">${_esc(initials)}</span></span>
                <span class="search-result-name">${_esc(pl.name)}</span>
                <span class="search-result-sub">${_esc(pl.team || 'NFL')}</span>
                <span class="search-badge search-badge--nfl">NFL</span>
            </button>`;
        }).join('');
        container.insertAdjacentHTML('beforeend', `<div class="search-group"><div class="search-group-label">All-Time Players</div>${rows}</div>`);
    }, 320);
}

function _groupHtml(label, rows) {
    return `<div class="search-group"><div class="search-group-label">${_esc(label)}</div>${rows.join('')}</div>`;
}

function _itemHtml(item, idx) {
    const initials  = (item.name || '').split(' ').map(w => w[0] || '').slice(0, 2).join('').toUpperCase();
    const isTeam    = item.type === 'team';
    const bgStyle   = item.teamColor ? `background:linear-gradient(135deg,${item.teamColor}cc,${item.teamColor}44)` : '';
    const imgStyle  = isTeam ? 'object-fit:contain;padding:3px' : 'object-fit:cover';
    let avatar;
    if (item.avatarUrl) {
        avatar = `<span class="search-result-avatar search-result-avatar--img" style="${bgStyle}">
            <img src="${_esc(item.avatarUrl)}" alt="" loading="lazy" data-hide-on-error
                 style="width:100%;height:100%;border-radius:50%;${imgStyle}">
            <span class="search-avatar-fallback">${_esc(initials)}</span>
        </span>`;
    } else if (item.type === 'game' || item.type === 'page' || item.type === 'story') {
        const key = item.type === 'story' ? 'film' : item.type === 'page' ? 'arrowRight' : ({ mlb: 'baseball', nfl: 'football', ncaaf: 'football' }[item.sport] || 'basketball');
        avatar = `<span class="search-result-avatar search-result-avatar--team">${typeof _iconSvg === 'function' ? _iconSvg(key, 16) : ''}</span>`;
    } else if (isTeam) {
        const iconKey = item.sport === 'nba' ? 'basketball' : (item.sport === 'nfl' || item.sport === 'ncaaf') ? 'football' : 'baseball';
        avatar = `<span class="search-result-avatar search-result-avatar--team">${_iconSvg(iconKey, 18)}</span>`;
    } else {
        avatar = `<span class="search-result-avatar" style="${bgStyle}">${_esc(initials)}</span>`;
    }
    const bc = 'search-badge--' + (['mlb', 'nfl', 'ncaaf', 'ncaab', 'wnba', 'nba'].includes(item.sport) ? item.sport : 'go');
    return `<button class="search-result-item" data-idx="${idx}">
        ${avatar}
        <span class="search-result-name">${_esc(item.name)}</span>
        <span class="search-result-sub">${_esc(item.sub || '')}${item.mono ? `<span class="search-result-mono${item.live ? ' search-result-mono--live' : ''}">${_esc(item.mono)}</span>` : ''}</span>
        <span class="search-badge ${bc}">${_esc(item.badge)}</span>
    </button>`;
}

function _attachHandlers() {
    document.querySelectorAll('#searchModalResults .search-result-item').forEach(btn => {
        const idx = parseInt(btn.dataset.idx, 10);
        btn.addEventListener('click', () => _searchFlatItems[idx]?.action?.());
        btn.addEventListener('mouseenter', () => _highlight(idx));
    });
}

function _highlight(idx) {
    document.querySelectorAll('#searchModalResults .search-result-item').forEach((el, i) => {
        el.classList.toggle('search-result-item--active', i === idx);
    });
    _searchSelIdx = idx;
}

function _esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Init ──────────────────────────────────────────────────────

function initGlobalSearch() {
    const overlay  = document.getElementById('searchOverlay');
    const input    = document.getElementById('searchModalInput');
    const openBtn  = document.getElementById('globalSearchBtn');
    const closeBtn = document.getElementById('searchModalClose');
    if (!overlay || !input) return;

    openBtn?.addEventListener('click', openGlobalSearch);
    closeBtn?.addEventListener('click', closeGlobalSearch);

    // Backdrop click closes
    overlay.addEventListener('click', e => { if (e.target === overlay) closeGlobalSearch(); });

    // Live search on input
    input.addEventListener('input', () => _doSearch(input.value));

    // Keyboard nav within input
    input.addEventListener('keydown', e => {
        const items = document.querySelectorAll('#searchModalResults .search-result-item');
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            const next = Math.min(_searchSelIdx + 1, items.length - 1);
            _highlight(next);
            items[next]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const prev = Math.max(_searchSelIdx - 1, 0);
            _highlight(prev);
            items[prev]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && _searchSelIdx >= 0) {
            items[_searchSelIdx]?.click();
        } else if (e.key === 'Escape') {
            closeGlobalSearch();
        }
    });

    // Focus trap: Tab/Shift+Tab cycles within the overlay while open
    overlay.addEventListener('keydown', e => {
        if (!_searchOpen || e.key !== 'Tab') return;
        const focusable = _searchFocusable();
        if (!focusable.length) return;
        const first = focusable[0];
        const last  = focusable[focusable.length - 1];
        if (e.shiftKey) {
            if (document.activeElement === first) { e.preventDefault(); last.focus(); }
        } else {
            if (document.activeElement === last)  { e.preventDefault(); first.focus(); }
        }
    });

    // Global shortcut Cmd/Ctrl+K
    document.addEventListener('keydown', e => {
        const typing = e.target && (e.target.isContentEditable || /^(input|textarea|select)$/i.test(e.target.tagName));
        if (e.key === '/' && !typing && !_searchOpen && !e.metaKey && !e.ctrlKey && !e.altKey) {
            e.preventDefault();
            openGlobalSearch();
            return;
        }
        if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
            e.preventDefault();
            _searchOpen ? closeGlobalSearch() : openGlobalSearch();
        }
        // Escape anywhere while open
        if (e.key === 'Escape' && _searchOpen) closeGlobalSearch();
    });
}

if (typeof window !== 'undefined') {
    window.openGlobalSearch  = openGlobalSearch;
    window.closeGlobalSearch = closeGlobalSearch;
    window.addRecent         = addRecent;
    window.initGlobalSearch  = initGlobalSearch;
    window.CmdRank           = CmdRank;
}
