// ============================================================
// NCAA Men's Basketball (college-basketball) — 4th sport (D-052)
// ESPN public API via same-origin /api/ncaab Pages Function.
// Bounded P2/P3 scope, mirroring NCAAF's original D-042 phase-1:
// Scores, Standings (conference-grouped), Teams, Rankings, Leaders (#191, D-210).
// Team pages (#116): ncaab-team-{id}. No player detail page yet (#117).
// Season model mirrors nfl.js/ncaaf.js. No keys, no D1.
// ============================================================

const _ncaabNow = new Date();
// NCAAB is labeled by its END year — confirmed live 2026-08-10 against the
// real ESPN scoreboard payload: the 2026-27 season reports season.year=2027.
// Bug caught live-verifying this same day: an earlier version flipped the
// label only at November, so August (offseason, anticipating the season that
// tips off in November) showed the WRONG season — "the 2026 season tips off
// in November" when ESPN itself calls that season 2027. The label must flip
// right after the previous season ends (April), not at November — May-Dec
// are all "anticipating/hosting next season," not just Nov/Dec.
const NCAAB_SEASON = (_ncaabNow.getMonth() + 1 <= 4) ? _ncaabNow.getFullYear() : _ncaabNow.getFullYear() + 1;

// In-season: Nov-Apr (regular season through the tournament/championship).
// May-Oct = offseason.
function _ncaabIsOffseason() {
    const m = new Date().getMonth() + 1; // 1=Jan
    return m >= 5 && m <= 10;
}

// `fresh` skips the cache READ but still writes the result back (D-170):
// a live poll gets current data and every other caller benefits from it.
// persist:false skips the localStorage write for the season day-loop (see
// espnNCAAFFetch).
async function espnNCAABFetch(path, params = {}, ttl = ApiCache.TTL.SHORT, { fresh = false, persist = true } = {}) {
    const url = new URL('/api/ncaab', location.origin);
    url.searchParams.set('path', path);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const cacheKey = `ncaab:${path}:${url.searchParams.toString()}`;

    const hit = fresh ? null : ApiCache.get(cacheKey);
    if (hit) { noteFetched(`ncaab${path}`, ApiCache.getTimestamp(cacheKey)); return hit; }

    Logger.debug(`NCAAB → ${url.pathname}`, undefined, 'NCAAB');
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 10_000);
    let res;
    try {
        res = await _espnFetch(url.toString(), { signal: controller.signal });
    } finally {
        clearTimeout(tid);
    }
    if (!res.ok) throw new Error(`NCAAB API ${res.status}: ${res.statusText}`);
    let json;
    try { json = await res.json(); } catch { throw new Error(`NCAAB API returned non-JSON (${path})`); }
    if (persist) ApiCache.set(cacheKey, json, ttl);
    noteFetched(`ncaab${path}`, Date.now());
    return json;
}

// D-135-class bug, found live 2026-09-15 while building the Power Rankings
// season-games adapter (same fix NCAAF needed, DECISIONS.md D-135): without
// groups=50 (ESPN's Division I classification group id), this scoreboard
// silently under-reports -- a real Saturday (2026-02-14) returned 17 events
// without it, 132 with it. Now sends groups:50 unconditionally, on every
// call, not just the season-games adapter's -- this was the live "today's
// scores" default too, so every NCAAB visitor has been seeing a badly
// incomplete slate. opts.dates lets fetchNCAABSeasonGames loop single days
// (a date RANGE 400s -- live-verified, ESPN's own "Failed to get events
// endpoint" -- so this can only ever be called with one date at a time).
async function fetchNCAABScoreboard(opts = {}) {
    const params = { groups: 50 };
    if (opts.dates) params.dates = opts.dates;
    const data = await espnNCAABFetch('/scoreboard', params, ApiCache.TTL.SHORT, { fresh: !!opts.fresh, persist: opts.persist !== false });
    if (!opts.dates && typeof _espnBoardIsStale === 'function' && _espnBoardIsStale(data)) return [];
    return (data.events || []).map(ev => {
        const comp = ev.competitions?.[0];
        if (!comp) return null;
        const home = comp.competitors?.find(c => c.homeAway === 'home');
        const away = comp.competitors?.find(c => c.homeAway === 'away');
        const status = comp.status;
        const stName = status?.type?.name || 'STATUS_SCHEDULED';
        const isFinal = stName.startsWith('STATUS_FINAL');
        const isLive  = status?.type?.state === 'in';
        const mk = (t) => ({
            abbr:   t?.team?.abbreviation || '?',
            name:   t?.team?.displayName  || '',
            logo:   t?.team?.logo || '',
            score:  parseInt(t?.score || '0', 10),
            rank:   t?.curatedRank?.current && t.curatedRank.current <= 25 ? t.curatedRank.current : null,
            winner: t?.winner === true,
            record: typeof _espnRecordSummary === 'function' ? _espnRecordSummary(t) : '',
        });
        return {
            id: ev.id, name: ev.name, date: ev.date,
            homeTeam: mk(home), awayTeam: mk(away),
            isFinal, isLive,
            statusText: status?.type?.shortDetail || status?.type?.description || '',
            winProb: isLive && typeof _espnWinProb === 'function' ? _espnWinProb(comp) : null,
            period: status?.period || 0,
        };
    }).filter(Boolean);
}

