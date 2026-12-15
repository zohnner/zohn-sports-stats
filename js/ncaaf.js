// ============================================================
// NCAA Football (college-football) — preview surface (D-042)
// ESPN public API via same-origin /api/ncaaf Pages Function.
// Phase-1 scope: Scores landing (offseason-aware). Standings /
// Teams / Rankings are the P2 remainder — routed but not built yet.
// Season model mirrors nfl.js. No keys, no D1.
// ============================================================

const _ncaafNow = new Date();
// CFB runs late Aug → mid-Jan (CFP title game). Jan belongs to the prior year's season.
const NCAAF_SEASON = (_ncaafNow.getMonth() + 1 >= 8) ? _ncaafNow.getFullYear()
    : (_ncaafNow.getMonth() === 0 ? _ncaafNow.getFullYear() - 1 : _ncaafNow.getFullYear());

// In-season: Sep–Dec + Jan (bowls/CFP). Aug = kicking off. Feb–Jul = offseason.
function _ncaafIsOffseason() {
    const m = new Date().getMonth() + 1; // 1=Jan
    return m >= 2 && m <= 7;
}

// `fresh` skips the cache READ but still writes the result back (D-170):
// a live poll gets current data and every other caller benefits from it.
// persist:false skips the localStorage write: season loops fetch 15 weeks at
// 1.7-2.5 MB each, which filled storage and raised the "Caching off" toast.
async function espnNCAAFFetch(path, params = {}, ttl = ApiCache.TTL.SHORT, { fresh = false, persist = true } = {}) {
    const url = new URL('/api/ncaaf', location.origin);
    url.searchParams.set('path', path);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const cacheKey = `ncaaf:${path}:${url.searchParams.toString()}`;

    const hit = fresh ? null : ApiCache.get(cacheKey);
    if (hit) { noteFetched(`ncaaf${path}`, ApiCache.getTimestamp(cacheKey)); return hit; }

    Logger.debug(`NCAAF → ${url.pathname}`, undefined, 'NCAAF');
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 10_000);
    let res;
    try {
        res = await _espnFetch(url.toString(), { signal: controller.signal });
    } finally {
        clearTimeout(tid);
    }
    if (!res.ok) throw new Error(`NCAAF API ${res.status}: ${res.statusText}`);
    let json;
    try { json = await res.json(); } catch { throw new Error(`NCAAF API returned non-JSON (${path})`); }
    if (persist) ApiCache.set(cacheKey, json, ttl);
    noteFetched(`ncaaf${path}`, Date.now());
    return json;
}

// Records + linescores mirror NFL's _nflRecordSummary/_nflLinescores (nfl.js) —
// live-confirmed 2026-08-30 that ESPN's CFB scoreboard carries the exact same
// competitor.records ([{name,type,summary}]) and competitor.linescores
// ([{value,period}]) shapes, just never parsed here before.
function _ncaafRecordSummary(competitor) {
    const recs = competitor?.records;
    if (!Array.isArray(recs) || !recs.length) return '';
    const total = recs.find(r => r.type === 'total') || recs.find(r => r.name === 'overall') || recs[0];
    return total?.summary || '';
}
function _ncaafLinescores(competitor) {
    if (!Array.isArray(competitor?.linescores)) return [];
    return competitor.linescores.map(l => Number(l.value ?? l.displayValue ?? 0) || 0);
}

// ── Stadium weather lookup (Phase 3, NCAAF landing competitor-feature pass) —
// clone of NFL's _NFL_STADIUMS/_fetchNFLStadiumWeather/_injectNFLGameWeather
// (js/nfl.js), itself cloned from MLB's original (js/mlb.js). Open-Meteo is
// already CSP-allowlisted (used by MLB), so this needs zero CSP change.
//
// Scope: Power-4 conference membership (SEC/Big Ten/Big 12/ACC, 2024+
// realignment) + Notre Dame — ~68 teams — deliberately NOT all 130+ FBS
// programs. NCAAF has no per-team static color/data table anywhere else in
// this file the way NFL's _NFL_TEAM_COLOR does (130+ teams makes that
// impractical), so a full hand-built 130-team stadium table would carry real
// accuracy risk for a lot of very-rarely-relevant programs. Power-4 covers
// essentially every game that ends up in the Primetime strip or the AP Top
// 25 in a given week. An unlisted team's weather badge silently doesn't
// render (same `if (!stadium) return null` fallback as NFL's table) rather
// than showing a wrong one -- a Group of 5 team cracking the rankings some
// week is a real, accepted gap, not a bug.
//
// Coordinates are city-level (not exact stadium address), same precision
// class as both NFL's and MLB's tables -- sufficient for a forecast call.
// City/state sourced against a current Power-4 stadium listing; exact
// lat/lon are general geographic knowledge for these (mostly well-known
// college towns), not independently verified per-entry the way NFL's 32-team
// table was cross-checked against Wikipedia one by one -- worth a spot check
// if a specific team's weather ever looks wrong rather than trusting this
// table as precisely as the NFL one.
const _NCAAF_STADIUMS = {
    // SEC
    ALA:  { lat: 33.2098, lon: -87.5692,  dome: false }, AR:   { lat: 36.0822, lon: -94.1719, dome: false },
    AUB:  { lat: 32.6099, lon: -85.4808,  dome: false }, FLA:  { lat: 29.6516, lon: -82.3248, dome: false },
    UGA:  { lat: 33.9519, lon: -83.3576,  dome: false }, UK:   { lat: 38.0406, lon: -84.5037, dome: false },
    LSU:  { lat: 30.4515, lon: -91.1871,  dome: false }, MSST: { lat: 33.4504, lon: -88.8184, dome: false },
    MIZ:  { lat: 38.9517, lon: -92.3341,  dome: false }, OU:   { lat: 35.2226, lon: -97.4395, dome: false },
    MISS: { lat: 34.3665, lon: -89.5192,  dome: false }, SC:   { lat: 34.0007, lon: -81.0348, dome: false },
    TENN: { lat: 35.9606, lon: -83.9207,  dome: false }, TEX:  { lat: 30.2672, lon: -97.7431, dome: false },
    TA_M: { lat: 30.6280, lon: -96.3344,  dome: false }, VAN:  { lat: 36.1627, lon: -86.7816, dome: false },
    // Big Ten
    ILL:  { lat: 40.1164, lon: -88.2434,  dome: false }, IND:  { lat: 39.1653, lon: -86.5264, dome: false },
    IOWA: { lat: 41.6611, lon: -91.5302,  dome: false }, MD:   { lat: 38.9897, lon: -76.9378, dome: false },
    MICH: { lat: 42.2808, lon: -83.7430,  dome: false }, MSU:  { lat: 42.7325, lon: -84.4838, dome: false },
    MINN: { lat: 44.9778, lon: -93.2650,  dome: false }, NEB:  { lat: 40.8136, lon: -96.7026, dome: false },
    NW:   { lat: 42.0451, lon: -87.6877,  dome: false }, OSU:  { lat: 39.9612, lon: -82.9988, dome: false },
    ORE:  { lat: 44.0521, lon: -123.0868, dome: false }, PSU:  { lat: 40.7982, lon: -77.8599, dome: false },
    PUR:  { lat: 40.4259, lon: -86.9081,  dome: false }, RUTG: { lat: 40.5001, lon: -74.4474, dome: false },
    UCLA: { lat: 34.0522, lon: -118.2437, dome: false }, USC:  { lat: 34.0141, lon: -118.2879, dome: false },
    WASH: { lat: 47.6062, lon: -122.3321, dome: false }, WIS:  { lat: 43.0731, lon: -89.4012, dome: false },
    // Big 12
    ARIZ: { lat: 32.2226, lon: -110.9747, dome: false }, ASU:  { lat: 33.4255, lon: -111.9400, dome: false },
    BAY:  { lat: 31.5493, lon: -97.1467,  dome: false }, BYU:  { lat: 40.2338, lon: -111.6585, dome: false },
    CIN:  { lat: 39.1031, lon: -84.5120,  dome: false }, COLO: { lat: 40.0150, lon: -105.2705, dome: false },
    HOU:  { lat: 29.7604, lon: -95.3698,  dome: false }, ISU:  { lat: 42.0308, lon: -93.6319, dome: false },
    KU:   { lat: 38.9717, lon: -95.2353,  dome: false }, KSU:  { lat: 39.1836, lon: -96.5717, dome: false },
    OKST: { lat: 36.1156, lon: -97.0584,  dome: false }, TCU:  { lat: 32.7555, lon: -97.3308, dome: false },
    TTU:  { lat: 33.5779, lon: -101.8552, dome: false }, UCF:  { lat: 28.5383, lon: -81.3792, dome: false },
    UTAH: { lat: 40.7608, lon: -111.8910, dome: false }, WVU:  { lat: 39.6295, lon: -79.9559, dome: false },
    // ACC
    BC:   { lat: 42.3601, lon: -71.0589,  dome: false }, CAL:  { lat: 37.8715, lon: -122.2730, dome: false },
    CLEM: { lat: 34.6834, lon: -82.8374,  dome: false }, DUKE: { lat: 35.9940, lon: -78.8986, dome: false },
    FSU:  { lat: 30.4383, lon: -84.2807,  dome: false }, GT:   { lat: 33.7756, lon: -84.3963, dome: false },
    LOU:  { lat: 38.2527, lon: -85.7585,  dome: false }, MIA:  { lat: 25.9580, lon: -80.2389, dome: false },
    NCST: { lat: 35.7796, lon: -78.6382,  dome: false }, UNC:  { lat: 35.9132, lon: -79.0558, dome: false },
    PITT: { lat: 40.4406, lon: -79.9959,  dome: false }, SMU:  { lat: 32.8410, lon: -96.7840, dome: false },
    STAN: { lat: 37.4275, lon: -122.1697, dome: false }, SYR:  { lat: 43.0481, lon: -76.1474, dome: true }, // JMA Wireless Dome
    UVA:  { lat: 38.0293, lon: -78.4767,  dome: false }, VT:   { lat: 37.2296, lon: -80.4139, dome: false },
    WAKE: { lat: 36.0999, lon: -80.2442,  dome: false },
    // Independent
    ND:   { lat: 41.6764, lon: -86.2520,  dome: false },
};