// Power Rankings adapter (js/powerRankings.js). NCAAB has no per-team-
// schedule shortcut the way WNBA's 15-team pool allowed (D-052: ~360
// Division I teams -- looping per-team would mean 360+ calls, worse than
// the day-loop this uses instead) and, live-verified 2026-09-15 the same
// way as WNBA, its /scoreboard endpoint has no date-RANGE support (400s)
// -- one dates=YYYYMMDD call per day is the only option. A real Saturday's
// single-day payload with groups=50 ran ~2.5MB uncompressed (132 games) --
// real, worth flagging for a future look once the season is actually live
// and this can be measured under real traffic, not guessed at from here.
// Batched at CONCURRENCY days at a time rather than firing the whole
// season's worth of requests at once, to stay well under
// functions/api/_middleware.js's 120 req/min/IP limit.
// UNVERIFIED until the season starts (2026-09-15): NCAAB is in the
// offseason right now (_ncaabIsOffseason), so none of this has been run
// against a single real completed game -- the date-loop mechanics and
// groups=50 fix are confirmed live against last season's real historical
// dates, but the season-boundary math and end-to-end adapter have not.
async function fetchNCAABSeasonGames() {
    // "R": rows carry ranks at kickoff (#169); see fetchNCAAFSeasonGames.
    const cacheKey = `ncaabSeasonGamesR${NCAAB_SEASON}`;
    const cached = ApiCache.get(cacheKey);
    if (cached) return cached;

    const seasonStart = new Date(Date.UTC(NCAAB_SEASON - 1, 10, 1)); // Nov 1
    const today = new Date();
    if (seasonStart > today) { ApiCache.set(cacheKey, [], ApiCache.TTL.SEASON); return []; }

    const dates = [];
    for (let d = new Date(seasonStart); d <= today; d.setUTCDate(d.getUTCDate() + 1)) {
        dates.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`);
    }

    const CONCURRENCY = 8;
    const perDay = [];
    for (let i = 0; i < dates.length; i += CONCURRENCY) {
        const batch = dates.slice(i, i + CONCURRENCY);
        const results = await Promise.all(batch.map(dt => fetchNCAABScoreboard({ dates: dt, persist: false }).catch(() => [])));
        perDay.push(...results);
    }

    const games = perDay.flat()
        .filter(g => g && g.isFinal)
        .map(g => ({
            home:      g.homeTeam.abbr,
            away:      g.awayTeam.abbr,
            homeScore: g.homeTeam.score,
            awayScore: g.awayTeam.score,
            date:      g.date,
            homeRank:  g.homeTeam.rank,
            awayRank:  g.awayTeam.rank,
        }));

    ApiCache.set(cacheKey, games, ApiCache.TTL.SEASON);
    return games;
}

async function fetchNCAABPowerTeamMeta() {
    const confs = await fetchNCAABStandings(NCAAB_LAST_SEASON);
    const meta = {};
    confs.forEach(c => c.teams.forEach(t => {
        if (!t.abbr) return;
        meta[t.abbr] = {
            name: t.name,
            logo: t.logo,
            color: null,
            record: t.overall || '',
            onClick: '',
        };
    }));
    return meta;
}

function _ncaabOffseasonState() {
    return `<div class="nfl-offseason">
        <div class="nfl-offseason-glyph" aria-hidden="true">${_iconSvg('basketball', 44)}</div>
        <h2 class="nfl-offseason-title">College basketball is in the offseason</h2>
        <p class="nfl-offseason-text">Live scores, conference standings, teams and the AP/Coaches polls populate here when the ${NCAAB_SEASON} season tips off in November.</p>
        <div class="nfl-offseason-actions">
            <button class="nfl-offseason-btn" onclick="switchSport('mlb')">MLB is live now</button>
            <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="navigateTo('home')">Back to home</button>
        </div>
    </div>`;
}

function _ncaabGameCard(g) {
    return Scorebug.renderScoreCard(Scorebug.normalizeNCAABGame(g), { go: `ncaab-game-${g.id}` });
}

// Live-game dashboard lives in js/bballLiveGame.js, shared with WNBA — see
// that file's header comment for the live-verified /summary shape both
// sports share (score/status header, leaders[], flat plays[],
// winprobability[], standings). NCAAB had no game-detail route at all
// before this — score cards above were previously not clickable.
async function fetchNCAABGameSummary(eventId) {
    const res = await _espnFetch(`/api/ncaab?path=/summary&event=${encodeURIComponent(eventId)}`);
    if (!res.ok) throw new Error('summary ' + res.status);
    return res.json();
}
async function showNCAABGame(id) { return _blgShow('ncaab', id); }
window.fetchNCAABGameSummary = fetchNCAABGameSummary;
window.showNCAABGame         = showNCAABGame;

async function displayNCAABScores(opts = {}) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'home-container';
    const dateStr = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

    if (_ncaabIsOffseason()) {
        grid.innerHTML = _ncaabOffseasonState();
        return;
    }

    grid.innerHTML = `
        <div class="home-today">
            <div class="home-section-hdr">
                <span class="home-section-title">College Basketball — Scoreboard</span>
                <span class="home-section-date">${dateStr}</span>
            </div>
            <div class="home-today-grid" id="ncaabScoresGrid">
                <div class="skeleton-line" style="height:96px;border-radius:var(--radius)"></div>
                <div class="skeleton-line" style="height:96px;border-radius:var(--radius)"></div>
                <div class="skeleton-line" style="height:96px;border-radius:var(--radius)"></div>
            </div>
        </div>`;

    try {
        const games = await fetchNCAABScoreboard({ fresh: !!opts.fresh });
        AppState.ncaabGames = games;
        const cell = document.getElementById('ncaabScoresGrid');
        if (!cell) return;
        cell.innerHTML = games.length
            ? games.map(_ncaabGameCard).join('')
            : `<div class="nfl-offseason" style="grid-column:1/-1"><p class="nfl-offseason-text">No games on the board right now — check back on game day.</p></div>`;
        if (typeof updateNCAABTicker === 'function') updateNCAABTicker(games);
    } catch (err) {
        Logger.warn('NCAAB scoreboard failed', err, 'NCAAB');
        const cell = document.getElementById('ncaabScoresGrid');
        if (cell) cell.innerHTML = `<div class="nfl-offseason" style="grid-column:1/-1"><p class="nfl-offseason-text">Couldn't load college basketball scores. <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="displayNCAABScores()">Retry</button></p></div>`;
    }
}

// Same fixed ET-offset convention as NFL/NCAAF's own *IsGameToday helpers.
function _ncaabIsGameToday(g) {
    if (!g.date) return false;
    const etKey = d => { const t = new Date(new Date(d).getTime() - 4 * 3600 * 1000); return `${t.getUTCFullYear()}-${t.getUTCMonth()}-${t.getUTCDate()}`; };
    return etKey(g.date) === etKey(new Date());
}

function updateNCAABTicker(games) {
    const ticker = document.getElementById('scoreTicker');
    if (!ticker) return;
    // Dormant today (NCAAB genuinely has no games until November, so this
    // filter's gap doesn't currently misfire), but same bug class found and
    // fixed live in NFL's and NCAAF's tickers this session: counting only
    // already-live/final/scored games means once the real season starts,
    // any day with a game still pregame would wrongly fall through to "No
    // college hoops scores — season starts in November" while a real game
    // sits hours away. Fixed the same way ahead of ever hitting it live.
    const scored = (games || []).filter(g => g.isFinal || g.isLive || g.homeTeam.score > 0 || g.awayTeam.score > 0 || _ncaabIsGameToday(g));
    if (!scored.length) {
        // Match the sibling pattern in ncaaf.js/nfl.js/mlb.js: show NCAAB's own
        // idle message. Previously this bailed silently, which left whatever
        // OTHER sport's idle placeholder text (e.g. NCAAF's football-specific
        // "season runs late Aug-Jan") sitting in the shared ticker while the
        // user was actually looking at NCAAB — wrong sport, wrong calendar.
        ticker.classList.add('ticker--idle');
        const idleMsg = (typeof _ncaabIsOffseason === 'function' && _ncaabIsOffseason())
            ? 'No college hoops scores — season starts in November'
            : 'No college hoops games today — check back soon';
        ticker.innerHTML = `<div class="ticker__item">${idleMsg}</div>`;
        return;
    }
    const items = scored
        .map(g => Scorebug.renderTickerItem ? Scorebug.renderTickerItem(Scorebug.normalizeNCAABGame(g)) : '')
        .join('');
    if (!items) return;
    Scorebug.fillTicker(ticker, items, ['ncaab']);
}