// _windDegToCompass already defined in js/mlb.js (loads before this file) —
// reused directly, not duplicated (same reuse ncaaf.js's NFL sibling makes).
async function _fetchNCAAFStadiumWeather(abbr) {
    const stadium = _NCAAF_STADIUMS[(abbr || '').toUpperCase()];
    if (!stadium) return null;
    if (stadium.dome) return { dome: true };

    const cacheKey = `ss_ncaafweather_${abbr}`;
    try {
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) {
            const { ts, data } = JSON.parse(cached);
            if (Date.now() - ts < 30 * 60 * 1000) return data;
        }
    } catch (_) {}

    try {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${stadium.lat}&longitude=${stadium.lon}&current=temperature_2m,wind_speed_10m,wind_direction_10m&temperature_unit=fahrenheit&wind_speed_unit=mph`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8_000) });
        if (!resp.ok) return null;
        const json = await resp.json();
        const cur = json.current;
        if (!cur) return null;
        const data = {
            temp: Math.round(cur.temperature_2m),
            wind: Math.round(cur.wind_speed_10m),
            dir: (typeof _windDegToCompass === 'function') ? _windDegToCompass(cur.wind_direction_10m) : '',
        };
        sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
        return data;
    } catch (_) {
        return null;
    }
}

async function _injectNCAAFGameWeather(wrap) {
    const slots = wrap.querySelectorAll('[data-ncaaf-weather-team]');
    if (!slots.length) return;
    const abbrs = [...new Set([...slots].map(s => s.dataset.ncaafWeatherTeam))];
    const results = await Promise.all(abbrs.map(a => _fetchNCAAFStadiumWeather(a).then(w => [a, w])));
    const map = Object.fromEntries(results);
    slots.forEach(slot => {
        const w = map[slot.dataset.ncaafWeatherTeam];
        if (!w) { slot.style.display = 'none'; return; }
        if (w.dome) {
            slot.textContent = 'Dome';
            slot.classList.add('game-weather--dome');
        } else {
            slot.innerHTML = `${w.temp}°F · ${w.wind} mph ${w.dir}`;
            slot.classList.add('game-weather--outdoor');
        }
    });
}

async function fetchNCAAFScoreboard(opts = {}) {
    // D-135: without groups=80 (ESPN's FBS classification group id), the CFB
    // scoreboard endpoint silently caps at 25 events and skews toward ranked
    // matchups -- live-confirmed (2026-09-03): the plain "Today" default AND
    // every week-based query both returned exactly 25 events, EVERY one of
    // them involving a ranked team, while the same query plus groups=80
    // returned the real 99-event week with 74 unranked-only games. Isolated
    // groups=80 from a separately-tried limit=400 (limit alone made zero
    // difference; groups=80 alone was the whole fix) and confirmed it still
    // includes an FBS-vs-FCS crossover game (UAPB @ MIZ), so this isn't an
    // FBS-only filter that would drop real games -- just the one param that
    // was missing this entire time, on both Scores and (with it) the home
    // hero and news-adjacent surfaces that share this same fetch.
    const params = { groups: 80 };
    if (opts.seasontype) params.seasontype = opts.seasontype;
    if (opts.week)       params.week = opts.week;
    if (opts.season)     params.dates = opts.season;
    const data = await espnNCAAFFetch('/scoreboard', params, ApiCache.TTL.SHORT, { fresh: !!opts.fresh, persist: opts.persist !== false });
    return (data.events || []).map(ev => {
        const comp = ev.competitions?.[0];
        if (!comp) return null;
        const home = comp.competitors?.find(c => c.homeAway === 'home');
        const away = comp.competitors?.find(c => c.homeAway === 'away');
        const status = comp.status;
        const stName = status?.type?.name || 'STATUS_SCHEDULED';
        const isFinal = stName.startsWith('STATUS_FINAL');
        // D-129: was `stName === 'STATUS_IN_PROGRESS' || stName === 'STATUS_HALFTIME'` --
        // live-verified 2026-09-03 against a real in-progress game (UAPB @ MIZ,
        // event 401856663) that ESPN uses other `type.name` values too during a
        // still-live game (STATUS_END_PERIOD at every quarter break, confirmed;
        // presumably STATUS_END_OF_HALF and similar too) that this enum silently
        // missed -- meaning isLive went false, and the LIVE badge/hero-eligibility/
        // situation line all dropped, for several minutes every single quarter
        // break of every NCAAF game. ESPN's own `type.state` is the canonical
        // pre/in/post classification built for exactly this and doesn't have that
        // gap (confirmed against a live 'in', a real 'post'-final, and a 'pre'-
        // scheduled game in the same check) -- strictly a superset of the old
        // match, so this can only fix missed-live cases, not un-match real ones.
        const isLive  = status?.type?.state === 'in';
        const mk = (t) => ({
            id:     t?.team?.id || '',
            abbr:   t?.team?.abbreviation || '?',
            name:   t?.team?.displayName  || '',
            logo:   t?.team?.logo || '',
            // Raw hex, no '#' -- same shape displayNCAAFTeamDetail already parses
            // off the /teams/{id} payload; live-confirmed present on scoreboard
            // competitor.team too (2026-08-30), so no separate color map needed
            // the way NFL's 32-team _NFL_TEAM_COLOR is (CFB has 130+ FBS teams).
            color:  t?.team?.color || '',
            altColor: t?.team?.alternateColor || '',
            score:  parseInt(t?.score || '0', 10),
            rank:   t?.curatedRank?.current && t.curatedRank.current <= 25 ? t.curatedRank.current : null,
            winner: t?.winner === true,
            record: _ncaafRecordSummary(t),
        });
        return {
            id: ev.id, name: ev.name, date: ev.date,
            homeTeam: mk(home), awayTeam: mk(away),
            isFinal, isLive,
            statusText: status?.type?.shortDetail || status?.type?.description || '',
            winProb: isLive && typeof _espnWinProb === 'function' ? _espnWinProb(comp) : null,
            period: status?.period || 0,
            // D-043 3a: same shape as NFL's, verified live 2026-08-02.
            broadcast: comp.broadcasts?.[0]?.names?.[0] || '',
            // Quarter-by-quarter scoring for the Game Flow chart (mirrors NFL's
            // D-104) — comp.leaders (game-wide stat leaders) is confirmed ABSENT
            // from the CFB scoreboard payload (checked live against a completed
            // game), unlike NFL's, so there's no leaders row here — an honest
            // gap, not an oversight.
            linescores: { home: _ncaafLinescores(home), away: _ncaafLinescores(away) },
            // Home-hero live-detail. Live-verified 2026-09-03 (D-129) against a real
            // in-progress game (UAPB @ MIZ, event 401856663): comp.situation carries
            // the same down/yardLine/distance/possession/isRedZone/downDistanceText
            // shape NFL's does, BUT there is no raw `.text` field on it the way the
            // first-draft comment above assumed -- this line originally just passed
            // comp.situation through untouched, so `g.situation.text` (read by
            // js/app.js's _heroNCAAFLiveDetail) was always undefined and the
            // live-detail line silently never rendered since it shipped. Fixed to
            // synthesize `text` the same way NFL's fetchNFLScoreboard already does
            // (js/nfl.js) -- team abbr + shortDownDistanceText -- rather than
            // assuming ESPN provides a pre-built display string.
            situation: (() => {
                const sit = comp.situation;
                if (!isLive || !sit || typeof sit.down !== 'number' || sit.down < 1 || !sit.shortDownDistanceText) return null;
                const possAbbr = sit.possession && home?.team?.id === sit.possession ? (home?.team?.abbreviation || '')
                    : sit.possession && away?.team?.id === sit.possession ? (away?.team?.abbreviation || '')
                    : '';
                return {
                    text: possAbbr ? `${possAbbr} · ${sit.shortDownDistanceText}` : sit.shortDownDistanceText,
                    isRedZone: !!sit.isRedZone,
                };
            })(),
        };
    }).filter(Boolean);
}

// Power Rankings adapter (js/powerRankings.js) -- weeks 1..15 covers a full
// FBS regular season; a not-yet-played week just returns not-final games,
// dropped by the isFinal filter below, same reasoning as fetchNFLSeasonGames.
// groups=80 is already baked into fetchNCAAFScoreboard (D-135), so FCS
// crossover games are included here too, not filtered out.
async function fetchNCAAFSeasonGames() {
    // "R": rows carry each side's rank at kickoff for the Rankings page's
    // ranked-games list (#169). A pre-rank array cached under the old key
    // must never reach that list.
    const cacheKey = `ncaafSeasonGamesR${NCAAF_SEASON}`;
    const cached = ApiCache.get(cacheKey);
    if (cached) return cached;

    const weeks = await Promise.all(
        Array.from({ length: 15 }, (_, i) => i + 1).map(week =>
            fetchNCAAFScoreboard({ seasontype: 2, week, persist: false }).catch(() => [])
        )
    );

    const games = weeks.flat()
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

// Prior-season adapter for the power-rankings early-season prior (2026-09-19)
// -- mirrors fetchNFLPriorSeasonGames (js/nfl.js): same week-loop as
// fetchNCAAFSeasonGames above, pointed at last year via fetchNCAAFScoreboard's
// `season` param. groups=80 is still baked into fetchNCAAFScoreboard, so last
// season's FCS-crossover blowouts are included here too. Cached under
// TTL.DAILY, not TTL.SEASON -- a finished prior season never changes.
async function fetchNCAAFPriorSeasonGames() {
    const priorSeason = NCAAF_SEASON - 1;
    const cacheKey = `ncaafPriorSeasonGames${priorSeason}`;
    const cached = ApiCache.get(cacheKey);
    if (cached) return cached;

    const weeks = await Promise.all(
        Array.from({ length: 15 }, (_, i) => i + 1).map(week =>
            fetchNCAAFScoreboard({ seasontype: 2, week, season: priorSeason, persist: false }).catch(() => [])
        )
    );

    const games = weeks.flat()
        .filter(g => g && g.isFinal)
        .map(g => ({
            home:      g.homeTeam.abbr,
            away:      g.awayTeam.abbr,
            homeScore: g.homeTeam.score,
            awayScore: g.awayTeam.score,
            date:      g.date,
        }));

    ApiCache.set(cacheKey, games, ApiCache.TTL.DAILY);
    return games;
}

// Builds { abbr: {name, logo, color, record, onClick} } from the full FBS
// standings tree (~130 teams across ~12 conferences) -- the roster this
// feeds _prShow('ncaaf') needs, since a week-by-week game loop alone won't
// include a team on a bye. navigateTo('ncaaf-team-{id}') keys on ESPN's
// numeric team id, not abbr (see showNCAAFTeam's dispatch above).
async function fetchNCAAFPowerTeamMeta() {
    const confs = await fetchNCAAFStandings(NCAAF_SEASON);
    const meta = {};
    confs.forEach(c => c.teams.forEach(t => {
        if (!t.abbr) return;
        meta[t.abbr] = {
            name: t.name,
            logo: t.logo,
            color: null,
            record: (t.wins != null && t.losses != null) ? `${t.wins}-${t.losses}` : (t.overall || ''),
            onClick: t.id ? `navigateTo('ncaaf-team-${t.id}')` : '',
        };
    }));
    return meta;
}

// D-130: raw situation + team-id pair for the live game viewer's field
// graphic (js/ncaafLiveGame.js), mirroring js/nfl.js's fetchNFLLiveSituation
// exactly — including bypassing espnNCAAFFetch's ApiCache layer with a plain
// fetch(). This polls every 20s while a game is live; ApiCache.TTL.SHORT is
// 5 minutes, so going through the cached helper would re-serve the same
// stale situation for 5 minutes at a time instead of tracking the live play.
// Deliberately separate from fetchNCAAFScoreboard's own `situation` field
// above (D-129) — that one is a synthesized display string for the
// home-hero's plain-text line; the field viewer needs the raw numeric
// down/yardLine/distance/possession fields to draw the actual graphic.
async function fetchNCAAFLiveSituation(eventId) {
    // D-135: same groups=80 fix as fetchNCAAFScoreboard -- without it this call
    // was subject to the same ~25-event ranked-leaning cap, meaning a live game
    // between two unranked teams could fail to be found in `events` at all,
    // silently returning null and leaving the field viewer with no situation
    // data. UAPB@MIZ (this session's whole test game) happened to include a
    // ranked team (#25 MIZ) so it always appeared regardless -- an unranked-
    // vs-unranked live game would have been the one this bug actually broke,
    // and wasn't available to test against tonight.
    const r = await _espnFetch('/api/ncaaf?path=/scoreboard&groups=80');
    if (!r.ok) return null;
    const data = await r.json();
    const ev = (data.events || []).find(e => e.id === eventId);
    const comp = ev?.competitions?.[0];
    if (!comp) return null;
    const home = comp.competitors?.find(c => c.homeAway === 'home');
    const away = comp.competitors?.find(c => c.homeAway === 'away');
    return {
        situation:  comp.situation || null,
        homeTeamId: home?.team?.id || null,
        awayTeamId: away?.team?.id || null,
    };
}

function _ncaafOffseasonState() {
    // 2026-09-07 emoji removal: the fallback below is effectively unreachable
    // (nfl.js, which defines _NFL_OFFSEASON_GLYPH, always loads before this
    // file per the script chain) but was still real emoji-containing code --
    // fixed to the shared icon system rather than left as dead-but-present.
    const glyph = (typeof _NFL_OFFSEASON_GLYPH === 'string') ? _NFL_OFFSEASON_GLYPH
        : `<div class="nfl-offseason-glyph" aria-hidden="true">${_iconSvg('football', 44)}</div>`;
    return `<div class="nfl-offseason">
        ${glyph}
        <h2 class="nfl-offseason-title">College football is in the offseason</h2>
        <p class="nfl-offseason-text">Live scores, conference standings, teams and the AP/CFP polls populate here when the ${NCAAF_SEASON} season kicks off in late August.</p>
        <div class="nfl-offseason-actions">
            <button class="nfl-offseason-btn" onclick="switchSport('mlb')">MLB is live now</button>
            <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="navigateTo('home')">Back to home</button>
        </div>
    </div>`;
}

// ── Scores week/season navigator (2026-08-30, mirrors nfl.js's
// _renderNFLScoresNav) — the zero-param /scoreboard call only ever returns
// whatever narrow "current week" window ESPN feels like, with no way to
// browse a different one. CFB's own calendar shape is NOT the same as NFL's
// though (live-confirmed 2026-08-30 against ESPN's leagues[0].calendar):
// regular season is 15 numbered weeks, but postseason is two NAMED groups —
// "Bowls" (value=1) and "CFP" (value=999) — not sequential week numbers, so
// postseason gets its own two-pill row instead of a week-count range.
const _NCAAF_SEASONTYPES = [
    { type: 2, label: 'Regular Season', weeks: 15 },
    { type: 3, label: 'Postseason', postseasonGroups: [{ value: 1, label: 'Bowls' }, { value: 999, label: 'CFP' }] },
];
// null = ESPN's own "today" default; else { seasontype, week, season }.
let _ncaafScoresFilter = null;

function _renderNCAAFScoresNav() {
    const grid = document.getElementById('playersGrid');
    const main = document.querySelector('main');
    if (!grid || !main) return;
    document.getElementById('ncaafScoresNav')?.remove();

    const f = _ncaafScoresFilter;
    const activeType = f ? f.seasontype : 2;
    const season = f ? f.season : NCAAF_SEASON;
    const typeMeta = _NCAAF_SEASONTYPES.find(t => t.type === activeType) || _NCAAF_SEASONTYPES[0];

    const pillStyle = (active) => `padding:0.32rem 0.78rem;border-radius:var(--radius-full);
        border:1px solid ${active ? 'var(--accent)' : 'var(--border-default)'};
        background:${active ? 'var(--accent)' : 'transparent'};
        color:${active ? '#0b0b0d' : 'var(--text-secondary)'};
        font-weight:700;font-size:var(--text-xs);cursor:pointer;white-space:nowrap;flex-shrink:0`;

    const todayBtn = `<button data-ncaaf-stoday="1" style="${pillStyle(!f)}">Today</button>`;
    const typeBtns = _NCAAF_SEASONTYPES.map(t =>
        `<button data-ncaaf-stype="${t.type}" style="${pillStyle(!!f && t.type === activeType)}">${t.label}</button>`
    ).join('');

    const subPillStyle = (active) => `padding:0.3rem 0.66rem;border-radius:var(--radius-full);
        border:1px solid ${active ? 'var(--accent)' : 'var(--border-default)'};
        background:${active ? 'var(--accent)' : 'transparent'};
        color:${active ? '#0b0b0d' : 'var(--text-secondary)'};
        font-weight:600;font-size:var(--text-xs);cursor:pointer;white-space:nowrap;flex-shrink:0`;
    const subBtns = typeMeta.postseasonGroups
        ? typeMeta.postseasonGroups.map(g => `<button data-ncaaf-sweek="${g.value}" style="${subPillStyle(!!f && f.week === g.value)}">${g.label}</button>`).join('')
        : Array.from({ length: typeMeta.weeks }, (_, i) => i + 1)
            .map(w => `<button data-ncaaf-sweek="${w}" style="${subPillStyle(!!f && f.week === w)}">Wk ${w}</button>`).join('');

    const nav = document.createElement('div');
    nav.id = 'ncaafScoresNav';
    nav.style.cssText = 'display:flex;flex-direction:column;gap:0.5rem;padding:0 0.25rem 0.9rem';
    nav.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem">
            ${todayBtn}${typeBtns}
            <span style="margin-left:auto;font-size:var(--text-xs);color:var(--text-muted)">${season}</span>
        </div>
        <div class="nfl-week-scroll" style="display:flex;align-items:center;gap:0.35rem;overflow-x:auto;padding-bottom:2px">${subBtns}</div>
    `;
    main.insertBefore(nav, grid);

    nav.querySelector('[data-ncaaf-stoday]').onclick = () => { _ncaafScoresFilter = null; displayNCAAFScores(); };
    nav.querySelectorAll('[data-ncaaf-stype]').forEach(btn => {
        btn.onclick = () => {
            const type = parseInt(btn.dataset.ncaafStype, 10);
            const meta = _NCAAF_SEASONTYPES.find(t => t.type === type);
            const firstWeek = meta.postseasonGroups ? meta.postseasonGroups[0].value : 1;
            _ncaafScoresFilter = { seasontype: type, week: firstWeek, season: NCAAF_SEASON };
            displayNCAAFScores();
        };
    });
    nav.querySelectorAll('[data-ncaaf-sweek]').forEach(btn => {
        btn.onclick = () => {
            _ncaafScoresFilter = { seasontype: activeType, week: parseInt(btn.dataset.ncaafSweek, 10), season };
            displayNCAAFScores();
        };
    });
}