function _renderNCAABView(view) {
    if (window.StatsCharts && StatsCharts.destroyAll) StatsCharts.destroyAll();
    if (view.startsWith('ncaab-game-')) { showNCAABGame(view.slice('ncaab-game-'.length)); return; }
    if (view.startsWith('ncaab-team-')) { showNCAABTeam(view.slice('ncaab-team-'.length)); return; }
    if (window.setBreadcrumb) setBreadcrumb(view, null);
    switch (view) {
        case 'ncaab-standings':      displayNCAABStandings();          break;
        case 'ncaab-teams':          displayNCAABTeams();              break;
        case 'ncaab-rankings':       displayNCAABRankings();           break;
        case 'ncaab-leaders':        displayNCAABLeaders();            break;
        case 'ncaab-powerrankings':  if (typeof _prShow === 'function') _prShow('ncaab'); break;
        case 'ncaab-scores':
        case 'ncaab-home':
        default:                displayNCAABScores();
    }
}

// ── Season model for standings/rankings (last season with real data) ──
// Distinct from NCAAB_SEASON on purpose — same split NCAAF uses
// (NCAAF_SEASON vs NCAAF_LAST_SEASON). NCAAB_SEASON answers "what season is
// about to start" (for offseason copy); this answers "what season has real
// data to show right now" (for the Standings/Teams/Rankings default). They
// diverge for exactly the May-Oct offseason: NCAAB_SEASON says next season
// (2027) is coming; NCAAB_LAST_SEASON correctly keeps showing the just-
// finished 2026 season's real final standings instead of an empty upcoming
// one. Nov-Dec: both agree (the new season has live real data). Jan-Apr:
// both agree (the current season is real and in progress).
const NCAAB_LAST_SEASON = (_ncaabNow.getMonth() + 1 <= 10) ? _ncaabNow.getFullYear() : _ncaabNow.getFullYear() + 1;
const _ncaab = { season: NCAAB_LAST_SEASON, poll: 0 };

function _ncaabErr(msg, retryFn) {
    return `<div class="nfl-offseason" style="grid-column:1/-1"><p class="nfl-offseason-text">${_escHtml(msg)}</p><div class="nfl-offseason-actions"><button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="${retryFn}()">Retry</button></div></div>`;
}

// ── Leaders (#191, via /api/ncaabstats or its browser fallback) ──
// Names are plain text: NCAAB has no player page yet (#117).
const _NCAAB_LCOLORS = ['#4cc9f0', '#3b7dd8', '#2e9e6b', '#8b5cf6', '#d6455f', '#0d9488'];