// D-104-style rework (2026-08-30): moved off the compact home-page
// `.home-game-card` markup onto the same `.game-card`/`.game-team`/
// `.game-matchup` component MLB/NFL's own Scores pages use — per-team click-
// through to the team page, inline W-L records, and a Game Flow quarter chart
// (all three fields live-confirmed present on the CFB scoreboard payload,
// 2026-08-30). No stat-leaders row: comp.leaders is confirmed absent for CFB,
// unlike NFL's feed — an honest gap, not a card that silently does less.
function _ncaafGameCard(g) {
    const hs = g.homeTeam.score, as = g.awayTeam.score;
    const hasScore = g.isFinal || g.isLive || hs > 0 || as > 0;

    let dateStr = '';
    if (g.date) {
        try { dateStr = new Date(g.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); } catch (_) {}
    }

    const teamBlock = (t, won, extraCls) => `
        <div class="game-team ${extraCls || ''} ${won ? 'game-team--winner' : ''}" ${t.id ? `onclick="event.stopPropagation(); navigateTo('ncaaf-team-${_escHtml(String(t.id))}')" role="button" tabindex="0"` : ''} aria-label="${_escHtml(t.name || t.abbr)}">
            <div class="game-team-logo" ${t.color ? `style="background:#${_escHtml(t.color)}cc"` : ''}>
                ${t.logo ? `<img class="game-logo-img" src="${_escHtml(t.logo)}" alt="${_escHtml(t.abbr)}" loading="lazy" data-remove-on-error>` : ''}
                <span class="game-logo-text">${_escHtml(t.abbr)}</span>
            </div>
            <div class="game-team-abbr">${t.rank ? `<span class="game-team-rank">#${t.rank}</span> ` : ''}${_escHtml(t.abbr)}</div>
            <div class="game-team-name" title="${_escHtml(t.name || '')}">${_escHtml(t.name || '')}</div>
            ${t.record ? `<div class="game-team-rec">${_escHtml(t.record)}</div>` : ''}
        </div>`;

    const homeLS = g.linescores?.home || [];
    const awayLS = g.linescores?.away || [];
    const numPeriods = Math.max(homeLS.length, awayLS.length);
    let flowHtml = '';
    if (numPeriods > 0 && (g.isFinal || g.isLive)) {
        const hexPair = t => t.color ? { primary: `#${t.color}`, secondary: t.altColor ? `#${t.altColor}` : null } : null;
        const pair = _matchupTeamColors(hexPair(g.awayTeam), hexPair(g.homeTeam));
        const homeColor = pair.home || 'var(--text-secondary)';
        const awayColor = pair.away || 'var(--text-muted)';
        const maxVal = Math.max(1, ...homeLS, ...awayLS);
        const periodLabel = (i) => i < 4 ? `Q${i + 1}` : (numPeriods - i <= 1 ? 'OT' : `OT${i - 3}`);
        const bars = Array.from({ length: numPeriods }, (_, i) => {
            const hv = Number(homeLS[i]) || 0, av = Number(awayLS[i]) || 0;
            const hh = Math.max(3, Math.round((hv / maxVal) * 40));
            const ah = Math.max(3, Math.round((av / maxVal) * 40));
            return `
            <div class="game-flow-q">
                <div class="game-flow-bars">
                    <div class="game-flow-bar" style="height:${hh}px;background:${homeColor}" title="${_escHtml(g.homeTeam.abbr)} ${periodLabel(i)}: ${hv}"></div>
                    <div class="game-flow-bar" style="height:${ah}px;background:${awayColor}" title="${_escHtml(g.awayTeam.abbr)} ${periodLabel(i)}: ${av}"></div>
                </div>
                <span class="game-flow-q-label">${periodLabel(i)}</span>
            </div>`;
        }).join('');
        flowHtml = `
        <div class="game-flow">
            <div class="game-flow-label">Game Flow · Points by Quarter</div>
            <div class="game-flow-chart">${bars}</div>
            <div class="game-flow-legend">
                <span><i style="background:${homeColor}"></i>${_escHtml(g.homeTeam.abbr)}</span>
                <span><i style="background:${awayColor}"></i>${_escHtml(g.awayTeam.abbr)}</span>
            </div>
        </div>`;
    }

    const ghostHtml = g.homeTeam.color
        ? `<div class="game-card-ghost-logo" style="background:transparent"></div>`
        : '';

    return `<div class="game-card${g.isLive ? ' game-card--live' : ''}" style="cursor:pointer" onclick="navigateTo('ncaaf-game-${_escHtml(String(g.id))}')">
        ${ghostHtml}
        <div class="game-card-header">
            <span class="game-date">${_escHtml(dateStr)}${g.broadcast ? ` · ${_escHtml(g.broadcast)}` : ''}</span>
            ${GameKit.statePill(g.isLive ? 'live' : g.isFinal ? 'final' : 'sched', _cardStatusLabel(g))}
        </div>
        <div class="game-matchup">
            ${teamBlock(g.awayTeam, g.awayTeam.winner)}
            <div class="game-scores">
                <span class="game-score ${g.awayTeam.winner ? 'game-score--win' : hasScore && !g.awayTeam.winner ? 'game-score--loss' : ''}">${hasScore ? as : '—'}</span>
                <span class="game-scores-sep">:</span>
                <span class="game-score ${g.homeTeam.winner ? 'game-score--win' : hasScore && !g.homeTeam.winner ? 'game-score--loss' : ''}">${hasScore ? hs : '—'}</span>
            </div>
            ${teamBlock(g.homeTeam, g.homeTeam.winner, 'game-team--home')}
        </div>
        ${typeof Scorebug !== 'undefined' ? Scorebug.wpRow(Scorebug.normalizeNCAAFGame(g)) : ''}
        ${flowHtml}
    </div>`;
}

async function displayNCAAFScores(opts = {}) {
    const grid = document.getElementById('playersGrid');
    const main = document.querySelector('main');
    if (!grid || !main) return;
    if (window.setBreadcrumb) setBreadcrumb('ncaaf-scores', null);

    _renderNCAAFScoresNav();

    grid.className = 'games-grid';
    grid.innerHTML = Array.from({ length: 6 }, () => `<div class="skeleton-card" style="min-height:200px"></div>`).join('');

    try {
        const games = await fetchNCAAFScoreboard({ ...(_ncaafScoresFilter || {}), fresh: !!opts.fresh });
        AppState.ncaafGames = games;

        if (!games.length) {
            grid.className = '';
            // The offseason full-page state only applies to the real "Today"
            // default — a user who explicitly browsed to a past/future week
            // that happens to have no games (or hasn't been scheduled yet)
            // shouldn't be told the whole sport is dormant.
            grid.innerHTML = (!_ncaafScoresFilter && _ncaafIsOffseason())
                ? _ncaafOffseasonState()
                : `<div class="nfl-offseason" style="grid-column:1/-1"><p class="nfl-offseason-text">No games in this window — try a different week.</p></div>`;
            if (!_ncaafScoresFilter && typeof updateNCAAFTicker === 'function') updateNCAAFTicker(games);
            return;
        }

        const liveCount = games.filter(g => g.isLive).length;
        const liveHead = liveCount
            ? `<div class="nfl-gameday-head" style="grid-column:1/-1">${GameKit.statePill('live', 'Live now')} ${liveCount} game${liveCount > 1 ? 's' : ''} in progress</div>`
            : '';
        const rank = (game) => game.isLive ? 0 : (!game.isFinal ? 1 : 2);
        const ordered = games.slice().sort((a, b) => rank(a) - rank(b));
        grid.innerHTML = liveHead + ordered.map(_ncaafGameCard).join('');

        // Only the real "Today" default feeds the site-wide ticker — browsing a
        // past/future week shouldn't push those scores into the header ticker
        // (mirrors nfl.js's loadNFLGames).
        if (!_ncaafScoresFilter && typeof updateNCAAFTicker === 'function') updateNCAAFTicker(games);
    } catch (err) {
        Logger.warn('NCAAF scoreboard failed', err, 'NCAAF');
        grid.className = '';
        grid.innerHTML = `<div class="nfl-offseason" style="grid-column:1/-1"><p class="nfl-offseason-text">Couldn't load college scores. <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="displayNCAAFScores()">Retry</button></p></div>`;
    }
}

// Same fixed ET-offset convention _kickoffLabel (scorebug.js) and NFL's own
// _nflIsGameToday (js/nfl.js) already use -- reused here for the identical
// bug this fixes (see below), just for CFB's own scoreboard shape.
function _ncaafIsGameToday(g) {
    if (!g.date) return false;
    const etKey = d => { const t = new Date(new Date(d).getTime() - 4 * 3600 * 1000); return `${t.getUTCFullYear()}-${t.getUTCMonth()}-${t.getUTCDate()}`; };
    return etKey(g.date) === etKey(new Date());
}

function updateNCAAFTicker(games) {
    const ticker = document.getElementById('scoreTicker');
    if (!ticker) return;
    // Found live 2026-09-09, same bug class as NFL's identical fix earlier
    // this session (js/nfl.js's updateNFLTicker): this only ever counted
    // already-live/final/scored games, so ANY day without a game already
    // under way -- which for CFB (Thu-Sat games, not daily) is most of every
    // week, all season -- fell through to a single hardcoded "season runs
    // late Aug-Jan" message. That's not just misleading on a random
    // Wednesday mid-season, it's flatly wrong: confirmed live against the
    // real NCAAF landing page, showing "SEASON UNDERWAY" and a real week of
    // upcoming games in the very same page load. A pregame game now counts
    // once its kickoff is actually today; unlike NFL, this file already had
    // _ncaafIsOffseason() sitting unused for exactly this distinction, so
    // the idle message now also tells a true offseason gap (no CFB games of
    // any kind) apart from a genuine in-season day with nothing live yet.
    const scored = (games || []).filter(g => g.isFinal || g.isLive || g.homeTeam.score > 0 || g.awayTeam.score > 0 || _ncaafIsGameToday(g));
    if (!scored.length) {
        ticker.classList.add('ticker--idle');
        const idleMsg = (typeof _ncaafIsOffseason === 'function' && _ncaafIsOffseason())
            ? 'No college scores — season runs late Aug–Jan'
            : 'No college football games today — check back soon';
        ticker.innerHTML = `<div class="ticker__item">${idleMsg}</div>`;
        return;
    }
    const items = scored
        .map(g => Scorebug.renderTickerItem(Scorebug.normalizeNCAAFGame(g)))
        .join('');
    Scorebug.fillTicker(ticker, items, ['ncaaf']);
}

function _renderNCAAFView(view) {
    if (window.StatsCharts && StatsCharts.destroyAll) StatsCharts.destroyAll();
    if (view.startsWith('ncaaf-player-')) { showNCAAFPlayer(view.slice('ncaaf-player-'.length)); return; }
    if (view.startsWith('ncaaf-team-')) { showNCAAFTeam(view.slice('ncaaf-team-'.length)); return; }
    if (view.startsWith('ncaaf-game-')) { if (typeof showNCAAFGame === 'function') showNCAAFGame(view.slice('ncaaf-game-'.length)); return; }
    if (window.setBreadcrumb) setBreadcrumb(view, null);
    switch (view) {
        case 'ncaaf-standings':      displayNCAAFStandings();          break;
        case 'ncaaf-teams':          displayNCAAFTeams();              break;
        case 'ncaaf-rankings':       displayNCAAFRankings();           break;
        case 'ncaaf-playoff':        displayNCAAFPlayoff();            break;
        case 'ncaaf-leaders':        displayNCAAFLeaders();            break;
        case 'ncaaf-powerrankings':  if (typeof _prShow === 'function') _prShow('ncaaf'); break;
        case 'ncaaf-scores':
        default:                displayNCAAFScores();
    }
}

// ── Season model for standings/rankings (last completed season) ──
// July 2026 → 2025; in-season (Aug–Dec) → current year; Jan → prior year's season.
const NCAAF_LAST_SEASON = (_ncaafNow.getMonth() + 1 >= 8) ? _ncaafNow.getFullYear() : _ncaafNow.getFullYear() - 1;
const _ncaaf = { season: NCAAF_LAST_SEASON, poll: 0 };

// ── Rankings (AP / Coaches / CFP polls) ───────────────────────
async function fetchNCAAFRankings() {
    const data = await espnNCAAFFetch('/rankings', {}, ApiCache.TTL.LONG);
    // FBS product: keep AP / Coaches (FBS) / Playoff Committee; drop FCS + Div II/III polls.
    const _fbsPoll = (n) => !!n && !/\bFCS\b|Div(ision)?\s*(II|III)\b/i.test(n);
    return (data.rankings || []).filter(r => _fbsPoll(r.shortName || r.name)).map(r => ({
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
                id: String(t.id || ''),
                abbr: t.abbreviation || '',
                logo: (t.logos && t.logos[0] && t.logos[0].href) || t.logo || '',
            };
        }),
    })).filter(p => p.ranks.length);
}

async function displayNCAAFRankings() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'standings-container';
    grid.innerHTML = `<div class="standings-tabs" id="ncaafPollTabs"></div>
        <div id="ncaafRankBody"><div class="skeleton-line" style="height:340px;border-radius:var(--radius)"></div></div>`;
    let polls;
    try { polls = await fetchNCAAFRankings(); }
    catch (err) {
        Logger.warn('NCAAF rankings failed', err, 'NCAAF');
        document.getElementById('ncaafRankBody').innerHTML = _ncaafErr('Couldn\'t load the polls.', 'displayNCAAFRankings');
        return;
    }
    if (!polls.length) {
        grid.innerHTML = `<div class="standings-container">${_ncaafOffseasonState()}</div>`;
        return;
    }
    if (_ncaaf.poll >= polls.length) _ncaaf.poll = 0;
    const tabs = document.getElementById('ncaafPollTabs');
    tabs.innerHTML = polls.map((p, i) =>
        `<button class="standings-tab${i === _ncaaf.poll ? ' active' : ''}" data-poll="${i}">${_escHtml(p.name)}</button>`).join('');
    tabs.querySelectorAll('.standings-tab').forEach(b => b.addEventListener('click', () => {
        _ncaaf.poll = parseInt(b.dataset.poll, 10); displayNCAAFRankings();
    }));
    const p = polls[_ncaaf.poll];
    const committee = /committee|\bCFP\b/i.test(p.name);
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
            ${committee ? `<td class="standings-num" data-cfp-team="${_escHtml(rk.id)}"></td>` : ''}
        </tr>`;
    }).join('');
    document.getElementById('ncaafRankBody').innerHTML = `
        ${committee ? `<p class="cfp-rank-link"><button class="nfl-offseason-btn nfl-offseason-btn--ghost" data-view="ncaaf-playoff" onclick="navigateTo('ncaaf-playoff')">See the playoff bracket</button></p>` : ''}
        <div class="standings-table-wrap">
            <table class="standings-table gk-std">
                <thead><tr><th class="standings-th-rank">#</th><th class="standings-th-team">Team</th><th>Record</th><th>Move</th>${committee ? '<th title="Where the 2026 playoff rules put this team">Playoff</th>' : ''}</tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>
        <p class="standings-legend">${_escHtml(p.name)}${p.occurrence ? ' · ' + _escHtml(p.occurrence) : ''}. Source: ESPN. ▲/▼ = movement vs the previous poll.${committee ? ' Playoff = where the selection rules put each team if the field came from this ranking.' : ''}</p>
        <div id="ncaafRankedGames"></div>`;
    if (committee) _cfpFillRankChips();
    if (typeof _rankedGamesMount === 'function') _rankedGamesMount(document.getElementById('ncaafRankedGames'), fetchNCAAFSeasonGames);
}

// ── College Football Playoff (rules in js/cfpBracket.js) ───────
// Season label follows NCAAF_LAST_SEASON: January games belong to the prior
// year's season, which is also the `dates` value ESPN's postseason expects.
async function _cfpTitleGames(season, calendar) {
    const reg = (calendar || []).find(c => String(c.value) === '2');
    const weeks = ((reg && reg.entries) || []).map(e => e.value).slice(-2).reverse();
    for (const week of weeks) {
        const raw = await espnNCAAFFetch('/scoreboard', { groups: 80, seasontype: 2, week, dates: season }, ApiCache.TTL.MEDIUM, { persist: false });
        const games = CFP.parseGames(raw).filter(CFP.isTitleGame);
        if (games.length) return games;
    }
    return [];
}

async function loadNCAAFPlayoffData({ fresh = false } = {}) {
    const season = NCAAF_LAST_SEASON;
    const [rankRaw, gamesRaw] = await Promise.all([
        espnNCAAFFetch('/rankings', {}, ApiCache.TTL.SHORT, { fresh }).catch(() => null),
        espnNCAAFFetch('/scoreboard', { groups: 80, seasontype: 3, week: 999, dates: season }, ApiCache.TTL.SHORT, { fresh }),
    ]);
    const calendar = gamesRaw && gamesRaw.leagues && gamesRaw.leagues[0] && gamesRaw.leagues[0].calendar;
    const titles = await _cfpTitleGames(season, calendar).catch(() => []);
    const format = CFP.FORMATS[season] || null;
    const games = CFP.parseGames(gamesRaw);
    const ranking = CFP.parseRanking(rankRaw);
    const champs = CFP.champions(titles);
    const proj = format ? CFP.project(ranking, champs, format) : null;
    return { season, format, games, ranking, champs, proj, live: CFP.hasField(games) };
}

async function _cfpFillRankChips() {
    let d;
    try { d = await loadNCAAFPlayoffData(); } catch { return; }
    if (!d.proj || d.live) return;
    const seedOf = new Map(d.proj.field.filter(e => e.team).map(e => [e.team.id, e]));
    document.querySelectorAll('[data-cfp-team]').forEach(td => {
        const e = seedOf.get(td.dataset.cfpTeam);
        td.innerHTML = e
            ? `<span class="cfp-chip cfp-chip--${e.bye ? 'bye' : 'in'}" title="${_escHtml(e.reason)}">${e.bye ? 'Bye' : 'In'} · ${e.seed}</span>`
            : '<span class="cfp-chip cfp-chip--out">Out</span>';
    });
}

// View state: the loaded data, season stats (filled in after first paint),
// the round tab shown on narrow screens and the game picked for the matchup card.
const _cfpUI = { d: null, stats: null, statsErr: false, round: 'r1', pick: null };

function _cfpWhen(iso) {
    const d = new Date(iso || NaN);
    if (isNaN(d)) return '';
    const day = d.toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
    return `${day} · ${time} ET`;
}

function _cfpRange(r) {
    if (!r) return '';
    const f = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
    const a = f(r.from), b = f(r.to);
    return a === b ? a : `${a} – ${b}`;
}

const _CFP_ROUNDS = [['r1', 'First round'], ['qf', 'Quarters'], ['sf', 'Semis'], ['final', 'Final']];

function _cfpSlots(b) {
    return [
        ...b.r1.map((s, i) => [`r1-${i}`, s]), ...b.qf.map((s, i) => [`qf-${i}`, s]),
        ...b.sf.map((s, i) => [`sf-${i}`, s]), ['final-0', b.final],
    ];
}

function _cfpSlot(b, key) {
    const hit = _cfpSlots(b).find(([k]) => k === key);
    return hit ? hit[1] : null;
}

function _cfpDefaultPick(b) {
    const slots = _cfpSlots(b);
    const live = slots.find(([, s]) => s.state === 'in');
    if (live) return live[0];
    const next = slots.find(([, s]) => s.state === 'pre' && s.teams.every(t => !t.tbd));
    return next ? next[0] : 'r1-0';
}

function _cfpTeamRow(t, slot, wide) {
    if (!t || t.tbd) {
        return `<div class="cfp-team cfp-team--tbd"><span class="cfp-seed">${t && t.seed ? t.seed : ''}</span><span class="cfp-name">${_escHtml(wide ? ((t && t.label) || 'TBD') : 'TBD')}</span></div>`;
    }
    const won = slot.winner && slot.winner.id === t.id;
    const lost = slot.winner && !won;
    const right = slot.state !== 'pre' && t.score != null
        ? `<span class="cfp-score">${t.score}</span>`
        : `<span class="cfp-rec">${_escHtml(_cfpRec(t))}</span>`;
    return `<div class="cfp-team${won ? ' cfp-team--won' : ''}${lost ? ' cfp-team--lost' : ''}"${t.color ? ` style="--tc:#${_escHtml(t.color)}"` : ''}>
        <span class="cfp-seed">${t.seed || ''}</span>
        ${t.logo ? `<img class="cfp-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : '<span class="cfp-logo"></span>'}
        <span class="cfp-name" title="${_escHtml(t.name || t.abbr)}">${_escHtml(wide ? (t.name || t.abbr) : (t.abbr || t.name))}</span>${right}
    </div>`;
}

function _cfpStatus(slot) {
    if (slot.state === 'in') return `<span class="cfp-live">LIVE</span> ${_escHtml(slot.detail)}`;
    if (slot.state === 'post') return _escHtml(slot.detail || 'Final');
    return _escHtml(_cfpWhen(slot.date));
}

function _cfpCard(key, slot, wide) {
    const where = slot.bowl || slot.venue || (key.startsWith('r1') && slot.teams[0] && !slot.teams[0].tbd ? `At ${slot.teams[0].name || slot.teams[0].abbr}` : '');
    const status = _cfpStatus(slot);
    return `<button type="button" class="cfp-game${_cfpUI.pick === key ? ' cfp-game--picked' : ''}" data-cfp-pick="${key}" title="${_escHtml(where)}" aria-pressed="${_cfpUI.pick === key}">
        ${wide && where ? `<span class="cfp-game-where">${_escHtml(where)}</span>` : ''}
        ${slot.teams.map(t => _cfpTeamRow(t, slot, wide)).join('')}
        <span class="cfp-game-status">${status || '&nbsp;'}</span>
    </button>`;
}

// Desktop tree: the 1/4 half left to right, the 2/3 half right to left, the
// title game in the middle. Connector lines are CSS pseudo-elements keyed to
// these cell classes (css/components.css, CFP section).
function _cfpTreeHtml(b) {
    const cell = (key, slot, col, cls) => `<div class="cfp-cell ${cls}" style="grid-column:${col}">${_cfpCard(key, slot, false)}</div>`;
    const head = (label, range, col) => `<div class="cfp-tree-head" style="grid-column:${col}">${label}${range ? `<span>${_escHtml(range)}</span>` : ''}</div>`;
    const d = b.dates;
    return `<div class="cfp-tree" role="group" aria-label="Playoff bracket">
        ${head('First round', _cfpRange(d.r1), 1)}${head('Quarterfinals', _cfpRange(d.qf), 2)}${head('Semifinals', _cfpRange(d.sf), 3)}
        ${head('Championship', _cfpRange(d.final), 4)}${head('Semifinals', '', 5)}${head('Quarterfinals', '', 6)}${head('First round', '', 7)}
        ${cell('r1-0', b.r1[0], 1, 'cfp-r1 cfp-l cfp-top')}${cell('r1-1', b.r1[1], 1, 'cfp-r1 cfp-l cfp-bot')}
        ${cell('qf-0', b.qf[0], 2, 'cfp-qf cfp-l cfp-top')}${cell('qf-1', b.qf[1], 2, 'cfp-qf cfp-l cfp-bot')}
        ${cell('sf-0', b.sf[0], 3, 'cfp-sf cfp-l cfp-span')}
        ${cell('final-0', b.final, 4, 'cfp-fin cfp-span')}
        ${cell('sf-1', b.sf[1], 5, 'cfp-sf cfp-r cfp-span')}
        ${cell('qf-2', b.qf[2], 6, 'cfp-qf cfp-r cfp-top')}${cell('qf-3', b.qf[3], 6, 'cfp-qf cfp-r cfp-bot')}
        ${cell('r1-2', b.r1[2], 7, 'cfp-r1 cfp-r cfp-top')}${cell('r1-3', b.r1[3], 7, 'cfp-r1 cfp-r cfp-bot')}
    </div>`;
}

// Narrow screens: one round at a time.
function _cfpRoundsHtml(b) {
    const tabs = _CFP_ROUNDS.map(([r, label]) =>
        `<button type="button" class="standings-tab${_cfpUI.round === r ? ' active' : ''}" data-cfp-round="${r}">${label}</button>`).join('');
    const list = _cfpSlots(b).filter(([k]) => k.startsWith(_cfpUI.round + '-')).map(([k, s]) => _cfpCard(k, s, true)).join('');
    const range = _cfpRange(b.dates[_cfpUI.round]);
    return `<div class="cfp-rounds"><div class="standings-tabs cfp-round-tabs">${tabs}</div>
        ${range ? `<p class="cfp-round-dates">${_escHtml(range)}</p>` : ''}<div class="cfp-round-list">${list}</div></div>`;
}

// Season results are current; the committee ranking's record can predate
// the conference title games.
function _cfpRec(t) {
    const s = t && _cfpUI.stats ? _cfpUI.stats[t.abbr] : null;
    return (s && s.record) || (t && t.record) || '';
}

function _cfpStatOf(team, key) {
    const s = team && !team.tbd && _cfpUI.stats ? _cfpUI.stats[team.abbr] : null;
    if (!s) return null;
    if (key === 'vsRankedPct') { const n = s.vsRanked.w + s.vsRanked.l; return n ? s.vsRanked.w / n : null; }
    return s[key];
}