async function displayNCAABLeaders() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'players-grid';
    grid.innerHTML = Array.from({ length: 6 }, () => `<div class="skeleton-card" style="min-height:240px"></div>`).join('');
    const cacheKey = `ncaab:leaders:${_ncaab.season}`;
    let data;
    try {
        data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/ncaabstats?season=${_ncaab.season}`);
            if (!res.ok) throw new Error('leaders ' + res.status);
            data = await res.json();
            ApiCache.set(cacheKey, data, ApiCache.TTL.MEDIUM);
        }
    } catch (err) {
        Logger.warn('NCAAB leaders failed', err, 'NCAAB');
        grid.className = 'standings-container';
        grid.innerHTML = _ncaabErr("Couldn't load college basketball leaders.", 'displayNCAABLeaders');
        return;
    }
    if (!data.categories || !data.categories.length) {
        grid.className = 'standings-container';
        grid.innerHTML = _ncaabOffseasonState();
        return;
    }
    const cards = data.categories.map((cat, ci) => {
        const color = _NCAAB_LCOLORS[ci % _NCAAB_LCOLORS.length];
        const rows = cat.leaders.map((l, i) => {
            const img = l.headshot || l.logo;
            return `
            <div class="nfl-lrow">
                <span class="nfl-lrow-rank">${i + 1}</span>
                <div class="nfl-lrow-av">${img ? `<img src="${_escHtml(img)}" alt="" loading="lazy" data-hide-on-error>` : ''}</div>
                <div class="nfl-lrow-main">
                    <div class="nfl-lrow-name">${_escHtml(l.name)}</div>
                    <div class="nfl-lrow-meta">${_escHtml(l.team)}${l.pos ? ' · ' + _escHtml(l.pos) : ''}</div>
                </div>
                <span class="nfl-lrow-val">${_escHtml(String(l.value))}</span>
            </div>`;
        }).join('');
        return `<div class="card" style="padding:0;overflow:hidden">
            <div class="nfl-card-head" style="justify-content:space-between">
                <span>${_escHtml(cat.label)}</span><span style="color:${color};font-size:var(--text-2xs)">${_escHtml(cat.unit)}</span>
            </div>${rows}</div>`;
    }).join('');
    const yr = Number(data.season) || _ncaab.season;
    grid.innerHTML = cards +
        `<p class="standings-legend" style="grid-column:1/-1;font-size:var(--text-xs);color:var(--text-muted)">${_escHtml(String(yr - 1))}-${_escHtml(String(yr).slice(2))} Division I leaders, per game. Source: ESPN. Shooting percentages are left out until ESPN applies an attempts minimum.${freshnessHtml(ApiCache.getTimestamp(cacheKey))}</p>`;
}

// ── Rankings (AP / Coaches polls) ─────────────────────────────
async function fetchNCAABRankings() {
    const data = await espnNCAABFetch('/rankings', {}, ApiCache.TTL.LONG);
    return (data.rankings || []).map(r => ({
        name: r.shortName || r.name || 'Poll',
        headline: r.headline || '',
        occurrence: r.occurrence?.displayValue || '',
        ranks: (r.ranks || []).map(rk => {
            const t = rk.team || {};
            return {
                current: rk.current,
                previous: rk.previous,
                trend: rk.trend || '',
                record: rk.recordSummary || '',
                points: rk.points,
                name: t.nickname || t.name || t.location || t.displayName || '?',
                abbr: t.abbreviation || '',
                logo: (t.logos && t.logos[0] && t.logos[0].href) || t.logo || '',
            };
        }),
    })).filter(p => p.ranks.length);
}

async function displayNCAABRankings() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'standings-container';
    grid.innerHTML = `<div class="standings-tabs" id="ncaabPollTabs"></div>
        <div id="ncaabRankBody"><div class="skeleton-line" style="height:340px;border-radius:var(--radius)"></div></div>`;
    let polls;
    try { polls = await fetchNCAABRankings(); }
    catch (err) {
        Logger.warn('NCAAB rankings failed', err, 'NCAAB');
        document.getElementById('ncaabRankBody').innerHTML = _ncaabErr('Couldn\'t load the polls.', 'displayNCAABRankings');
        return;
    }
    if (!polls.length) {
        grid.innerHTML = `<div class="standings-container">${_ncaabOffseasonState()}</div>`;
        return;
    }
    if (_ncaab.poll >= polls.length) _ncaab.poll = 0;
    const tabs = document.getElementById('ncaabPollTabs');
    tabs.innerHTML = polls.map((p, i) =>
        `<button class="standings-tab${i === _ncaab.poll ? ' active' : ''}" data-poll="${i}">${_escHtml(p.name)}</button>`).join('');
    tabs.querySelectorAll('.standings-tab').forEach(b => b.addEventListener('click', () => {
        _ncaab.poll = parseInt(b.dataset.poll, 10); displayNCAABRankings();
    }));
    const p = polls[_ncaab.poll];
    const rows = p.ranks.map(rk => {
        const move = rk.previous && rk.current
            ? (rk.previous === 0 ? '<span class="standings-streak--win">NEW</span>'
               : rk.previous > rk.current ? `<span class="standings-streak--win">▲${rk.previous - rk.current}</span>`
               : rk.previous < rk.current ? `<span class="standings-streak--loss">▼${rk.current - rk.previous}</span>`
               : '<span class="standings-gb">—</span>')
            : '';
        return `<tr class="standings-row">
            <td class="standings-rank-cell"><span class="standings-rank">${rk.current}</span></td>
            <td class="standings-team-cell">
                ${rk.logo ? `<img class="standings-logo" src="${_escHtml(rk.logo)}" alt="" loading="lazy" data-hide-on-error>` : ''}
                <span class="standings-team-name" title="${_escHtml(rk.name)}">${_escHtml(rk.name)}</span>
            </td>
            <td class="standings-num">${_escHtml(rk.record)}</td>
            <td class="standings-num standings-split">${move}</td>
        </tr>`;
    }).join('');
    document.getElementById('ncaabRankBody').innerHTML = `
        <div class="standings-table-wrap">
            <table class="standings-table gk-std">
                <thead><tr><th class="standings-th-rank">#</th><th class="standings-th-team">Team</th><th>Record</th><th>Move</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
        <p class="standings-legend">${_escHtml(p.name)}${p.occurrence ? ' · ' + _escHtml(p.occurrence) : ''}. Source: ESPN. ▲/▼ = movement vs the previous poll.</p>
        <div id="ncaabRankedGames"></div>`;
    if (typeof _rankedGamesMount === 'function') _rankedGamesMount(document.getElementById('ncaabRankedGames'), fetchNCAABSeasonGames);
}

// ── Standings + Teams (shared site.web.api conference tree) ───
function _ncaabStandingRow(e) {
    const t = e.team || {};
    const stat = (names) => (e.stats || []).find(x => names.includes(x.name) || names.includes(x.type)) || null;
    const num  = (names) => { const x = stat(names); return x ? (x.value != null ? x.value : parseFloat(x.displayValue)) : null; };
    const disp = (names) => { const x = stat(names); return x ? (x.displayValue || '') : ''; };
    const w = num(['wins']), l = num(['losses']);
    return {
        id: t.id || '',
        name: t.displayName || t.name || t.location || '?',
        abbr: t.abbreviation || '',
        logo: (t.logos && t.logos[0] && t.logos[0].href) || t.logo || '',
        overall: (w != null && l != null) ? `${w}-${l}` : (disp(['overall', 'total']) || '—'),
        // ESPN names this stat "vs. Conf." with type "vsconf" (checked 2026-11-18).
        conf: disp(['vsconf', 'vsConf', 'conferenceRecord', 'vsConference']) || '',
        winPct: num(['winPercent']),
        streak: disp(['streak']) || '',
        w, l,
        home: disp(['home']), road: disp(['road']), vsTop25: disp(['vsaprankedteams']),
        ppg: num(['avgPointsFor']), oppg: num(['avgPointsAgainst']),
    };
}

function _ncaabCollectConfs(node, trail, out) {
    const nm = node.name || node.abbreviation;
    const t2 = nm ? [...trail, nm] : trail;
    const entries = (node.standings && node.standings.entries) || [];
    if (entries.length) {
        const label = t2.join(' — ') || nm || 'Conference';
        out.push({ name: label, teams: entries.map(_ncaabStandingRow).filter(Boolean) });
    }
    for (const c of (node.children || [])) _ncaabCollectConfs(c, t2, out);
}

async function fetchNCAABStandings(season) {
    const cacheKey = `ncaab:standings:${season}`;
    const hit = ApiCache.get(cacheKey);
    if (hit) return hit;
    const res = await _espnFetch(`/api/ncaabstandings?season=${season}`);
    if (!res.ok) throw new Error(`NCAAB standings ${res.status}`);
    const data = await res.json();
    if (data && data.ok === false) throw new Error(data.reason || 'standings unavailable');
    const confs = [];
    for (const c of (data.children || [])) _ncaabCollectConfs(c, [], confs);
    const out = confs.filter(c => c.teams.length);
    ApiCache.set(cacheKey, out, ApiCache.TTL.LONG);
    return out;
}

function _ncaabSeasonSelect() {
    const yrs = [];
    for (let y = NCAAB_LAST_SEASON; y >= NCAAB_LAST_SEASON - 5; y--) yrs.push(y);
    return `<select id="ncaabSeasonSel" class="standings-tab" style="cursor:pointer">${
        yrs.map(y => `<option value="${y}"${y === _ncaab.season ? ' selected' : ''}>${y - 1}-${String(y).slice(2)} season</option>`).join('')}</select>`;
}

async function displayNCAABStandings() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'standings-container';
    grid.innerHTML = `<div class="standings-tabs">${_ncaabSeasonSelect()}</div>
        <div id="ncaabStdBody"><div class="skeleton-line" style="height:360px;border-radius:var(--radius)"></div></div>`;
    document.getElementById('ncaabSeasonSel').addEventListener('change', (ev) => {
        _ncaab.season = parseInt(ev.target.value, 10); displayNCAABStandings();
    });
    let confs;
    try { confs = await fetchNCAABStandings(_ncaab.season); }
    catch (err) {
        Logger.warn('NCAAB standings failed', err, 'NCAAB');
        document.getElementById('ncaabStdBody').innerHTML = _ncaabErr('Standings are unavailable for this season.', 'displayNCAABStandings');
        return;
    }
    if (!confs.length) {
        document.getElementById('ncaabStdBody').innerHTML = _ncaabErr('No standings returned for the ' + (_ncaab.season - 1) + '-' + String(_ncaab.season).slice(2) + ' season.', 'displayNCAABStandings');
        return;
    }
    document.getElementById('ncaabStdBody').innerHTML = confs.map(c => `
        <section class="mlb-division-panel" style="margin-bottom:var(--space-4)">
            ${GameKit.groupHeading(c.name)}
            <div class="standings-table-wrap">
                <table class="standings-table gk-std">
                    <thead><tr><th class="standings-th-team">Team</th><th>Conf</th><th>Overall</th></tr></thead>
                    <tbody>${c.teams.map(t => `<tr class="standings-row"${t.id ? ` style="cursor:pointer" onclick="navigateTo('ncaab-team-${_escHtml(String(t.id))}')"` : ''}>
                        <td class="standings-team-cell">
                            ${t.logo ? `<img class="standings-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : ''}
                            <span class="standings-team-name" title="${_escHtml(t.name)}">${_escHtml(t.name)}</span>
                        </td>
                        <td class="standings-num standings-pct">${_escHtml(t.conf || '—')}</td>
                        <td class="standings-num">${_escHtml(t.overall)}</td>
                    </tr>`).join('')}</tbody>
                </table>
            </div>
        </section>`).join('') +
        `<p class="standings-legend">${_escHtml(String(_ncaab.season - 1))}-${_escHtml(String(_ncaab.season).slice(2))} D-I conference standings. Source: ESPN. Conf = record within the conference.${freshnessHtml(ApiCache.getTimestamp(`ncaab:standings:${_ncaab.season}`))}</p>`;
}

async function displayNCAABTeams() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'standings-container';
    grid.innerHTML = `<div class="standings-tabs">${_ncaabSeasonSelect()}</div>
        <div id="ncaabTeamsBody"><div class="skeleton-line" style="height:360px;border-radius:var(--radius)"></div></div>`;
    document.getElementById('ncaabSeasonSel').addEventListener('change', (ev) => {
        _ncaab.season = parseInt(ev.target.value, 10); displayNCAABTeams();
    });
    let confs;
    try { confs = await fetchNCAABStandings(_ncaab.season); }
    catch (err) {
        Logger.warn('NCAAB teams failed', err, 'NCAAB');
        document.getElementById('ncaabTeamsBody').innerHTML = _ncaabErr('Teams are unavailable for this season.', 'displayNCAABTeams');
        return;
    }
    if (!confs.length) {
        document.getElementById('ncaabTeamsBody').innerHTML = _ncaabErr('No teams returned for this season.', 'displayNCAABTeams');
        return;
    }
    document.getElementById('ncaabTeamsBody').innerHTML = confs.map(c => `
        <section style="margin-bottom:var(--space-4)">
            ${GameKit.groupHeading(c.name, c.teams.length)}
            <div class="ncaaf-team-grid">${c.teams.map(t => `<div class="ncaaf-team-chip${t.id ? ' ncaaf-team-chip--link' : ''}"${t.id ? ` role="button" tabindex="0" aria-label="${_escHtml(t.name)}" onclick="navigateTo('ncaab-team-${_escHtml(String(t.id))}')"` : ''}>
                ${t.logo ? `<img class="standings-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : '<span class="standings-logo"></span>'}
                <span class="ncaaf-team-chip-name">${_escHtml(t.name)}</span>
            </div>`).join('')}</div>
        </section>`).join('') +
        `<p class="standings-legend">D-I teams grouped by conference (${_escHtml(String(_ncaab.season - 1))}-${_escHtml(String(_ncaab.season).slice(2))}). Source: ESPN.</p>`;
}

// ── Team page (#116) ─────────────────────────────────────────
// Keyed by ESPN team id (abbreviations are unique across D-I today, but ids
// are what ESPN's routes take); follows and story `teams` use the abbreviation,
// as NCAAF's do. The page is NBA's (js/nba.js) fed NCAAB data: the roster and
// schedule routes have the same shape and both send CORS headers, so they
// survive the D-176 proxy block. No player links until #117.
function _ncaabFindStanding(confs, id, abbr) {
    for (const c of (confs || [])) {
        const row = c.teams.find(t => (id && String(t.id) === String(id)) || (abbr && t.abbr === abbr));
        if (row) return { row, conference: c.name };
    }
    return null;
}

function _ncaabTeamRecordChips(row) {
    if (!row || !((row.w || 0) + (row.l || 0))) return [];
    const one = v => v.toFixed(1);
    const diff = (row.ppg != null && row.oppg != null) ? row.ppg - row.oppg : null;
    return [
        ['Record', row.overall || '—'],
        ...(row.conf ? [['Conf', row.conf]] : []),
        ...(row.home ? [['Home', row.home]] : []),
        ...(row.road ? [['Away', row.road]] : []),
        ...(row.vsTop25 ? [['vs AP Top 25', row.vsTop25]] : []),
        ...(row.ppg != null ? [['PPG', one(row.ppg)]] : []),
        ...(row.oppg != null ? [['Opp PPG', one(row.oppg)]] : []),
        ...(diff != null ? [['Diff', (diff > 0 ? '+' : '') + one(diff)]] : []),
        ...(row.streak ? [['Streak', row.streak]] : []),
    ];
}

// A team's rank in the first poll ESPN lists (AP), or null.
function _ncaabPollRank(polls, abbr) {
    const p = (polls || [])[0];
    const hit = p && abbr ? p.ranks.find(r => r.abbr === abbr) : null;
    return hit ? { rank: hit.current, poll: p.name } : null;
}

async function showNCAABTeam(id) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    const view = 'ncaab-team-' + id;
    AppState.currentView = view;
    grid.className = '';
    grid.innerHTML = `<div class="skeleton-card" style="min-height:360px"></div>`;
    if (!/^\d+$/.test(String(id))) { grid.innerHTML = _ncaabErr('Team not found.', 'displayNCAABTeams'); return; }
    const [roster, sched, confs, polls] = await Promise.all([
        espnNCAABFetch(`/teams/${id}/roster`, {}, ApiCache.TTL.LONG).catch(err => { Logger.warn('NCAAB roster fetch failed', err, 'NCAAB'); return null; }),
        espnNCAABFetch(`/teams/${id}/schedule`, {}, ApiCache.TTL.SHORT).catch(err => { Logger.warn('NCAAB schedule fetch failed', err, 'NCAAB'); return null; }),
        fetchNCAABStandings(NCAAB_LAST_SEASON).catch(err => { Logger.warn('NCAAB standings fetch failed (team detail)', err, 'NCAAB'); return null; }),
        fetchNCAABRankings().catch(err => { Logger.warn('NCAAB rankings fetch failed (team detail)', err, 'NCAAB'); return null; }),
    ]);
    if (AppState.currentView !== view) return;
    const team = (roster && roster.team) || (sched && sched.team);
    if (!team || !team.id) { grid.innerHTML = _ncaabErr("Couldn't load this team.", 'displayNCAABTeams'); return; }
    displayNCAABTeamDetail(team, roster, sched, _ncaabFindStanding(confs, team.id, team.abbreviation), _ncaabPollRank(polls, team.abbreviation));
}

function displayNCAABTeamDetail(team, roster, sched, std, rank) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    const name = team.displayName || team.name || 'Team';
    if (window.setBreadcrumb) setBreadcrumb('ncaab-teams', _escHtml(name));
    const abbr = team.abbreviation || '';
    const color = '#' + String(team.color || '1f4e8c').replace('#', '');
    const row = std && std.row;
    const athletes = (roster && roster.athletes) || [];
    const groups = _nbaRosterGroups(athletes);
    const coach = roster && roster.coach && roster.coach[0];
    const coachName = coach ? [coach.firstName, coach.lastName].filter(Boolean).join(' ') : '';
    const games = _nbaTeamGames(sched && sched.events, team.id);
    const seasonName = team.seasonSummary || (sched && sched.requestedSeason && sched.requestedSeason.displayName) || '';
    const recordChips = _ncaabTeamRecordChips(row);
    const record = recordChips.length ? row.overall : (team.recordSummary || '');

    const model = {
        sport: 'ncaab', abbr, name,
        logo: team.logo || (team.logos && team.logos[0] && team.logos[0].href) || '', teamColor: color,
        division: (std && std.conference) || '', record,
        seasonLabel: [seasonName ? `${seasonName} season` : '', team.standingSummary || ''].filter(Boolean).join(' · '),
        facts: [
            ...(rank ? [{ label: rank.poll || 'Poll', value: '#' + rank.rank }] : []),
            ...(coachName ? [{ label: 'Head Coach', value: coachName }] : []),
            ...(athletes.length ? [{ label: 'Players', value: athletes.length }] : []),
        ],
        recordChips, recordSeasonLabel: recordChips.length && seasonName ? `${seasonName} Season` : '',
        scheduleHtmlTop: _nbaTeamGamesCard('Upcoming', games.upcoming, 'No upcoming games on the schedule.', 'ncaab-game-')
            + _nbaTeamGameLogCard(games.log, 'ncaab-game-'),
        groups, rosterTitle: 'Roster', rosterCaption: 'Grouped by position',
        rosterEmpty: 'Roster data unavailable for this team right now.',
        backView: 'ncaab-teams', backLabel: 'Teams', playerPrefix: '', storiesSport: 'ncaab',
    };

    grid.className = 'player-detail-container';
    grid.innerHTML = _renderTeamPage(model)
        + `<p class="detail-note" style="margin-top:0.75rem">Source: ESPN.</p>`;
    if (typeof _loadTeamStories === 'function') _loadTeamStories('ncaab', abbr);
}

window.showNCAABTeam          = showNCAABTeam;
window.displayNCAABTeamDetail = displayNCAABTeamDetail;

window.fetchNCAABScoreboard = fetchNCAABScoreboard;
window.displayNCAABScores   = displayNCAABScores;
window.displayNCAABRankings = displayNCAABRankings;
window.displayNCAABStandings = displayNCAABStandings;
window.displayNCAABTeams    = displayNCAABTeams;
window.fetchNCAABSeasonGames = fetchNCAABSeasonGames;
window.fetchNCAABPowerTeamMeta = fetchNCAABPowerTeamMeta;
window._renderNCAABView     = _renderNCAABView;
window.updateNCAABTicker    = updateNCAABTicker;