// Scale for a stat across the 12 playoff teams, so a bar means the same thing
// in every matchup. Lower-is-better stats are inverted.
function _cfpScale(teams, key, lowerBetter) {
    const vals = teams.map(t => _cfpStatOf(t, key)).filter(v => v != null);
    if (!vals.length) return () => null;
    const lo = Math.min(...vals), hi = Math.max(...vals);
    return (v) => {
        if (v == null) return null;
        const f = hi === lo ? 1 : (v - lo) / (hi - lo);
        return 12 + 88 * (lowerBetter ? 1 - f : f);
    };
}

const _CFP_STATS = [
    { key: 'ppg', label: 'Points per game', fmt: v => v.toFixed(1) },
    { key: 'oppg', label: 'Points allowed per game', fmt: v => v.toFixed(1), lower: true },
    { key: 'margin', label: 'Scoring margin per game', fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) },
    { key: 'rating', label: 'SportStrata rating', fmt: v => (v > 0 ? '+' : '') + v.toFixed(1), ours: true },
    { key: 'sosRank', label: 'Schedule strength', fmt: v => `No. ${v}`, lower: true, ours: true },
    { key: 'vsRankedPct', label: 'Record vs ranked teams', fmt: (v, t) => { const r = _cfpUI.stats[t.abbr].vsRanked; return `${r.w}-${r.l}`; } },
];

function _cfpFieldTeams() {
    const d = _cfpUI.d;
    return d && d.proj ? d.proj.field.filter(e => e.team).map(e => e.team) : [];
}

function _cfpMatchupHtml(b) {
    const slot = _cfpSlot(b, _cfpUI.pick);
    if (!slot) return '';
    const [ta, tb] = slot.teams;
    const known = [ta, tb].filter(t => t && !t.tbd);
    const rankOf = (t) => { const r = _cfpUI.d.ranking && _cfpUI.d.ranking.teams.find(x => x.id === t.id); return r ? r.rank : null; };
    const side = (t, align) => {
        if (!t || t.tbd) return `<div class="cfp-mu-team cfp-mu-team--${align} cfp-mu-team--tbd"><span class="cfp-mu-name">${_escHtml((t && t.label) || 'To be decided')}</span></div>`;
        const rk = rankOf(t);
        return `<div class="cfp-mu-team cfp-mu-team--${align}">
            ${t.logo ? `<img class="cfp-mu-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : ''}
            <div><span class="cfp-mu-name">${_escHtml(t.name || t.abbr)}</span>
            <span class="cfp-mu-meta">${t.seed ? `Seed ${t.seed}` : ''}${_cfpRec(t) ? ` · ${_escHtml(_cfpRec(t))}` : ''}${rk ? ` · Committee No. ${rk}` : ''}</span></div>
        </div>`;
    };
    const colors = (t) => t && t.color ? { primary: '#' + t.color, secondary: t.alt ? '#' + t.alt : null } : null;
    const pair = typeof _matchupTeamColors === 'function' ? _matchupTeamColors(colors(ta), colors(tb)) : {};
    const ca = pair.away || 'var(--accent)', cb = pair.home || 'var(--text-secondary)';

    let body;
    if (_cfpUI.statsErr) body = '<p class="cfp-mu-note">Season stats couldn\'t load right now.</p>';
    else if (!_cfpUI.stats) body = '<div class="skeleton-line" style="height:160px;border-radius:var(--radius)"></div><p class="cfp-mu-note">Loading season stats…</p>';
    else {
        const field = _cfpFieldTeams();
        body = _CFP_STATS.map(st => {
            const scale = _cfpScale(field.length ? field : known, st.key, st.lower);
            const va = _cfpStatOf(ta, st.key), vb = _cfpStatOf(tb, st.key);
            const lead = va != null && vb != null && va !== vb ? ((st.lower ? va < vb : va > vb) ? 'a' : 'b') : null;
            const val = (v, t, who) => v == null ? '<span class="cfp-mu-val">—</span>' : `<span class="cfp-mu-val${lead === who ? ' cfp-mu-val--lead' : ''}">${_escHtml(st.fmt(v, t))}</span>`;
            const bar = (v, c, dir) => { const w = scale(v); return `<span class="cfp-mu-track cfp-mu-track--${dir}">${w == null ? '' : `<span class="cfp-mu-bar" style="width:${w.toFixed(0)}%;background:${c}"></span>`}</span>`; };
            return `<div class="cfp-mu-row">${val(va, ta, 'a')}${bar(va, ca, 'l')}<span class="cfp-mu-label">${st.label}${st.ours ? ' <abbr title="SportStrata\'s own number; see the note below">*</abbr>' : ''}</span>${bar(vb, cb, 'r')}${val(vb, tb, 'b')}</div>`;
        }).join('');
    }
    const n = _cfpUI.stats ? _cfpUI.stats.ranked : 0;
    const center = slot.gameId && known.length ? `<button type="button" class="nfl-offseason-btn nfl-offseason-btn--ghost" data-cfp-game="${_escHtml(slot.gameId)}">Game Center</button>` : '';
    return `<section class="cfp-matchup" aria-live="polite">
        <div class="cfp-mu-head">${side(ta, 'a')}<span class="cfp-mu-vs">${_escHtml(slot.bowl || (_cfpUI.pick === 'final-0' ? 'Championship' : 'vs'))}<small>${_cfpStatus(slot)}</small></span>${side(tb, 'b')}</div>
        <div class="cfp-mu-body">${body}</div>
        <div class="cfp-mu-foot"><p class="cfp-mu-note">Regular-season games including conference title games. Bars compare against all 12 playoff teams. * SportStrata rating: opponent-adjusted scoring margin, the same model as Power Rankings. Schedule strength: average rating of FBS opponents played, ranked of ${n} FBS teams. Ranked = ranked at kickoff. Source: ESPN results.</p>${center}</div>
    </section>`;
}

function _cfpMove(t) {
    if (!t || t.previous == null) return '';
    if (t.previous === 0 || t.previous > 25) return '<span class="standings-streak--win">NEW</span>';
    if (t.previous > t.rank) return `<span class="standings-streak--win">▲${t.previous - t.rank}</span>`;
    if (t.previous < t.rank) return `<span class="standings-streak--loss">▼${t.rank - t.previous}</span>`;
    return '';
}

function _cfpFieldHtml(proj) {
    const field = proj.field.filter(e => e.team).map(e => e.team);
    const margins = field.map(t => _cfpStatOf(t, 'margin')).filter(v => v != null);
    const mMax = margins.length ? Math.max(...margins.map(Math.abs)) : 1;
    const s = (t) => (_cfpUI.stats && t ? _cfpUI.stats[t.abbr] : null);
    const rows = proj.field.map(e => {
        const t = e.team, st = s(t);
        const m = st && st.margin != null ? st.margin : null;
        const mBar = m == null ? '—' : `<span class="cfp-mbar"><span class="cfp-mbar-fill${m < 0 ? ' cfp-mbar-fill--neg' : ''}" style="width:${Math.max(4, Math.abs(m) / mMax * 100).toFixed(0)}%"></span><span class="cfp-mbar-val">${m > 0 ? '+' : ''}${m.toFixed(1)}</span></span>`;
        const small = st ? `Rating ${st.rating > 0 ? '+' : ''}${st.rating.toFixed(1)} · Schedule No. ${st.sosRank ?? '—'} · ${st.vsRanked.w}-${st.vsRanked.l} vs ranked` : '';
        return `<tr class="standings-row">
            <td class="standings-rank-cell"><span class="standings-rank">${e.seed}</span></td>
            <td class="standings-team-cell">
                ${t && t.logo ? `<img class="standings-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : ''}
                <span class="standings-team-name">${t ? _escHtml(t.name || t.abbr) : '<em>To be decided</em>'}</span>
                ${e.bye ? '<span class="cfp-chip cfp-chip--bye">Bye</span>' : ''}
                <span class="cfp-why-line">${_escHtml(e.reason)}</span>
                ${small ? `<span class="cfp-why-sm">${_escHtml(small)}</span>` : ''}
            </td>
            <td class="standings-num cfp-col-wide">${t ? _escHtml((CFP.CONFS[t.confId] && CFP.CONFS[t.confId].name) || t.conf || '') : ''}</td>
            <td class="standings-num">${t ? _escHtml(_cfpRec(t)) : ''}</td>
            <td class="standings-num">${e.rank != null ? `${e.rank} ${_cfpMove(t)}` : '—'}</td>
            <td class="cfp-col-wide cfp-mcell">${mBar}</td>
            <td class="standings-num cfp-col-wide">${st ? `${st.rating > 0 ? '+' : ''}${st.rating.toFixed(1)}` : '—'}</td>
            <td class="standings-num cfp-col-wide">${st && st.sosRank ? st.sosRank : '—'}</td>
            <td class="standings-num cfp-col-wide">${st ? `${st.vsRanked.w}-${st.vsRanked.l}` : '—'}</td>
        </tr>`;
    }).join('');
    return `<h3 class="cfp-section-title">The field</h3>
        <div class="standings-table-wrap"><table class="standings-table gk-std cfp-field">
            <thead><tr><th class="standings-th-rank">Seed</th><th class="standings-th-team">Team · how they get in</th>
            <th class="cfp-col-wide">Conf</th><th>Record</th><th title="Committee ranking and movement since last week">Rank</th>
            <th class="cfp-col-wide cfp-th-margin" title="Average points scored minus allowed">Margin</th>
            <th class="cfp-col-wide" title="SportStrata opponent-adjusted rating">Rating</th>
            <th class="cfp-col-wide" title="Schedule strength rank among FBS teams (1 = hardest)">Sched.</th>
            <th class="cfp-col-wide" title="Record against teams ranked at kickoff">vs Ranked</th></tr></thead>
            <tbody>${rows}</tbody>
        </table></div>`;
}

// Committee ranks 9-16 around the line: who is in, who is out, who an
// automatic bid pushed out.
function _cfpBubbleHtml(d) {
    if (!d.proj || !d.ranking) return '';
    const fieldBy = new Map(d.proj.field.filter(e => e.team).map(e => [e.team.id, e]));
    const bumped = new Set(d.proj.bumped.map(x => x.team.id));
    const near = d.ranking.teams.filter(t => t.rank >= 9 && t.rank <= 16);
    const chip = (t) => {
        const e = fieldBy.get(t.id);
        const kind = e ? 'in' : bumped.has(t.id) ? 'bumped' : 'out';
        const label = e ? `In · seed ${e.seed}` : kind === 'bumped' ? 'Bumped by an auto bid' : 'Out';
        return `<li class="cfp-bub cfp-bub--${kind}"${t.color ? ` style="--tc:#${_escHtml(t.color)}"` : ''}>
            <span class="cfp-bub-rank">${t.rank}</span>
            ${t.logo ? `<img class="cfp-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : ''}
            <span class="cfp-bub-name">${_escHtml(t.abbr || t.name)}</span>
            <span class="cfp-bub-status">${label}</span>
        </li>`;
    };
    const items = [];
    near.forEach(t => { items.push(chip(t)); if (t.rank === 12) items.push('<li class="cfp-bub-cut" aria-hidden="true"><span>Top 12</span></li>'); });
    const below = d.proj.field.filter(e => e.rank == null || e.rank > 16);
    const belowText = below.map(e => e.team ? `${e.team.name} (${e.rank ? 'No. ' + e.rank : 'unranked'})` : 'the highest-ranked Group of Six team').join(', ');
    return `<h3 class="cfp-section-title">On the bubble</h3>
        <ol class="cfp-bubble">${items.join('')}</ol>
        <p class="cfp-mu-note">Committee ranks 9 to 16. ${belowText ? `Also in from below this window by automatic bid: ${_escHtml(belowText)}.` : ''}</p>`;
}

function _cfpRender() {
    const grid = document.getElementById('playersGrid');
    const d = _cfpUI.d;
    if (!grid || !d || AppState.currentView !== 'ncaaf-playoff') return;
    const b = CFP.bracket(d.proj ? d.proj.field : null, d.games, d.format || CFP.FORMATS[2026]);
    if (b.unplaced.length) Logger.warn('CFP games not placed', b.unplaced.map(g => g.id), 'NCAAF');
    if (!_cfpUI.pick || !_cfpSlot(b, _cfpUI.pick)) _cfpUI.pick = _cfpDefaultPick(b);

    const fieldIds = d.proj ? new Set(d.proj.field.filter(e => e.team).map(e => e.team.id)) : null;
    const bracketTeams = [...b.r1, ...b.qf].flatMap(s => s.teams).filter(t => !t.tbd);
    const showField = d.proj && (!d.live || bracketTeams.every(t => fieldIds.has(t.id)));
    const sub = d.live
        ? 'Seeds and matchups as ESPN lists them. Scores update while games are live.'
        : `The field the selection rules produce from the committee's ${_escHtml(d.proj.week)} ranking. The committee picks the real field, and this page switches to the official bracket once ESPN posts it.`;

    grid.className = 'standings-container cfp-page';
    grid.innerHTML = `
        <div class="cfp-head">
            <h2 class="cfp-title">College Football Playoff</h2>
            <span class="cfp-mode cfp-mode--${d.live ? 'official' : 'proj'}">${d.live ? 'Official bracket' : 'Projection'}</span>
        </div>
        <p class="cfp-sub">${sub}</p>
        ${!d.live && d.proj.pending.length ? d.proj.pending.map(n => `<p class="cfp-note">${_escHtml(n)}</p>`).join('') : ''}
        <div id="cfpBracket">${_cfpTreeHtml(b)}${_cfpRoundsHtml(b)}</div>
        <div id="cfpMatchup">${_cfpMatchupHtml(b)}</div>
        ${showField ? _cfpBubbleHtml(d) + _cfpFieldHtml(d.proj) : ''}
        <p class="cfp-legend">12 teams: the SEC, Big Ten, Big 12 and ACC champions, the highest-ranked Group of Six team, Notre Dame if it is ranked in the top 12, then at-large teams in committee order. Seeds follow the committee ranking; seeds 1-4 get first-round byes; automatic qualifiers ranked outside the top 12 are seeded last. No reseeding. Source: ESPN (committee ranking, conference title games, playoff schedule, season results).${freshnessHtml(fetchedAt('ncaaf/scoreboard'))}</p>`;

    grid.onclick = (ev) => {
        const pick = ev.target.closest('[data-cfp-pick]');
        if (pick) {
            _cfpUI.pick = pick.dataset.cfpPick;
            grid.querySelectorAll('[data-cfp-pick]').forEach(el => {
                const on = el.dataset.cfpPick === _cfpUI.pick;
                el.classList.toggle('cfp-game--picked', on);
                el.setAttribute('aria-pressed', String(on));
            });
            document.getElementById('cfpMatchup').innerHTML = _cfpMatchupHtml(b);
            return;
        }
        const round = ev.target.closest('[data-cfp-round]');
        if (round) {
            _cfpUI.round = round.dataset.cfpRound;
            const host = grid.querySelector('.cfp-rounds');
            if (host) host.outerHTML = _cfpRoundsHtml(b);
            return;
        }
        const game = ev.target.closest('[data-cfp-game]');
        if (game) navigateTo('ncaaf-game-' + game.dataset.cfpGame);
    };
}

// Season results → SportStrata ratings (the Power Rankings inputs, prior
// blend included, so both pages show the same rating) → per-team stats.
async function _cfpLoadStats() {
    const cfg = typeof _PWR_SPORTS !== 'undefined' ? _PWR_SPORTS.ncaaf : null;
    if (!cfg || typeof computeSRS !== 'function') throw new Error('power rankings not loaded');
    const [games, meta, priorRatings] = await Promise.all([
        cfg.fetchSeasonGames(), cfg.fetchTeamMeta(),
        (typeof _prComputePriorRatings === 'function' ? _prComputePriorRatings(cfg) : Promise.resolve(new Map())).catch(() => new Map()),
    ]);
    const ratings = computeSRS(games, Object.keys(meta), {
        marginCap: cfg.marginCap, homeAdvantage: cfg.homeAdvantage, recencyHalfLifeDays: cfg.recencyHalfLifeDays,
        priorRatings, priorWeight: cfg.priorWeight || 0,
    });
    // computeSRS also returns FCS opponents seen in the results; ranks and
    // schedule strength are FBS-only.
    const fbs = new Set(Object.keys(meta));
    return CFP.teamStats(games, ratings.filter(r => fbs.has(r.team)));
}

async function displayNCAAFPlayoff({ fresh = false } = {}) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    if (!fresh) {
        grid.className = 'standings-container';
        grid.innerHTML = `<div class="skeleton-line" style="height:420px;border-radius:var(--radius)"></div>`;
    }
    let d;
    try { d = await loadNCAAFPlayoffData({ fresh }); }
    catch (err) {
        Logger.warn('NCAAF playoff data failed', err, 'NCAAF');
        if (!fresh) grid.innerHTML = _ncaafErr('Couldn\'t load the playoff picture.', 'displayNCAAFPlayoff');
        return;
    }
    if (AppState.currentView !== 'ncaaf-playoff') return;
    if (!d.format && !d.live) {
        grid.innerHTML = `<div class="nfl-offseason"><p class="nfl-offseason-text">The ${_escHtml(String(d.season))} playoff format isn't loaded on SportStrata yet. The bracket appears here once ESPN posts the games.</p></div>`;
        return;
    }
    if (!d.live && !d.proj) { grid.innerHTML = _ncaafOffseasonState(); return; }

    _cfpUI.d = d;
    _cfpRender();
    if (_cfpUI.stats || _cfpUI.statsErr) return;
    try { _cfpUI.stats = await _cfpLoadStats(); }
    catch (err) { Logger.warn('CFP season stats failed', err, 'NCAAF'); _cfpUI.statsErr = true; }
    _cfpRender();
}

// ── Standings + Teams (shared site.web.api conference tree) ────
function _ncaafStandingRow(e) {
    const t = e.team || {};
    const stat = (names) => (e.stats || []).find(x => names.includes(x.name) || names.includes(x.type)) || null;
    const num  = (names) => { const x = stat(names); return x ? (x.value != null ? x.value : parseFloat(x.displayValue)) : null; };
    const disp = (names) => { const x = stat(names); return x ? (x.displayValue || '') : ''; };
    const w = num(['wins']), l = num(['losses']);
    // pf/pa/diff/streak: same raw stat names ESPN returns for NFL standings
    // (js/nflStandings.js's _nstdStat) — confirmed present in the NCAAF payload
    // too, just not parsed out before this. Feeds the team-detail "Team Record"
    // card (_renderTeamPage) without any new data source.
    const pf = num(['pointsFor']), pa = num(['pointsAgainst']), diff = num(['pointDifferential']);
    return {
        id: t.id || '',
        name: t.displayName || t.name || t.location || '?',
        abbr: t.abbreviation || '',
        logo: (t.logos && t.logos[0] && t.logos[0].href) || t.logo || '',
        overall: (w != null && l != null) ? `${w}-${l}` : (disp(['overall', 'total']) || '—'),
        conf: disp(['vsConf', 'conferenceRecord', 'vsConference']) || '',
        winPct: num(['winPercent']),
        wins: w, losses: l,
        pf: pf != null ? Math.round(pf) : null,
        pa: pa != null ? Math.round(pa) : null,
        diff: diff != null ? Math.round(diff) : null,
        streak: disp(['streak']) || '',
    };
}

function _ncaafCollectConfs(node, trail, out) {
    const nm = node.name || node.abbreviation;
    const t2 = nm ? [...trail, nm] : trail;
    const entries = (node.standings && node.standings.entries) || [];
    if (entries.length) {
        const label = t2.join(' — ') || nm || 'Conference';
        out.push({ name: label, teams: entries.map(_ncaafStandingRow).filter(Boolean) });
    }
    for (const c of (node.children || [])) _ncaafCollectConfs(c, t2, out);
}

async function fetchNCAAFStandings(season) {
    const cacheKey = `ncaaf:standings:${season}`;
    const hit = ApiCache.get(cacheKey);
    if (hit) return hit;
    const res = await _espnFetch(`/api/ncaafstandings?season=${season}`);
    if (!res.ok) throw new Error(`NCAAF standings ${res.status}`);
    const data = await res.json();
    if (data && data.ok === false) throw new Error(data.reason || 'standings unavailable');
    const confs = [];
    for (const c of (data.children || [])) _ncaafCollectConfs(c, [], confs);
    const out = confs.filter(c => c.teams.length);
    ApiCache.set(cacheKey, out, ApiCache.TTL.LONG);
    return out;
}

function _ncaafSeasonSelect() {
    const yrs = [];
    for (let y = NCAAF_LAST_SEASON; y >= NCAAF_LAST_SEASON - 5; y--) yrs.push(y);
    return `<select id="ncaafSeasonSel" class="standings-tab" style="cursor:pointer">${
        yrs.map(y => `<option value="${y}"${y === _ncaaf.season ? ' selected' : ''}>${y} season</option>`).join('')}</select>`;
}

async function displayNCAAFStandings() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'standings-container';
    grid.innerHTML = `<div class="standings-tabs">${_ncaafSeasonSelect()}</div>
        <div id="ncaafStdBody"><div class="skeleton-line" style="height:360px;border-radius:var(--radius)"></div></div>`;
    document.getElementById('ncaafSeasonSel').addEventListener('change', (ev) => {
        _ncaaf.season = parseInt(ev.target.value, 10); displayNCAAFStandings();
    });
    let confs;
    try { confs = await fetchNCAAFStandings(_ncaaf.season); }
    catch (err) {
        Logger.warn('NCAAF standings failed', err, 'NCAAF');
        document.getElementById('ncaafStdBody').innerHTML = _ncaafErr('Standings are unavailable for this season.', 'displayNCAAFStandings');
        return;
    }
    if (!confs.length) {
        document.getElementById('ncaafStdBody').innerHTML = _ncaafErr('No standings returned for the ' + _ncaaf.season + ' season.', 'displayNCAAFStandings');
        return;
    }
    document.getElementById('ncaafStdBody').innerHTML = confs.map(c => `
        <section class="mlb-division-panel" style="margin-bottom:var(--space-4)">
            ${GameKit.groupHeading(c.name)}
            <div class="standings-table-wrap">
                <table class="standings-table gk-std">
                    <thead><tr><th class="standings-th-team">Team</th><th>Conf</th><th>Overall</th></tr></thead>
                    <tbody>${c.teams.map(t => `<tr class="standings-row">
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
        `<p class="standings-legend">${_escHtml(String(_ncaaf.season))} FBS conference standings. Source: ESPN. Conf = record within the conference.${freshnessHtml(ApiCache.getTimestamp(`ncaaf:standings:${_ncaaf.season}`))}</p>`;
}

async function displayNCAAFTeams() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'standings-container';
    grid.innerHTML = `<div class="standings-tabs">${_ncaafSeasonSelect()}</div>
        <div id="ncaafTeamsBody"><div class="skeleton-line" style="height:360px;border-radius:var(--radius)"></div></div>`;
    document.getElementById('ncaafSeasonSel').addEventListener('change', (ev) => {
        _ncaaf.season = parseInt(ev.target.value, 10); displayNCAAFTeams();
    });
    let confs;
    try { confs = await fetchNCAAFStandings(_ncaaf.season); }
    catch (err) {
        Logger.warn('NCAAF teams failed', err, 'NCAAF');
        document.getElementById('ncaafTeamsBody').innerHTML = _ncaafErr('Teams are unavailable for this season.', 'displayNCAAFTeams');
        return;
    }
    if (!confs.length) {
        document.getElementById('ncaafTeamsBody').innerHTML = _ncaafErr('No teams returned for the ' + _ncaaf.season + ' season.', 'displayNCAAFTeams');
        return;
    }
    // D-135: 130+ FBS teams across ~10 conferences meant finding one specific
    // team meant scrolling past every conference before it — no search, no
    // jump nav. A quick-jump pill row (scroll to a conference) plus a live
    // text filter (narrow straight to a team by name, the more direct ask)
    // both address it; built both since they're cheap together and solve
    // slightly different real usage patterns (knowing the conference vs. not).
    const jumpPills = confs.map((c, i) =>
        `<button type="button" class="ncaaf-conf-jump-pill" onclick="document.getElementById('ncaaf-conf-${i}').scrollIntoView({behavior:_scrollBehavior(),block:'start'})">${_escHtml(c.name)}</button>`
    ).join('');

    document.getElementById('ncaafTeamsBody').innerHTML =
        `<div class="search-input-wrap ncaaf-team-filter-wrap">
            <span class="search-icon"><svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" stroke-width="1.5"/><line x1="10" y1="10" x2="14" y2="14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></span>
            <input type="text" id="ncaafTeamFilter" class="ncaaf-team-filter-input" placeholder="Find a team…" oninput="_ncaafFilterTeams(this.value)">
        </div>
        <div class="ncaaf-conf-jump-row">${jumpPills}</div>
        <p id="ncaafTeamFilterEmpty" class="nfl-offseason-text" style="display:none;padding:var(--space-4) 0">No team matches "<span id="ncaafTeamFilterEmptyQuery"></span>".</p>` +
        confs.map((c, i) => {
        // Alphabetical within each conference — the standings API returns teams
        // in whatever order ESPN's tree happened to list them, not sorted, which
        // made a 15-18 team conference tedious to scan for one specific team.
        const sorted = c.teams.slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        return `
        <section id="ncaaf-conf-${i}" class="ncaaf-conf-section" style="margin-bottom:var(--space-4)">
            ${GameKit.groupHeading(c.name, c.teams.length)}
            <div class="ncaaf-team-grid">${sorted.map(t => {
                // Overall record is already parsed by _ncaafStandingRow for the Standings
                // view (t.overall) — the Teams grid just never rendered it. "0-0" reads as
                // real data before kickoff, so it's suppressed the same way the team-detail
                // Team Record card already suppresses an all-zero preseason row.
                const hasRecord = t.overall && t.overall !== '—' && !/^0-0$/.test(t.overall);
                return `<div class="ncaaf-team-chip${t.id ? ' ncaaf-team-chip--link' : ''}" data-team-name="${_escHtml((t.name || '').toLowerCase())}"${t.id ? ` role="button" tabindex="0" aria-label="${_escHtml(t.name)}" onclick="navigateTo('ncaaf-team-${_escHtml(String(t.id))}')"` : ''}>
                ${t.logo ? `<img class="standings-logo" src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error>` : '<span class="standings-logo"></span>'}
                <div class="ncaaf-team-chip-info">
                    <span class="ncaaf-team-chip-name">${_escHtml(t.name)}</span>
                    ${hasRecord ? `<span class="ncaaf-team-chip-record">${_escHtml(t.overall)}</span>` : ''}
                </div>
            </div>`;
            }).join('')}</div>
        </section>`;
    }).join('') +
        `<p class="standings-legend">FBS teams grouped by conference (${_escHtml(String(_ncaaf.season))}). Source: ESPN.</p>`;
}

// D-135: live filter for the Teams grid above — hides non-matching chips and
// any conference section left with zero visible chips, rather than a full
// re-render (this runs on every keystroke, so it stays a pure DOM show/hide
// pass, no re-fetch or innerHTML rebuild).
function _ncaafFilterTeams(query) {
    const q = query.trim().toLowerCase();
    const sections = document.querySelectorAll('.ncaaf-conf-section');
    let anyVisible = false;
    sections.forEach(section => {
        let sectionHasMatch = false;
        section.querySelectorAll('.ncaaf-team-chip').forEach(chip => {
            const match = !q || (chip.dataset.teamName || '').includes(q);
            chip.style.display = match ? '' : 'none';
            if (match) sectionHasMatch = true;
        });
        section.style.display = sectionHasMatch ? '' : 'none';
        if (sectionHasMatch) anyVisible = true;
    });
    const jumpRow = document.querySelector('.ncaaf-conf-jump-row');
    if (jumpRow) jumpRow.style.display = q ? 'none' : '';
    const emptyState = document.getElementById('ncaafTeamFilterEmpty');
    if (emptyState) {
        emptyState.style.display = (q && !anyVisible) ? '' : 'none';
        const qEl = document.getElementById('ncaafTeamFilterEmptyQuery');
        if (qEl) qEl.textContent = query.trim();
    }
}

function _ncaafErr(msg, retryFn) {
    return `<div class="nfl-offseason" style="grid-column:1/-1"><p class="nfl-offseason-text">${_escHtml(msg)}</p><div class="nfl-offseason-actions"><button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="${retryFn}()">Retry</button></div></div>`;
}

// ── Leaders (real season stats via /api/ncaafstats) ──────────
const _NCF_LCOLORS = ['#4cc9f0','#3b7dd8','#2e9e6b','#b59a2a','#8b5cf6','#d6455f','#0d9488','#be185d','#6366f1','#0891b2'];

async function displayNCAAFLeaders() {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'players-grid';
    grid.innerHTML = Array.from({ length: 6 }, () => `<div class="skeleton-card" style="min-height:240px"></div>`).join('');
    let data;
    try {
        const cacheKey = `ncaaf:leaders:${_ncaaf.season}`;
        data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/ncaafstats?season=${_ncaaf.season}`);
            if (!res.ok) throw new Error('leaders ' + res.status);
            data = await res.json();
            ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
    } catch (err) {
        Logger.warn('NCAAF leaders failed', err, 'NCAAF');
        grid.className = 'standings-container';
        grid.innerHTML = _ncaafErr("Couldn't load college leaders.", 'displayNCAAFLeaders');
        return;
    }
    if (!data.categories || !data.categories.length) {
        grid.className = 'standings-container';
        grid.innerHTML = _ncaafOffseasonState();
        return;
    }
    grid.innerHTML = data.categories.map((cat, ci) => {
        const color = _NCF_LCOLORS[ci % _NCF_LCOLORS.length];
        const rows = cat.leaders.map((l, i) => `
            <div class="nfl-lrow nfl-lrow--link" role="button" tabindex="0" aria-label="${_escHtml(l.name)}${l.pos ? ', ' + _escHtml(l.pos) : ''}" onclick="navigateTo('ncaaf-player-${_escHtml(String(l.id))}')">
                <span class="nfl-lrow-rank">${i + 1}</span>
                <div class="nfl-lrow-av">${l.headshot ? `<img src="${_escHtml(l.headshot)}" alt="" loading="lazy" data-hide-on-error>` : ''}</div>
                <div class="nfl-lrow-main">
                    <div class="nfl-lrow-name">${_escHtml(l.name)}</div>
                    <div class="nfl-lrow-meta">${_escHtml(l.team)}${l.pos ? ' · ' + _escHtml(l.pos) : ''}</div>
                </div>
                <span class="nfl-lrow-val">${_escHtml(String(l.value))}</span>
            </div>`).join('');
        return `<div class="card" style="padding:0;overflow:hidden">
            <div class="nfl-card-head" style="justify-content:space-between">
                <span>${_escHtml(cat.label)}</span><span style="color:${color};font-size:var(--text-2xs)">${_escHtml(cat.unit)}</span>
            </div>${rows}</div>`;
    }).join('');
}

// ── Player detail on the shared frame (D-044) ────────────────
async function showNCAAFPlayer(id) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    AppState.currentView = 'ncaaf-player-' + id;
    grid.className = 'player-detail-container';
    grid.innerHTML = `<div class="skeleton-card" style="min-height:320px"></div>`;
    let data;
    try {
        const cacheKey = `ncaaf:athlete:${id}:${_ncaaf.season}`;
        data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/ncaafathlete?id=${encodeURIComponent(id)}&season=${_ncaaf.season}`);
            if (!res.ok) throw new Error('athlete ' + res.status);
            data = await res.json();
            ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
    } catch (err) {
        Logger.warn('NCAAF athlete failed', err, 'NCAAF');
        grid.innerHTML = _ncaafErr("Couldn't load this player.", 'displayNCAAFLeaders');
        return;
    }
    displayNCAAFPlayerDetail(data, _ncaaf.season);
}

// requestedSeason defaults to data.season for safety (no other caller exists
// today), but showNCAAFPlayer always passes the season it actually asked
// for -- same latent bug class fixed live for NFL (js/nfl.js, D-1xx
// 2026-09-15): the game log was using data.season (whatever year the
// athlete-stats endpoint's own fallback resolved to) instead of the season
// the caller actually requested. Not currently visibly broken for NCAAF --
// live-checked 2026-09-16, ESPN's NCAAF season-aggregate stats are already
// populated for 2026 unlike NFL's at the same relative point in its season
// -- but the same upstream lag that hit NFL in Week 1 will hit NCAAF's
// pipeline too whenever ESPN's aggregation falls behind a future season's
// early weeks, so fixed proactively rather than waiting to reproduce it.
function displayNCAAFPlayerDetail(data, requestedSeason) {
    requestedSeason = requestedSeason != null ? requestedSeason : data && data.season;
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = 'player-detail-container';
    const bio = (data && data.bio) || {};
    if (!bio.name) { grid.innerHTML = _ncaafErr('Player not found.', 'displayNCAAFLeaders'); return; }
    if (window.setBreadcrumb) setBreadcrumb('ncaaf-leaders', _escHtml(bio.name));

    // Home redesign Phase 4 (2026-09-08) -- NCAAF/WNBA player views never fed
    // Recently Viewed, unlike MLB/NFL/NBA (js/mlb.js, js/search.js,
    // js/playerDetail.js all call addRecent from their own player-detail
    // render, not just from search) -- a real, silent gap, not a deliberate
    // scope decision.
    if (data.id && typeof addRecent === 'function') addRecent({
        id: data.id, sport: 'ncaaf', type: 'player', name: bio.name,
        sub: `${bio.team || '—'} · ${bio.pos || '—'}`, badge: 'NCAAF', action: null,
    });

    const accent = (typeof SPORTS_META !== 'undefined' && SPORTS_META.ncaaf && SPORTS_META.ncaaf.accent) || 'var(--accent)';
    const initials = bio.name.split(' ').map(w => w[0] || '').slice(0, 2).join('');
    const headshotImg = bio.headshot ? `<img class="player-headshot" src="${_escHtml(bio.headshot)}" alt="" loading="lazy" data-hide-on-error>` : '';
    const teamRow = `${bio.teamLogo ? `<img src="${_escHtml(bio.teamLogo)}" alt="" class="player-hero-team-logo" loading="lazy" data-hide-on-error>` : ''}<span>${_escHtml(bio.team || '')}</span>`;

    const header = detailHeader({
        back: { view: 'ncaaf-leaders', label: 'Leaders' },
        actions: [{ label: 'Share', onclick: "window._shareCurrentPage && window._shareCurrentPage()", title: 'Copy link' }],
        avatar: { headshotHtml: headshotImg, initials, accent, className: 'nfl-hero-avatar' },
        name: bio.name,
        chips: [
            ...(bio.pos ? [{ text: bio.pos }] : []),
            ...((data.id && typeof renderFollowStar === 'function') ? [{ html: renderFollowStar('ncaaf', 'player', data.id) }] : []),
        ],
        teamRow,
        meta: [`${data.season} College Football${data.gp ? ` · ${_escHtml(String(data.gp))} GP` : ''}`],
    });

    const bioRows = [
        ['Position', bio.pos], ['Class', bio.classYr], ['Jersey', bio.jersey ? '#' + bio.jersey : ''],
        ['Height', bio.height], ['Weight', bio.weight], ['Team', bio.team],
    ].filter(r => r[1]).map(([l, v]) => `<div class="detail-row"><span class="detail-label">${l}</span><span class="detail-value">${_escHtml(String(v))}</span></div>`).join('');
    const profile = detailSection({ title: 'Player Profile', body: `<div class="player-details detail-bio-wide">${bioRows}</div>` });

    const statSections = (data.groups || []).map(g => {
        const cells = g.stats.map(([l, v]) => `<div class="ncf-stat"><span class="ncf-stat-v">${_escHtml(String(v))}</span><span class="ncf-stat-l">${_escHtml(l)}</span></div>`).join('');
        return detailSection({ title: g.label, body: `<div class="ncf-statline">${cells}</div>` });
    }).join('');

    const noStats = (!data.groups || !data.groups.length)
        ? detailSection({ title: 'Season Stats', body: `<p class="detail-prose">No ${data.season} season stats for ${_escHtml(bio.name)} yet — common for reserves and early-career players.</p>` })
        : '';

    // Same honest, visible callout NFL's player page got (js/nfl.js) rather than
    // a quiet label-only change: data.season can differ from requestedSeason when
    // the athlete-stats endpoint fell back to a prior year.
    const fellBack = Number(data.season) !== Number(requestedSeason);
    const fallbackNote = fellBack
        ? `<p style="color:var(--text-secondary);font-size:var(--text-sm);background:var(--bg-interactive);border-radius:var(--radius);padding:0.5rem 0.75rem;margin:0 0 0.75rem">${requestedSeason} season stats aren't posted by ESPN yet — showing ${data.season} instead.</p>`
        : '';

    grid.innerHTML = header + profile + fallbackNote + statSections +
        `<div id="ncaaf-radar-host"></div>` + noStats +
        `<div id="ncaaf-gamelog-host"></div>` +
        `<p class="detail-note" style="margin-top:0.75rem">${data.season} regular season · Source: ESPN.</p>`;
    if (typeof _loadNCAAFRadar === 'function') _loadNCAAFRadar(data.groups);
    if (typeof _loadNCAAFGameLog === 'function') _loadNCAAFGameLog(data.id, requestedSeason);
}

// The roster response's `team` block, reshaped to the fields the page reads
// from /teams/{id}.
function _ncaafTeamFromRoster(t) {
    if (!t || !t.id) return null;
    return {
        id: t.id, abbreviation: t.abbreviation, displayName: t.displayName, name: t.name,
        color: t.color, standingSummary: t.standingSummary,
        record: t.recordSummary ? { items: [{ summary: t.recordSummary }] } : null,
        logos: t.logo ? [{ href: t.logo }] : [],
    };
}

// Team identity comes from the roster call first. ESPN sends no CORS header
// on /teams/{id} (checked 2026-11-12), so while the proxy is blocked (D-176)
// the browser can't read that route, and the page failed for every reader.
// /teams/{id}/roster does allow it and carries the same identity.
async function _ncaafTeamAndRoster(id) {
    let team = null, roster = [];
    try {
        const rd = await espnNCAAFFetch(`/teams/${id}/roster`, {}, ApiCache.TTL.LONG);
        roster = (rd && rd.athletes) || [];
        team = _ncaafTeamFromRoster(rd && rd.team);
    } catch (err) { Logger.warn('NCAAF roster fetch failed', err, 'NCAAF'); }
    if (!team) {
        const data = await espnNCAAFFetch(`/teams/${id}`, {}, ApiCache.TTL.LONG);
        team = data && data.team;
    }
    return { team, roster };
}

// ── Team detail (D-044 P4) — banner + team leaders ───────────
// ESPN's /teams/{id}/schedule with no seasontype answers only the postseason
// once the regular season ends (Utah on 2026-12-15: 1 unplayed CFP game, not
// its 13 finals), which emptied the Game Log through bowl season. Ask for both:
// the default list carries the next bowl/CFP game, seasontype=2 the log.
async function _ncaafTeamSchedule(id) {
    const [dflt, reg] = await Promise.all([
        espnNCAAFFetch(`/teams/${id}/schedule`, {}, ApiCache.TTL.MEDIUM).catch(() => null),
        espnNCAAFFetch(`/teams/${id}/schedule`, { seasontype: 2 }, ApiCache.TTL.MEDIUM).catch(() => null),
    ]);
    return _mergeScheduleEvents((dflt && dflt.events) || [], (reg && reg.events) || []);
}

function _mergeScheduleEvents(...lists) {
    const byId = new Map();
    for (const ev of lists.flat()) if (ev && ev.id != null && !byId.has(String(ev.id))) byId.set(String(ev.id), ev);
    return [...byId.values()];
}

async function showNCAAFTeam(id) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    AppState.currentView = 'ncaaf-team-' + id;
    grid.className = '';
    grid.innerHTML = `<div class="skeleton-card" style="min-height:360px"></div>`;
    let team, roster;
    try {
        ({ team, roster } = await _ncaafTeamAndRoster(id));
    } catch (err) {
        Logger.warn('NCAAF team failed', err, 'NCAAF');
        grid.innerHTML = _ncaafErr("Couldn't load this team.", 'displayNCAAFTeams');
        return;
    }
    if (!team) { grid.innerHTML = _ncaafErr('Team not found.', 'displayNCAAFTeams'); return; }
    let sched = [], stats = null, stdRow = null;
    try { sched = await _ncaafTeamSchedule(id); } catch (err) { Logger.warn('NCAAF schedule fetch failed', err, 'NCAAF'); }
    try { stats = await _espnFetch(`/api/ncaafstats?season=${_ncaaf.season}`).then(r => r.json()); } catch (err) { Logger.warn('NCAAF team stats fetch failed', err, 'NCAAF'); }
    // Team Record card (mirrors MLB's _mlbTeamStatsCard) — reuses the same
    // fetchNCAAFStandings() the Standings view already calls, ApiCache-backed,
    // no new data source. A miss here (team not found, or preseason with no
    // real standings yet) just omits the card — never an error on the page.
    try {
        const confs = await fetchNCAAFStandings(_ncaaf.season);
        for (const c of confs) {
            const found = c.teams.find(t => t.id === team.id || t.abbr === team.abbreviation);
            if (found) { stdRow = found; break; }
        }
    } catch (err) { Logger.warn('NCAAF standings fetch failed (team detail)', err, 'NCAAF'); }
    displayNCAAFTeamDetail(team, roster, sched, stats, stdRow);
}

function displayNCAAFTeamDetail(team, roster, sched, stats, stdRow) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    grid.className = '';
    if (window.setBreadcrumb) setBreadcrumb('ncaaf-teams', _escHtml(team.displayName || team.name || 'Team'));
    const color   = '#' + String(team.color || 'c8452b').replace('#', '');
    const abbr    = team.abbreviation || '';
    const summary = team.standingSummary || '';
    const conf    = (summary.match(/\bin\s+(.+)$/) || [])[1] || '';
    const record  = (team.record && team.record.items && team.record.items[0] && team.record.items[0].summary) || '';

    const GLABEL = { offense: 'Offense', defense: 'Defense', specialTeam: 'Special Teams' };
    const mapItem = p => ({
        id: p.id, name: p.fullName || p.displayName || '',
        pos: (p.position && p.position.abbreviation) || '', number: p.jersey || '',
        starter: false, injury: '', headshot: (p.headshot && p.headshot.href) || '',
    });
    const groups = (roster || []).map(g => ({
        label: GLABEL[g.position] || g.position || 'Squad',
        players: (g.items || []).map(mapItem),
    })).filter(g => g.players.length);
    const rosterCount = groups.reduce((n, g) => n + g.players.length, 0);

    const seen = new Set(), assets = [];
    if (stats && stats.categories) {
        stats.categories.forEach(cat => (cat.leaders || []).forEach(l => {
            if (l.team === abbr && !seen.has(l.id)) {
                seen.add(l.id);
                assets.push({ id: l.id, name: l.name, pos: l.pos || '', number: '', adp: null, posColor: color, headshot: l.headshot || '' });
            }
        }));
    }

    let scheduleHtml;
    const gameLog = _espnTeamGames(sched, team.id).log;
    const nowMs = Date.now();
    const upcoming = (sched || []).map(ev => {
        const comp = ev.competitions && ev.competitions[0];
        const d = ev.date ? new Date(ev.date).getTime() : 0;
        return { ev, comp, d };
    }).filter(x => x.comp && x.d >= nowMs - 6 * 3600 * 1000).sort((a, b) => a.d - b.d)[0];
    if (upcoming) {
        const comps = upcoming.comp.competitors || [];
        const me  = comps.find(c => c.team && c.team.id === team.id) || comps.find(c => c.homeAway === 'home');
        const opp = comps.find(c => c !== me) || {};
        const home = me && me.homeAway === 'home';
        const ot = opp.team || {};
        let dateStr = '';
        try { dateStr = new Date(upcoming.ev.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); } catch (_) {}
        scheduleHtml = `<section class="stats-card" style="grid-column:1/-1"><h3 class="detail-section-title">Schedule</h3>
            <div class="team-next-card"><span class="team-next-card__label">Next game</span>
            <span class="team-next-card__matchup">${home ? 'vs' : '@'} ${(ot.logos && ot.logos[0]) ? `<img src="${_escHtml(ot.logos[0].href)}" alt="" loading="lazy" data-hide-on-error>` : ''}<strong>${_escHtml(ot.abbreviation || ot.displayName || 'TBD')}</strong></span>
            ${dateStr ? `<span class="team-next-card__date">${_escHtml(dateStr)}</span>` : ''}</div></section>`;
    } else {
        const empty = gameLog.length ? 'No upcoming games on the regular-season schedule.' : `The ${_ncaaf.season} schedule appears here once released.`;
        scheduleHtml = `<section class="stats-card" style="grid-column:1/-1"><h3 class="detail-section-title">Schedule</h3><div class="team-empty">${empty}</div></section>`;
    }
    if (gameLog.length) scheduleHtml += _teamGameLogCard(gameLog, { gamePrefix: 'ncaaf-game-' });

    // Team Record card (mirrors MLB's Team Batting/Pitching card) — only built
    // when the standings lookup found this team AND at least one game's worth
    // of real data exists. Before kickoff ESPN still returns a standings row
    // for every team, just all zeros (0-0, PF 0, PA 0) — confirmed live against
    // /api/ncaafstandings?season=2026 while building this. Rendering that would
    // look like a broken/empty card, not "no data yet", so it's suppressed the
    // same way a null stdRow already is.
    const stdHasPlayed = stdRow && ((stdRow.wins || 0) > 0 || (stdRow.losses || 0) > 0 || (stdRow.pf || 0) > 0 || (stdRow.pa || 0) > 0);
    const recordChips = stdHasPlayed ? [
        ['Record', stdRow.overall || '—'],
        ...(stdRow.conf ? [['Conf', stdRow.conf]] : []),
        ...(stdRow.pf != null ? [['PF', stdRow.pf]] : []),
        ...(stdRow.pa != null ? [['PA', stdRow.pa]] : []),
        ...(stdRow.diff != null ? [['Diff', stdRow.diff > 0 ? `+${stdRow.diff}` : String(stdRow.diff)]] : []),
        ...(stdRow.streak ? [['Streak', stdRow.streak]] : []),
    ] : [];

    const model = {
        sport: 'ncaaf', abbr, name: team.displayName || team.name || 'Team',
        logo: (team.logos && team.logos[0] && team.logos[0].href) || '', teamColor: color,
        division: conf, record,
        seasonLabel: record ? '' : (summary || `${_ncaaf.season} season`),
        facts: [
            { label: 'Players', value: rosterCount },
            ...groups.map(g => ({ label: g.label, value: g.players.length })),
            ...(conf ? [{ label: 'Conference', value: conf }] : []),
        ],
        recordChips, recordSeasonLabel: recordChips.length ? `${_ncaaf.season} Season` : '',
        assets: assets.slice(0, 6), assetsTitle: 'Team Leaders', assetsCountLabel: String((stats && stats.season) || _ncaaf.season),
        groups, rosterEmpty: 'Roster data unavailable for this team right now.',
        scheduleHtmlTop: scheduleHtml, backView: 'ncaaf-teams', backLabel: 'Teams', playerPrefix: 'ncaaf-player-', storiesSport: 'ncaaf',
    };

    grid.className = 'player-detail-container';
    grid.innerHTML = (typeof _renderTeamPage === 'function')
        ? _renderTeamPage(model)
        : `<div class="ncf-team-banner" style="--team:${color}"><button onclick="navigateTo('ncaaf-teams')" class="back-button">\u2190 Teams</button><h1 class="player-detail-name">${_escHtml(model.name)}</h1><p class="player-detail-meta">${_escHtml(abbr)}${summary ? ' \u00b7 ' + _escHtml(summary) : ''}</p></div>`;
    if (typeof _loadTeamStories === 'function') _loadTeamStories('ncaaf', abbr);
}

// ── Player season profile radar (honest: % of FBS leader per stat) ──
async function _loadNCAAFRadar(groups) {
    const host = document.getElementById('ncaaf-radar-host');
    if (!host || !groups || !groups.length || !window.Chart || !(window.StatsCharts && StatsCharts.radarProfile)) return;
    const raw = {};
    groups.forEach(g => Object.assign(raw, g.raw || {}));
    if (!Object.keys(raw).length) return;
    let stats;
    try {
        const cacheKey = `ncaaf:leaders:${_ncaaf.season}`;
        stats = ApiCache.get(cacheKey);
        if (!stats) { stats = await _espnFetch(`/api/ncaafstats?season=${_ncaaf.season}`).then(r => r.json()); ApiCache.set(cacheKey, stats, ApiCache.TTL.DAILY); }
    } catch (_) { return; }
    const max = {};
    (stats.categories || []).forEach(cat => {
        const top = (cat.leaders || [])[0];
        if (top) { const v = parseFloat(String(top.value).replace(/[^0-9.]/g, '')); if (v > 0) max[cat.key] = v; }
    });
    const AXES = [
        ['passingYards', 'Pass Yds'], ['passingTouchdowns', 'Pass TD'],
        ['rushingYards', 'Rush Yds'], ['rushingTouchdowns', 'Rush TD'],
        ['receivingYards', 'Rec Yds'], ['receivingTouchdowns', 'Rec TD'], ['receptions', 'Rec'],
        ['totalTackles', 'Tackles'], ['sacks', 'Sacks'], ['interceptions', 'INT'],
    ];
    const labels = [], values = [];
    for (const [k, lab] of AXES) {
        if (raw[k] != null && max[k]) { labels.push(lab); values.push(Math.min(100, Math.round((raw[k] / max[k]) * 100))); }
    }
    if (labels.length < 3) return;
    if (!document.body.contains(host)) return;
    const accent = (typeof SPORTS_META !== 'undefined' && SPORTS_META.ncaaf && SPORTS_META.ncaaf.accent) || 'var(--accent)';
    host.innerHTML = detailSection({
        title: 'Season Profile', id: 'ncaaf-radar-sec',
        body: `<div style="position:relative;height:260px"><canvas id="ncaaf-radar-chart"></canvas></div>` +
              `<p class="detail-note" style="margin-top:0.4rem">Each axis is this player's ${_ncaaf.season} total as a % of the FBS leader in that stat.</p>`,
    });
    const chart = StatsCharts.radarProfile('ncaaf-radar-chart', labels, values, accent);
    if (!chart) { const sec = document.getElementById('ncaaf-radar-sec'); if (sec) sec.remove(); }
}

// ── Player game log (D-044 follow-on) — per-game table via /api/ncaafgamelog ──
async function _loadNCAAFGameLog(id, season) {
    const host = document.getElementById('ncaaf-gamelog-host');
    if (!host || !id) return;
    let data;
    try {
        const cacheKey = `ncaaf:gamelog2:${id}:${season}`;
        data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/ncaafgamelog?id=${encodeURIComponent(id)}&season=${season}`);
            if (!res.ok) return;
            data = await res.json();
            if (!/fetch failed/.test(data.reason || '')) ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
    } catch (_) { return; }
    if (!data || !data.found || !data.games || !data.games.length) return;
    if (!document.body.contains(host)) return;
    const cols = data.columns || [];
    const head = `<th class="gl-l">Date</th><th class="gl-l">Opp</th><th class="gl-l">Res</th>` +
        cols.map(c => `<th>${_escHtml(c.label)}</th>`).join('');
    const rows = data.games.map(g => {
        let dt = '';
        try { dt = new Date(g.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); } catch (_) {}
        const resCls = /^w/i.test(g.res) ? 'gl-res--w' : /^l/i.test(g.res) ? 'gl-res--l' : '';
        return `<tr>
            <td class="gl-l">${_escHtml(dt)}</td>
            <td class="gl-l">${_escHtml(g.atVs || '')}${g.atVs ? ' ' : ''}${_escHtml(g.opp || '')}</td>
            <td class="gl-l ${resCls}">${_escHtml(g.res || '')} ${_escHtml(g.score || '')}</td>
            ${(g.stats || []).map(v => `<td>${_escHtml(String(v))}</td>`).join('')}
        </tr>`;
    }).join('');
    const tableSection = detailSection({
        title: 'Game Log',
        body: `<div class="table-wrapper" style="overflow-x:auto"><table class="stats-table gl-table" style="white-space:nowrap"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`,
    });
    const canChart = (window.StatsCharts && typeof StatsCharts.nflGameTrend === 'function' && window.Chart);
    const chartSection = canChart
        ? detailSection({ title: 'Game Trend', id: 'ncaaf-gl-trend', body: `<div style="position:relative;height:220px"><canvas id="ncaaf-gl-chart"></canvas></div>` })
        : '';
    host.innerHTML = chartSection + tableSection;
    if (canChart) {
        const accent = (typeof SPORTS_META !== 'undefined' && SPORTS_META.ncaaf && SPORTS_META.ncaaf.accent) || 'var(--accent)';
        const chart = StatsCharts.nflGameTrend('ncaaf-gl-chart', data.games, cols, accent);
        if (!chart) { const sec = document.getElementById('ncaaf-gl-trend'); if (sec) sec.remove(); }
    }
}

window._loadNCAAFRadar      = _loadNCAAFRadar;
window._loadNCAAFGameLog    = _loadNCAAFGameLog;
window.fetchNCAAFScoreboard = fetchNCAAFScoreboard;
window.fetchNCAAFSeasonGames = fetchNCAAFSeasonGames;
window.fetchNCAAFPowerTeamMeta = fetchNCAAFPowerTeamMeta;
window.displayNCAAFScores   = displayNCAAFScores;
window.displayNCAAFRankings = displayNCAAFRankings;
window.displayNCAAFStandings = displayNCAAFStandings;
window.displayNCAAFTeams    = displayNCAAFTeams;
window.displayNCAAFLeaders  = displayNCAAFLeaders;
window.showNCAAFPlayer      = showNCAAFPlayer;
window.showNCAAFTeam        = showNCAAFTeam;
window._renderNCAAFView     = _renderNCAAFView;
window.updateNCAAFTicker    = updateNCAAFTicker;
