// ============================================================
// NFL — teams, scores, standings, leaders
// ESPN public API: https://site.api.espn.com/apis/site/v2/sports/football/nfl
// ============================================================

const NFL_ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';

// ── NFL season model — single source of truth; auto-rolls every year ──
// STATS  = latest season with completed/accumulating stats (Sep–Feb window).
// FANTASY = the season ADP / drafts / player profiles refer to (upcoming or in-progress).
const _nflNow = new Date();
const NFL_STATS_SEASON       = (_nflNow.getMonth() + 1 >= 9) ? _nflNow.getFullYear() : _nflNow.getFullYear() - 1;
const NFL_FANTASY_SEASON     = (_nflNow.getMonth() + 1 >= 3) ? _nflNow.getFullYear() : _nflNow.getFullYear() - 1;
const NFL_LEADERS_MIN_SEASON = 2000;  // ESPN core-API leaders depth
const NFL_NGS_MIN_SEASON     = 2016;  // Next Gen Stats depth

// ── Season phase model (P3-029, refined D-063) ──────────────────
// Four real phases, not one binary offseason flag. The old rule lumped the
// four weeks of real August preseason games in with the genuine no-games
// offseason — which is exactly why the site told visitors "NFL is between
// seasons" on the same day a real, final preseason score (CAR 33–30 ARI,
// Aug 6 2026) was sitting right there, correctly fetched, with nowhere
// accurate to say so. See D-063.
//
//   offseason  -> mid-Feb through July: no games of any kind.
//   preseason  -> August through the first week of September: real games
//                 air, but they never count toward the official record.
//   regular    -> rest of September through December.
//   postseason -> January through the Super Bowl (~mid-Feb).
//
// Boundaries are calendar-day heuristics, not a per-year lookup, chosen
// against NFL scheduling rules that don't move year to year: the season
// opener is always the Thursday after Labor Day (never before Sep 4), and
// the Super Bowl has been held in February every year since the league
// last moved off a January date — day<=14 clears every actual Super Bowl
// Sunday in the modern era without needing a lookup table.
//
// 2026-09-09: that "Thursday after Labor Day" premise turned out wrong for
// the real 2026 schedule -- the actual opener landed on Wednesday, a day
// before the heuristic's own day<=8 cutoff assumed. The boundary still
// happened to compute the right phase that particular day (luck, not
// correctness), but it's proof the calendar can't be fully trusted: the
// league can and does shift the exact opener, and a hardcoded day-of-month
// has no way to know. _nflRealSeasonType (below) is filled in by
// fetchNFLScoreboard from ESPN's own `season.type` on the FIRST real fetch
// of the current in-season window, and takes priority over the calendar
// guess for the Aug-Dec range once available. The calendar still owns
// Jan/Feb/offseason detection outright -- season.type isn't a reliable
// signal for "no games exist at all" during the true Mar-Jul gap (the
// default no-date scoreboard query may just describe next season's
// preseason rather than "nothing"), so real data is deliberately not
// consulted there.
let _nflRealSeasonType = null; // 1=preseason, 2=regular, 3=postseason; null until a real fetch has told us
function _nflSeasonPhase() {
    const d = new Date(), m = d.getMonth() + 1, day = d.getDate();
    if (m === 1) return 'postseason';
    if (m === 2 && day <= 14) return 'postseason';
    if ((m === 2 && day > 14) || (m >= 3 && m <= 7)) return 'offseason';
    if (_nflRealSeasonType === 1) return 'preseason';
    if (_nflRealSeasonType === 2) return 'regular';
    if (_nflRealSeasonType === 3) return 'postseason';
    if (m === 8 || (m === 9 && day <= 8)) return 'preseason';
    return 'regular';
}
// Narrow yes/no signal for call sites that only need "is there genuinely
// nothing to show" (fallback components, empty-state gates). Narrower than
// before: August no longer counts as offseason, since real preseason games
// are on the board.
function _nflIsOffseason() { return _nflSeasonPhase() === 'offseason'; }
// Deliberately separate from _nflIsOffseason() — official W-L records and
// real standings are genuinely still 0-0/empty through BOTH the offseason
// AND preseason (preseason results never count toward them), so any call
// site explaining an empty record/standings needs this broader check, not
// the narrower one above.
function _nflHasNoOfficialRecord() {
    const p = _nflSeasonPhase();
    return p === 'offseason' || p === 'preseason';
}

const _NFL_OFFSEASON_GLYPH = '<svg class="nfl-offseason-glyph" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><ellipse cx="12" cy="12" rx="9" ry="5.6" transform="rotate(-45 12 12)"/><path d="M8.5 8.5l7 7M10.6 7.4l1.4 1.4M7.4 10.6l1.4 1.4"/></svg>';

function _nflOffseasonState(surface) {
    const copy = {
        standings: `Standings populate once the ${NFL_FANTASY_SEASON} regular season is underway. Until kickoff in September, browse the upcoming schedule and all 32 teams.`,
        scores:    `No games on the board right now. The ${NFL_FANTASY_SEASON} schedule appears here the moment the league releases it — until then, get a head start on the draft.`,
        generic:   `Live ${NFL_FANTASY_SEASON} data returns when the regular season kicks off in September. In the meantime, the fantasy tools are open year-round.`,
    };
    const actions = {
        standings: `<button class="nfl-offseason-btn" onclick="navigateTo('nfl-games')">View schedule</button>
            <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="navigateTo('nfl-teams')">Browse teams</button>`,
        scores:    `<button class="nfl-offseason-btn" onclick="navigateTo('nfl-mock')">Mock draft</button>
            <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="navigateTo('nfl-teams')">Browse teams</button>`,
        generic:   `<button class="nfl-offseason-btn" onclick="navigateTo('nfl-leaders')">Browse stats</button>
            <button class="nfl-offseason-btn nfl-offseason-btn--ghost" onclick="navigateTo('nfl-rankings')">Rankings</button>`,
    };
    const s = copy[surface] ? surface : 'generic';
    return `<div class="nfl-offseason">
        ${_NFL_OFFSEASON_GLYPH}
        <h2 class="nfl-offseason-title">NFL is in the offseason</h2>
        <p class="nfl-offseason-text">${copy[s]}</p>
        <div class="nfl-offseason-actions">${actions[s]}</div>
    </div>`;
}

// ── Fetch helper ──────────────────────────────────────────────

// `fresh` skips the cache READ but still writes the result back, so a live
// poll gets current data and every other caller benefits from it.
// persist:false skips the localStorage write: the season loops below fetch 18
// weekly scoreboards, which filled storage on a first home visit and raised the
// "Caching off" toast (same fix as espnNCAAFFetch, #169).
async function espnNFLFetch(path, params = {}, ttl = ApiCache.TTL.MEDIUM, { fresh = false, persist = true } = {}) {
    // Route through our same-origin Pages Function proxy (functions/api/nfl.js):
    // a server-side fetch fixes ESPN's browser CORS on /teams and /leaders.
    const url = new URL('/api/nfl', location.origin);
    url.searchParams.set('path', path);
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    const cacheKey = `nfl:${path}:${url.searchParams.toString()}`;

    const hit = fresh ? null : ApiCache.get(cacheKey);
    if (hit) { noteFetched(`nfl${path}`, ApiCache.getTimestamp(cacheKey)); return hit; }

    Logger.debug(`NFL → ${url.pathname}`, undefined, 'NFL');
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 10_000);
    let res;
    try {
        res = await _espnFetch(url.toString(), { signal: controller.signal });
    } finally {
        clearTimeout(tid);
    }
    if (!res.ok) throw new Error(`NFL API ${res.status}: ${res.statusText}`);

    let json;
    try { json = await res.json(); } catch { throw new Error(`NFL API returned non-JSON (${path})`); }
    if (persist) ApiCache.set(cacheKey, json, ttl);
    noteFetched(`nfl${path}`, Date.now());
    return json;
}

// ── Logo helpers ──────────────────────────────────────────────

function getNFLTeamLogoUrl(abbr) {
    return abbr ? `https://a.espncdn.com/i/teamlogos/nfl/500/${abbr.toLowerCase()}.png` : null;
}

function getNFLPlayerHeadshotUrl(espnId) {
    return espnId ? `https://a.espncdn.com/i/headshots/nfl/players/full/${espnId}.png` : null;
}

// ── API functions ─────────────────────────────────────────────

async function fetchNFLTeams() {
    const data = await espnNFLFetch('/teams', { limit: 32 }, ApiCache.TTL.LONG);
    return (data.sports?.[0]?.leagues?.[0]?.teams || []).map(t => {
        const team = t.team;
        return {
            id:        team.id,
            abbr:      team.abbreviation,
            name:      team.displayName,
            shortName: team.shortDisplayName || team.name,
            color:     '#' + (team.color || '334155'),
            altColor:  '#' + (team.alternateColor || '64748b'),
            logo:      team.logos?.[0]?.href || getNFLTeamLogoUrl(team.abbreviation),
            record:    team.record?.items?.[0]?.summary || '',
        };
    });
}

// opts: { seasontype, week, season } — all optional. Empty/omitted opts preserve the
// original zero-param call (ESPN's own "today/current week" default), which every
// pre-existing call site still relies on. seasontype: 1=preseason, 2=regular,
// 3=postseason; season is the year, sent as ESPN's own `dates` param — same three
// names already proven live in nflStandings.js's fetchNFLPostseason().
// D-104: helpers for the two record/scoring fields the card-graphics brainstorm
// (2026-08-15, owner-approved options A + B) surfaces -- both already present
// on every competitor object /scoreboard returns, just never read before now.
function _nflRecordSummary(competitor) {
    const recs = competitor?.records;
    if (!Array.isArray(recs) || !recs.length) return '';
    const total = recs.find(r => r.type === 'total') || recs.find(r => r.name === 'overall') || recs[0];
    return total?.summary || '';
}
function _nflLinescores(competitor) {
    if (!Array.isArray(competitor?.linescores)) return [];
    return competitor.linescores.map(l => Number(l.value ?? l.displayValue ?? 0) || 0);
}

async function fetchNFLScoreboard(opts = {}) {
    const params = {};
    if (opts.seasontype) params.seasontype = opts.seasontype;
    if (opts.week)       params.week = opts.week;
    if (opts.season)     params.dates = opts.season;
    const data = await espnNFLFetch('/scoreboard', params, ApiCache.TTL.SHORT, { fresh: !!opts.fresh, persist: opts.persist !== false });
    // Only trust this response for _nflRealSeasonType when it's genuinely
    // "whatever ESPN considers current right now" -- an explicit historical
    // week/seasontype browse (opts.seasontype/opts.week set) describes
    // whatever season that specific query asked for, not necessarily the
    // real current phase, and caching it would risk overriding a correct
    // value with a stale one from browsing a past or future week.
    if (!opts.seasontype && !opts.week && [1, 2, 3].includes(data.season?.type)) {
        _nflRealSeasonType = data.season.type;
    }
    return (data.events || []).map(ev => {
        const comp = ev.competitions?.[0];
        if (!comp) return null;
        const home = comp.competitors?.find(c => c.homeAway === 'home');
        const away = comp.competitors?.find(c => c.homeAway === 'away');
        const status = comp.status;
        const stName = status?.type?.name || 'STATUS_SCHEDULED';
        const isFinal = stName.startsWith('STATUS_FINAL');
        // D-129: applying NCAAF's same-day fix here preemptively (NFL kickoff is one
        // week out). The old `stName === 'STATUS_IN_PROGRESS' || stName === 'STATUS_HALFTIME'`
        // check was live-verified broken for NCAAF's identical ESPN scoreboard shape --
        // ESPN uses other `type.name` values (STATUS_END_PERIOD, confirmed; likely
        // STATUS_END_OF_HALF too) while a game is genuinely still in progress, which
        // that enum silently missed. `type.state` is ESPN's own canonical pre/in/post
        // classification and is a strict superset of the old match (verified against
        // live 'in', 'post'-final, and 'pre'-scheduled NCAAF games in the same check),
        // so this can only recover missed-live cases, never un-match a real one. Not
        // yet live-verified against an actual NFL game specifically (none in progress
        // as of this fix) -- same shape, same upstream API family, low risk, but
        // confirm once Week 1 goes live rather than assuming.
        const isLive  = status?.type?.state === 'in';
        // 2026-08-14 live-debug pass (D-096): comp.situation carries real down/distance/
        // possession/red-zone data on every live game -- already present in every
        // /scoreboard response the Scores grid already fetches, just never parsed.
        // ESPN's sentinel for "no current down" (right after a score/timeout/kickoff)
        // is down: -1, so only build a situation object when there's a real down to
        // show -- an empty/undefined line beats a nonsensical "0th & 0".
        // D-098: resolve ESPN's one-leader-per-category game leaders into a
        // compact, fixed PASS/RUSH/REC order (ESPN's own category order isn't
        // guaranteed, so map by the stable `name` key rather than trust position).
        const LEADER_CAT_LABEL = { passingYards: 'PASS', rushingYards: 'RUSH', receivingYards: 'REC' };
        let leaders = [];
        if (Array.isArray(comp.leaders)) {
            const byCat = {};
            comp.leaders.forEach(cat => {
                const label = LEADER_CAT_LABEL[cat.name];
                const top = cat.leaders?.[0];
                if (!label || !top?.athlete) return;
                const teamId = top.athlete.team?.id;
                const teamAbbr = home?.team?.id === teamId ? (home?.team?.abbreviation || '')
                    : away?.team?.id === teamId ? (away?.team?.abbreviation || '') : '';
                byCat[label] = { cat: label, teamAbbr, name: top.athlete.shortName || top.athlete.displayName || '', stat: top.displayValue || '' };
            });
            leaders = ['PASS', 'RUSH', 'REC'].map(k => byCat[k]).filter(Boolean);
        }
        const sit = comp.situation;
        let situation = null;
        if (isLive && sit && typeof sit.down === 'number' && sit.down >= 1 && sit.shortDownDistanceText) {
            const possAbbr = sit.possession && home?.team?.id === sit.possession ? (home?.team?.abbreviation || '')
                : sit.possession && away?.team?.id === sit.possession ? (away?.team?.abbreviation || '')
                : '';
            situation = {
                text: possAbbr ? `${possAbbr} · ${sit.shortDownDistanceText}` : sit.shortDownDistanceText,
                isRedZone: !!sit.isRedZone,
            };
        }
        return {
            id:       ev.id,
            name:     ev.name,
            date:     ev.date,
            homeTeam: {
                abbr:   home?.team?.abbreviation || '?',
                name:   home?.team?.displayName  || '',
                logo:   home?.team?.logo || getNFLTeamLogoUrl(home?.team?.abbreviation),
                score:  parseInt(home?.score || '0', 10),
                winner: home?.winner === true,
                // D-104: overall W-L, e.g. "1-0" -- comp.competitors[].records already
                // in this same /scoreboard payload, just never parsed (confirmed live:
                // records = [{name,type,summary}], one entry per total/home/road split).
                record: _nflRecordSummary(home),
            },
            awayTeam: {
                abbr:   away?.team?.abbreviation || '?',
                name:   away?.team?.displayName  || '',
                logo:   away?.team?.logo || getNFLTeamLogoUrl(away?.team?.abbreviation),
                score:  parseInt(away?.score || '0', 10),
                winner: away?.winner === true,
                record: _nflRecordSummary(away),
            },
            isFinal,
            isLive,
            // D-104: quarter-by-quarter scoring for the "Game Flow" chart -- comp.
            // competitors[].linescores ([{value,displayValue,period}]), same payload,
            // confirmed live and previously unused. Empty arrays pre-kickoff; the
            // card only renders the chart once at least one period exists.
            linescores: {
                home: _nflLinescores(home),
                away: _nflLinescores(away),
            },
            statusText: status?.type?.shortDetail || status?.type?.description || '',
            winProb: isLive && typeof _espnWinProb === 'function' ? _espnWinProb(comp) : null,
            period: status?.period || 0,
            clock:  status?.displayClock || '',
            // D-043 3a: national network, when ESPN has one (verified live 2026-08-02 —
            // competitions[].broadcasts[] = [{market, names:[...]}]).
            // D-097: now also rendered on the Scores grid card itself (previously
            // parsed but never consumed anywhere — dead data). Strictly market:
            // 'national' only -- live-checked against real preseason games and a
            // local-only broadcast (comp.broadcasts[0] when there's no national
            // feed) returns team-network/affiliate strings like "Bengals Preseason
            // TV Network" or "WUSA9": too long for the date line and not a signal
            // a national audience recognizes. No national feed => no caption,
            // same "absent degrades to nothing" rule the field always had.
            broadcast: comp.broadcasts?.find(b => b.market === 'national')?.names?.[0] || '',
            // D-096: down/distance + possession + red-zone, live games only, null otherwise.
            situation,
            // D-098: game-wide stat leaders (passing/rushing/receiving). ESPN's
            // comp.leaders carries exactly one leader per category (game-wide,
            // not per-team -- confirmed live) and the field itself is only present
            // once a game has started (live-checked: present on in-progress and
            // final games, absent on scheduled), so no separate "not started yet"
            // branch is needed -- an empty leaders array falls out naturally.
            leaders,
        };
    }).filter(Boolean);
}

// Power Rankings adapter (js/powerRankings.js) -- the whole regular season to
// date, looped week-by-week via the same fetchNFLScoreboard every other NFL
// view uses. Loops a fixed 1..18 rather than computing "the real current
// week": a future week's fetch just returns not-yet-final games, which the
// isFinal filter below drops anyway, so there's no need to know how far the
// season has actually progressed. Composed-result cached under its own key
// (ApiCache.TTL.SEASON) so re-opening the power rankings page doesn't
// re-fan-out 18 requests every time.
async function fetchNFLSeasonGames() {
    const cacheKey = `nflSeasonGames${NFL_STATS_SEASON}`;
    const cached = ApiCache.get(cacheKey);
    if (cached) return cached;

    const weeks = await Promise.all(
        Array.from({ length: 18 }, (_, i) => i + 1).map(week =>
            fetchNFLScoreboard({ seasontype: 2, week, persist: false }).catch(() => [])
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

    ApiCache.set(cacheKey, games, ApiCache.TTL.SEASON);
    return games;
}

// Prior-season adapter for the power-rankings early-season prior (2026-09-19)
// -- same shape and same week-loop as fetchNFLSeasonGames, just pointed at
// last year via fetchNFLScoreboard's own `season` param (already supported,
// confirmed live: ESPN's `dates=YYYY` returns that season regardless of
// what's "current"). Cached under TTL.DAILY rather than TTL.SEASON -- a
// completed prior season never changes, so there's no reason to re-fetch 18
// weeks of it every 25 minutes the way the in-progress season above needs to.
async function fetchNFLPriorSeasonGames() {
    const priorSeason = NFL_STATS_SEASON - 1;
    const cacheKey = `nflPriorSeasonGames${priorSeason}`;
    const cached = ApiCache.get(cacheKey);
    if (cached) return cached;

    const weeks = await Promise.all(
        Array.from({ length: 18 }, (_, i) => i + 1).map(week =>
            fetchNFLScoreboard({ seasontype: 2, week, season: priorSeason, persist: false }).catch(() => [])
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

// D-105: the live game detail page's field viewer needs the FULL raw
// situation object (numeric down/distance/yardLine/possession/timeouts) --
// live-verified 2026-08-16 that ESPN's /summary response's
// header.competitions[0] NEVER carries a situation field at all (checked
// against two genuinely in-progress games, not just one edge case), unlike
// /scoreboard's comp.situation, which D-096/D-104 already proved reliable
// (down, distance, yardLine, downDistanceText, possessionText, isRedZone,
// homeTimeouts, awayTimeouts, possession, lastPlay -- confirmed live).
// Direct fetch, no ApiCache: fetchNFLSummary (js/nflLiveGame.js) already
// polls with a plain no-cache fetch every 20s, and ApiCache.TTL.SHORT's
// 5-minute window would leave the field viewer stuck on a stale down for
// minutes. This is safe to call on every poll tick regardless -- the edge
// function's own /scoreboard cache (60s, functions/api/nfl.js's ttlFor) is
// what actually throttles the real upstream ESPN calls.
async function fetchNFLLiveSituation(eventId) {
    const r = await _espnFetch('/api/nfl?path=/scoreboard');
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
        venueIndoor: comp.venue?.indoor === true,
    };
}

// fetchNFLStandings/loadNFLStandings/displayNFLStandings removed 2026-08-02 (Finn,
// live-verify pass): dead code since D-029 shipped js/nflStandings.js, which loads
// after this file and intentionally redefines all three names in global scope (see
// that file's own header comment). This block called the ESPN /standings endpoint
// that D-029's comment notes is a dead stub returning only a fullViewLink — confirmed
// live that window.displayNFLStandings on production resolves to nflStandings.js's
// version, never this one. See ISSUES.md N-5 for the full writeup.

// ── Display: Teams ────────────────────────────────────────────

async function loadNFLTeams() {
    const grid = document.getElementById('playersGrid');
    grid.className = 'games-grid';
    if (window.setBreadcrumb) setBreadcrumb('nfl-teams', null);

    grid.innerHTML = Array.from({ length: 8 }, () =>
        `<div class="skeleton-card" style="min-height:120px"></div>`
    ).join('');

    try {
        if (!AppState.nflTeams.length) AppState.nflTeams = await fetchNFLTeams();
        displayNFLTeams(AppState.nflTeams);
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLTeams, { tag: 'NFL', title: "Couldn't load NFL teams" });
    }
}

function displayNFLTeams(teams) {
    const grid = document.getElementById('playersGrid');
    grid.className = '';
    grid.style.cssText = '';

    if (!teams?.length) {
        ErrorHandler.renderEmptyState(grid, 'No NFL team data available'); // icon arg removed 2026-09-07 -- was already dead
        return;
    }

    const confs = { AFC: { East: [], North: [], South: [], West: [] }, NFC: { East: [], North: [], South: [], West: [] } };
    const other = [];
    teams.forEach(t => {
        const d = _NFL_DIVISIONS[t.abbr];
        if (!d) { other.push(t); return; }
        const [conf, div] = d.split(' ');
        (confs[conf] && confs[conf][div] ? confs[conf][div] : other).push(t);
    });

    const card = t => `
        <button class="team-pick" style="--team:${t.color || 'var(--accent)'}" onclick="navigateTo('nfl-team-${t.abbr}')">
            <img class="team-pick__logo" src="${t.logo}" alt="${_escHtml(t.shortName)}" loading="lazy" data-hide-on-error>
            <span class="team-pick__name">${_escHtml(t.shortName)}</span>
            <span class="team-pick__abbr">${_escHtml(t.abbr)}${t.record ? ' · ' + _escHtml(t.record) : ''}</span>
        </button>`;

    const divOrder = ['East', 'North', 'South', 'West'];
    const confHtml = conf => `
        <section class="teams-conf">
            <h2 class="teams-conf__title">${conf}</h2>
            <div class="teams-divs">
                ${divOrder.map(div => {
                    const list = (confs[conf][div] || []).slice().sort((a, b) => (a.shortName || '').localeCompare(b.shortName || ''));
                    if (!list.length) return '';
                    return `<div class="teams-div">
                        <h3 class="teams-div__title">${conf} ${div}</h3>
                        <div class="teams-div__list">${list.map(card).join('')}</div>
                    </div>`;
                }).join('')}
            </div>
        </section>`;

    const offNote = (_nflHasNoOfficialRecord() && teams.every(t => !t.record))
        ? `<div class="nfl-teams-note">Records show 0–0 until the ${NFL_FANTASY_SEASON} season starts.</div>` : '';

    let html = `<div class="teams-page">${offNote}${confHtml('AFC')}${confHtml('NFC')}`;
    if (other.length) {
        html += `<section class="teams-conf"><h2 class="teams-conf__title">Other</h2><div class="teams-div__list" style="max-width:280px">${other.map(card).join('')}</div></section>`;
    }
    html += '</div>';
    grid.innerHTML = html;
}

// ── Display: Scores ───────────────────────────────────────────

// ── Scores week/season navigator (2026-08-09) ───────────────────
// ESPN's zero-param /scoreboard only ever returns whatever narrow "today"
// window the upstream feels like -- as of this build that's a single
// preseason game, with no way for a visitor to see anything else. The fix
// isn't a smarter default, it's letting people browse: season-type tabs +
// a scrollable week-pill row, reusing the exact seasontype/week/dates params
// nflStandings.js's fetchNFLPostseason() already proves work in production.
const _NFL_SEASONTYPES = [
    { type: 1, label: 'Preseason', weeks: 4 },
    { type: 2, label: 'Regular Season', weeks: 18 },
    { type: 3, label: 'Postseason', weeks: 5 },
];
// Reuses the round mapping already established in nflStandings.js's own header
// comment (week 4 is the Pro Bowl, not a real round -- kept only so the pill
// row has no numbering gap).
const _NFL_POSTSEASON_WEEK_LABELS = { 1: 'Wild Card', 2: 'Divisional', 3: 'Conf. Champ', 4: 'Pro Bowl', 5: 'Super Bowl' };
// Same numbering-gap pattern for preseason (live-confirmed against ESPN's own
// seasontype=1 weeks, 2026-08-19): the Hall of Fame Game is its own standalone
// ESPN week 1 -- a single game, ~1 week before the rest of the league even
// opens camp scrimmages to the public -- and the three real "full slate"
// preseason weekends fans mean by "Preseason Week 1/2/3" are ESPN weeks 2-4.
// `weeks: 3` above used to hard-cap the pill row at ESPN weeks 1-3, which
// silently dropped the entire third preseason weekend (ESPN week 4, ~16
// games) from the nav and left the Hall of Fame Game mislabeled "Wk 1" next
// to full 16-game slates. Fixed to `weeks: 4` + this label map so the pill
// row matches what ESPN's data (and broadcasters) actually mean.
const _NFL_PRESEASON_WEEK_LABELS = { 1: 'HOF Game', 2: 'Wk 1', 3: 'Wk 2', 4: 'Wk 3' };

// null = "Today" (the original zero-param/current-week ESPN default). Set to
// { seasontype, week, season } once the user explicitly picks a tab/week.
let _nflScoresFilter = null;

function _nflScoresNavDefaults() {
    const phase = _nflSeasonPhase();
    if (phase === 'postseason') return { type: 3, season: NFL_STATS_SEASON };
    if (phase === 'preseason')  return { type: 1, season: NFL_FANTASY_SEASON };
    return { type: 2, season: NFL_FANTASY_SEASON };
}

function _renderNFLScoresNav() {
    const grid = document.getElementById('playersGrid');
    const main = document.querySelector('main');
    if (!grid || !main) return;
    document.getElementById('nflScoresNav')?.remove();

    const f = _nflScoresFilter;
    const defaults = _nflScoresNavDefaults();
    const activeType = f ? f.seasontype : defaults.type;
    const season = f ? f.season : defaults.season;
    const typeMeta = _NFL_SEASONTYPES.find(t => t.type === activeType) || _NFL_SEASONTYPES[1];

    const pillStyle = (active) => `padding:0.32rem 0.78rem;border-radius:var(--radius-full);
        border:1px solid ${active ? 'var(--accent)' : 'var(--border-default)'};
        background:${active ? 'var(--accent)' : 'transparent'};
        color:${active ? '#0b0b0d' : 'var(--text-secondary)'};
        font-weight:700;font-size:var(--text-xs);cursor:pointer;white-space:nowrap;flex-shrink:0`;

    const todayBtn = `<button data-nfl-stoday="1" style="${pillStyle(!f)}">Today</button>`;
    const typeBtns = _NFL_SEASONTYPES.map(t =>
        `<button data-nfl-stype="${t.type}" style="${pillStyle(!!f && t.type === activeType)}">${t.label}</button>`
    ).join('');

    const weekLabel = (w) => activeType === 3 ? (_NFL_POSTSEASON_WEEK_LABELS[w] || `Wk ${w}`)
        : activeType === 1 ? (_NFL_PRESEASON_WEEK_LABELS[w] || `Wk ${w}`)
        : `Wk ${w}`;
    const weeks = Array.from({ length: typeMeta.weeks }, (_, i) => i + 1);
    const weekBtns = weeks.map(w => {
        const active = !!f && f.week === w;
        return `<button data-nfl-sweek="${w}" style="padding:0.3rem 0.66rem;border-radius:var(--radius-full);
            border:1px solid ${active ? 'var(--accent)' : 'var(--border-default)'};
            background:${active ? 'var(--accent)' : 'transparent'};
            color:${active ? '#0b0b0d' : 'var(--text-secondary)'};
            font-weight:600;font-size:var(--text-xs);cursor:pointer;white-space:nowrap;flex-shrink:0">${weekLabel(w)}</button>`;
    }).join('');

    const nav = document.createElement('div');
    nav.id = 'nflScoresNav';
    nav.style.cssText = 'display:flex;flex-direction:column;gap:0.5rem;padding:0 0.25rem 0.9rem';
    nav.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem">
            ${todayBtn}${typeBtns}
            <span style="margin-left:auto;font-size:var(--text-xs);color:var(--text-muted)">${season}</span>
        </div>
        <div class="nfl-week-scroll" style="display:flex;align-items:center;gap:0.35rem;overflow-x:auto;padding-bottom:2px">${weekBtns}</div>
    `;
    main.insertBefore(nav, grid);

    nav.querySelector('[data-nfl-stoday]').onclick = () => { _nflScoresFilter = null; loadNFLGames(); };
    nav.querySelectorAll('[data-nfl-stype]').forEach(btn => {
        btn.onclick = () => {
            const type = parseInt(btn.dataset.nflStype, 10);
            const s = type === 3 ? NFL_STATS_SEASON : NFL_FANTASY_SEASON;
            _nflScoresFilter = { seasontype: type, week: 1, season: s };
            loadNFLGames();
        };
    });
    nav.querySelectorAll('[data-nfl-sweek]').forEach(btn => {
        btn.onclick = () => {
            _nflScoresFilter = { seasontype: activeType, week: parseInt(btn.dataset.nflSweek, 10), season };
            loadNFLGames();
        };
    });
}

// ── NFL season opener (≈ Thursday after Labor Day) + countdown ──
function _nflKickoffDate() {
    const y = NFL_FANTASY_SEASON;
    const sep1 = new Date(y, 8, 1);
    const firstThu = 1 + ((4 - sep1.getDay() + 7) % 7);
    return new Date(y, 8, firstThu + 7);
}
function _nflDaysToKickoff() {
    return Math.max(0, Math.ceil((_nflKickoffDate() - new Date()) / 86400000));
}

// loadNFLHome() (season-aware NFL home) lived here — removed 2026-08-09 (D-076).
// Confirmed unreachable: renderCurrentView() intercepts every `{sport}-home` view via
// the D-045 _renderSportLanding route before _renderNFLView's switch is ever reached,
// so the `case 'nfl-home':` branch that called this function could never run either
// (also removed, js/navigation.js). D-063 added real phase-aware copy to this function
// without noticing the route change had already orphaned it — see D-063's own
// live-verification note and D-076. The one genuinely load-bearing piece (the
// phase-aware seasonal line) now lives in js/app.js as _nflLandingTag(), feeding the
// route that actually renders.
async function loadNFLGames() {
    const grid = document.getElementById('playersGrid');
    grid.className = 'games-grid';
    if (window.setBreadcrumb) setBreadcrumb('nfl-games', null);

    _renderNFLScoresNav();

    grid.innerHTML = Array.from({ length: 6 }, () =>
        `<div class="skeleton-card" style="min-height:160px"></div>`
    ).join('');

    try {
        const games = await fetchNFLScoreboard(_nflScoresFilter || {});
        AppState.nflGames = games;
        displayNFLGames(games);
        // Only the real "Today" default feeds the header ticker -- a user
        // browsing Week 3 of a past preseason shouldn't push those scores
        // into the site-wide live ticker.
        if (!_nflScoresFilter) updateNFLTicker(games);
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLGames, { tag: 'NFL', title: "Couldn't load NFL scores" });
    }
}

// Objective "how close/consequential is this game right now" score for the
// Scores grid -- deliberately NOT the same function as app.js's _nflLeverage
// (the home hero's picker), which adds a +100 followed-team bonus on top of
// the same base formula. That bonus is right for picking ONE personalized
// hero game; it would be wrong here, where the whole point is an honest
// "biggest moment on the board" signal across every live game at once -- a
// badge that just points at your own team regardless of score margin isn't
// a real signal, it's decoration. Weighs game stage and red zone, not just
// margin, so the badge must not claim "closest" (D-165).
function _nflScoresLeverage(g) {
    const period = g.period || 1;
    const diff = Math.abs((g.homeTeam?.score ?? 0) - (g.awayTeam?.score ?? 0));
    const closeness = Math.max(0, 10 - diff * (10 / 16));
    return (period * 2) + closeness + (g.broadcast ? 4 : 0) + (g.situation?.isRedZone ? 2 : 0);
}

function displayNFLGames(games) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'games-grid';

    if (!games?.length) {
        grid.className = '';
        grid.innerHTML = _nflIsOffseason()
            ? _nflOffseasonState('scores')
            : '';
        if (!_nflIsOffseason()) ErrorHandler.renderEmptyState(grid, 'No NFL games scheduled right now.'); // icon arg removed 2026-09-07 -- was already dead
        return;
    }

    const liveCount = games.filter(g => g.isLive).length;
    // Only worth sub-sorting/badging once there's an actual choice between
    // live games (a lone Thursday-night game has nothing to be "closest"
    // relative to) -- this is exactly the Sunday-afternoon-slate case where
    // it adds real value and does nothing on a one-game night.
    const showLeverage = liveCount > 1;
    // The default "Today" tab's fetch actually returns the whole current
    // week (see updateNFLTicker's own comment on fetchNFLScoreboard's
    // no-params call) -- a visitor lands on "Today" wanting today's game(s)
    // and instead saw them flattened into the same list as five days of
    // upcoming games, no visual distinction. Only promotes today's games
    // when actually on the default tab; an explicit week pick (Wk 5, say)
    // stays a plain chronological list even if today happens to fall in it
    // -- browsing a specific week on purpose shouldn't get reshuffled.
    const isTodayTab = !_nflScoresFilter;
    const primaryRank = (g) => (isTodayTab && _nflIsGameToday(g)) ? 0 : 1;
    const secondaryRank = (g) => g.isLive ? 0 : (!g.isFinal ? 1 : 2);
    const ordered = games.slice().sort((a, b) => {
        const p = primaryRank(a) - primaryRank(b);
        if (p !== 0) return p;
        const r = secondaryRank(a) - secondaryRank(b);
        if (r !== 0) return r;
        if (showLeverage && a.isLive && b.isLive) return _nflScoresLeverage(b) - _nflScoresLeverage(a);
        return 0; // stable sort preserves ESPN's own order otherwise
    });
    const topLeverageId = showLeverage ? ordered.find(g => g.isLive)?.id : null;
    const hasToday = isTodayTab && ordered.some(g => primaryRank(g) === 0);
    const hasRest = ordered.some(g => primaryRank(g) === 1);
    const fragment = document.createDocumentFragment();
    if (liveCount) {
        const h = document.createElement('div');
        h.className = 'nfl-gameday-head';
        h.innerHTML = `${GameKit.statePill('live', 'Live now')} ${liveCount} game${liveCount > 1 ? 's' : ''} in progress`;
        fragment.appendChild(h);
    }
    if (hasToday && hasRest) {
        const th = document.createElement('div');
        th.className = 'nfl-gameday-head nfl-gameday-head--sub';
        th.textContent = 'Today';
        fragment.appendChild(th);
    }
    let restHeaderInserted = !(hasToday && hasRest);
    ordered.forEach(game => {
        if (!restHeaderInserted && primaryRank(game) === 1) {
            const rh = document.createElement('div');
            rh.className = 'nfl-gameday-head nfl-gameday-head--sub';
            rh.textContent = 'This Week';
            fragment.appendChild(rh);
            restHeaderInserted = true;
        }
        fragment.appendChild(_createNFLGameCard(game, game.id === topLeverageId));
    });
    grid.innerHTML = '';
    grid.appendChild(fragment);
}

// D-099 (2026-08-16): rewritten onto the same `.game-card-header` /
// `.game-matchup` / `.game-scores` grid MLB's card already uses (see
// "Game Cards — redesigned" in components.css). Before this, NFL's card used
// its own `.game-teams`/`.game-vs` wrapper markup, which has never had CSS
// rules of its own — the two `.game-team` blocks fell back to plain stacked
// block layout instead of the shared component's 3-column
// `1fr auto 1fr` grid, so each card rendered as a tall, sparse vertical
// stack (logo, abbr, score, "@", logo, abbr, score) instead of the compact
// side-by-side matchup every competitor (ESPN/Yahoo/CBS) uses. Reported live
// as "hard to read anything on the card" (2026-08-16). NFL's own extras —
// live down/distance (`.game-situation`, D-096) and stat leaders
// (`.game-leaders`, D-098) — were already built against this same shared
// system and needed no changes; only the outer wrapper was on old markup.
// Team order matches MLB's card exactly (home left, away right, no literal
// "@" — the grid layout alone conveys the matchup) for one visual recipe
// across sports, not a bespoke NFL treatment.
function _createNFLGameCard(game, isTopLeverage) {
    const card = document.createElement('div');
    card.className = 'game-card' + (game.isLive ? ' game-card--live' : '');
    card.dataset.gameId = game.id;
    card.style.cursor = 'pointer';
    card.onclick = () => navigateTo('nfl-game-' + game.id);

    const hs = game.homeTeam.score;
    const as = game.awayTeam.score;
    const hasScore = game.isFinal || game.isLive || hs > 0 || as > 0;


    let dateStr = '';
    if (game.date) {
        try { dateStr = new Date(game.date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); } catch (_) {}
    }

    // D-104 (2026-08-15, owner-approved options A + B + C from the graphics
    // brainstorm): ghost logo watermark, inline W-L records, quarter-by-quarter
    // Game Flow chart -- all sourced from fields the card already fetched for
    // free (see _nflRecordSummary/_nflLinescores above). No new data calls.
    const homeColor = getNFLTeamColor(game.homeTeam.abbr);

    const teamBlock = (team, won, extraCls) => {
        const color = getNFLTeamColor(team.abbr);
        return `
        <div class="game-team ${extraCls || ''} ${won ? 'game-team--winner' : ''}" data-team-abbr="${_escHtml(team.abbr)}" style="cursor:pointer" role="button" tabindex="0" aria-label="${_escHtml(team.name || team.abbr)}">
            <div class="game-team-logo" ${color ? `style="background:${color}cc"` : ''}>
                ${team.logo ? `<img class="game-logo-img" src="${_escHtml(team.logo)}" alt="${_escHtml(team.abbr)}" loading="lazy" data-remove-on-error>` : ''}
                <span class="game-logo-text">${_escHtml(team.abbr)}</span>
            </div>
            <div class="game-team-abbr">${_escHtml(team.abbr)}</div>
            <div class="game-team-name" title="${_escHtml(team.name || '')}">${_escHtml(team.name || '')}</div>
            ${team.record ? `<div class="game-team-rec">${_escHtml(team.record)}</div>` : ''}
        </div>`;
    };

    // Option A -- Game Flow: paired per-quarter bars, team-brand-colored (the
    // site's existing identity channel -- see DESIGN.md border=identity rule
    // and dataviz-skill categorical reasoning applied in the brainstorm doc).
    // Only rendered once real scoring data exists for at least one period;
    // scheduled games with empty linescores fall through to nothing, same
    // "absent degrades to nothing" rule the rest of this file already follows.
    const homeLS = game.linescores?.home || [];
    const awayLS = game.linescores?.away || [];
    const numPeriods = Math.max(homeLS.length, awayLS.length);
    let flowHtml = '';
    if (numPeriods > 0 && (game.isFinal || game.isLive)) {
        const awayColorRaw = getNFLTeamColor(game.awayTeam.abbr);
        const flowPair = _matchupTeamColors(awayColorRaw ? { primary: awayColorRaw } : null, homeColor ? { primary: homeColor } : null);
        const flowHomeColor = flowPair.home || 'var(--text-secondary)';
        // Live-verified (2026-08-15) that _NFL_TEAM_COLOR has real duplicate
        // hexes across unrelated teams -- GB/PIT, CIN/DEN, ATL/HOU/KC and
        // NE/SF each share one color -- so two brand
        // colors in the same matchup can be visually identical. A 2-series
        // chart with indistinguishable series colors is a real dataviz
        // failure (can't tell whose bar is whose), not a cosmetic nit, so the
        // away side falls back to a neutral gray whenever it would collide
        // with (or is missing relative to) the home color, same "absent
        // degrades to nothing" fallback already used for teams with no
        // mapped color at all. Extended 2026-09-26 from exact-hex equality to
        // near-misses (CAR/LAC, BUF/IND, ARI/WAS) via _matchupTeamColors.
        const flowAwayColor = flowPair.away || 'var(--text-muted)';
        const maxVal = Math.max(1, ...homeLS, ...awayLS);
        const periodLabel = (i) => i < 4 ? `Q${i + 1}` : (numPeriods - i <= 1 ? 'OT' : `OT${i - 3}`);
        const bars = Array.from({ length: numPeriods }, (_, i) => {
            const hv = Number(homeLS[i]) || 0;
            const av = Number(awayLS[i]) || 0;
            const hh = Math.max(3, Math.round((hv / maxVal) * 40));
            const ah = Math.max(3, Math.round((av / maxVal) * 40));
            return `
            <div class="game-flow-q">
                <div class="game-flow-bars">
                    <div class="game-flow-bar" style="height:${hh}px;background:${flowHomeColor}" title="${_escHtml(game.homeTeam.abbr)} ${periodLabel(i)}: ${hv}"></div>
                    <div class="game-flow-bar" style="height:${ah}px;background:${flowAwayColor}" title="${_escHtml(game.awayTeam.abbr)} ${periodLabel(i)}: ${av}"></div>
                </div>
                <span class="game-flow-q-label">${periodLabel(i)}</span>
            </div>`;
        }).join('');
        flowHtml = `
        <div class="game-flow">
            <div class="game-flow-label">Game Flow · Points by Quarter</div>
            <div class="game-flow-chart">${bars}</div>
            <div class="game-flow-legend">
                <span><i style="background:${flowHomeColor}"></i>${_escHtml(game.homeTeam.abbr)}</span>
                <span><i style="background:${flowAwayColor}"></i>${_escHtml(game.awayTeam.abbr)}</span>
            </div>
        </div>`;
    }

    // Option C -- ghost logo watermark, home team's brand color. Omitted
    // entirely (not a fallback color) when the team has no mapped brand
    // color -- DESIGN.md reserves brand orange for actual brand use, so a
    // decorative element never borrows it as a substitute identity color.
    const ghostHtml = homeColor
        ? `<div class="game-card-ghost-logo" style="background:radial-gradient(circle, ${homeColor} 0%, transparent 70%)"></div>`
        : '';

    card.innerHTML = `
        ${ghostHtml}
        <div class="game-card-header">
            <span class="game-date">${dateStr}${game.broadcast ? ` · ${_escHtml(game.broadcast)}` : ''}</span>
            ${GameKit.statePill(game.isLive ? 'live' : game.isFinal ? 'final' : 'sched', _cardStatusLabel(game))}
        </div>
        ${isTopLeverage ? `<div class="game-badge game-badge--leverage">Biggest moment right now</div>` : ''}
        <div class="game-matchup">
            ${teamBlock(game.awayTeam, game.awayTeam.winner)}
            <div class="game-scores">
                <span class="game-score ${game.awayTeam.winner ? 'game-score--win' : hasScore && !game.awayTeam.winner ? 'game-score--loss' : ''}">${hasScore ? as : '—'}</span>
                <span class="game-scores-sep">:</span>
                <span class="game-score ${game.homeTeam.winner ? 'game-score--win' : hasScore && !game.homeTeam.winner ? 'game-score--loss' : ''}">${hasScore ? hs : '—'}</span>
            </div>
            ${teamBlock(game.homeTeam, game.homeTeam.winner, 'game-team--home')}
        </div>
        ${typeof Scorebug !== 'undefined' ? Scorebug.wpRow(Scorebug.normalizeNFLGame(game)) : ''}
        ${game.isLive && game.situation ? `<div class="game-situation${game.situation.isRedZone ? ' game-situation--redzone' : ''}">${_escHtml(game.situation.text)}</div>` : ''}
        ${flowHtml}
        ${game.leaders?.length ? `<div class="game-leaders">${game.leaders.map(l =>
            `<div class="game-leader-row"><span class="game-leader-cat">${_escHtml(l.cat)}</span> ${_escHtml(l.teamAbbr)} ${_escHtml(l.name)} — ${_escHtml(l.stat)}</div>`
        ).join('')}</div>` : ''}
    `;

    // Per-team click-through to that team's page (mirrors MLB's card), same
    // stopPropagation-guarded pattern so it doesn't fight the card-level
    // click into the game detail view.
    card.querySelectorAll('.game-team[data-team-abbr]').forEach(el => {
        const handler = e => {
            e.stopPropagation();
            const abbr = el.dataset.teamAbbr;
            if (abbr) navigateTo('nfl-team-' + abbr);
        };
        el.addEventListener('click', handler);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(e); } });
    });

    return card;
}

// ── Sleeper player pool (validated NFL player source) ─────────
// ESPN's site API exposes no working /leaders or roster path, so player-level
// NFL data comes from Sleeper's public API via the same-origin /api/sleeper proxy.
let _nflPool    = null;     // active fantasy players sorted by ADP (search_rank)
let _nflPoolMap = null;     // { [sleeper_id]: rawPlayer }

const _NFL_POS_FILTERS = ['ALL', 'QB', 'RB', 'WR', 'TE', 'K'];
// NFL team primary colors (curated for visibility on the dark UI) — drives player
// card + profile accents so they read as the team, not the position.
// ss-team-colors:start  (team colors are data, exempt from tools/check-orange.cjs)
const _NFL_TEAM_COLOR = {
    ARI: '#C41E3A', ATL: '#E31837', BAL: '#5B43A8', BUF: '#0E63D6', CAR: '#0085CA',
    CHI: '#E64100', CIN: '#FB4F14', CLE: '#FF6A00', DAL: '#2A6FDB', DEN: '#FB4F14',
    DET: '#0095DB', GB: '#FFB612', HOU: '#E31837', IND: '#0A5BD6', JAX: '#00A39B',
    KC: '#E31837', LV: '#C4CDD3', LAC: '#0080C6', LAR: '#FFA300', MIA: '#00B2BE',
    MIN: '#7A5BC2', NE: '#C8102E', NO: '#D3BC8D', NYG: '#1A45C2', NYJ: '#1C8A5B',
    PHI: '#1A8C8C', PIT: '#FFB612', SEA: '#69BE28', SF: '#C8102E', TB: '#D50A0A',
    TEN: '#4B92DB', WAS: '#C9243F',
};
// ss-team-colors:end
const _NFL_TEAM_COLOR_ALIAS = { OAK: 'LV', SD: 'LAC', STL: 'LAR', LA: 'LAR', WSH: 'WAS', ARZ: 'ARI', JAC: 'JAX' };
function getNFLTeamColor(abbr) {
    if (!abbr) return null;
    const a = String(abbr).toUpperCase();
    return _NFL_TEAM_COLOR[_NFL_TEAM_COLOR_ALIAS[a] || a] || null;
}
const _NFL_POS_COLOR = { QB: 'var(--nfl-pos-qb)', RB: 'var(--nfl-pos-rb)', WR: 'var(--nfl-pos-wr)', TE: 'var(--nfl-pos-te)', K: 'var(--nfl-pos-k)' };
const _nflAlpha = (c, pct) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

// ── Stadium weather lookup (Phase 2 competitor-feature pass) — clone of MLB's
// _MLB_STADIUMS/_fetchStadiumWeather/_injectGameWeather (js/mlb.js) against
// Open-Meteo, already CSP-allowlisted for MLB so this needs zero CSP change.
// Coordinates are city/stadium-level (a few tenths of a degree), sourced from
// each team's current 2026 stadium — sufficient precision for a forecast call,
// same precision class as MLB's own table. `dome: true` covers real domes,
// fixed roofs, AND retractable roofs (matching _MLB_STADIUMS's own convention
// of treating retractable as "skip weather" rather than assuming open) — 20 of
// 32 teams play in a genuinely open-air stadium.
const _NFL_STADIUMS = {
    BUF: { lat: 42.7738, lon: -78.7870,  dome: false }, // Highmark Stadium
    MIA: { lat: 25.9580, lon: -80.2389,  dome: false }, // Hard Rock Stadium
    NE:  { lat: 42.0909, lon: -71.2643,  dome: false }, // Gillette Stadium
    NYJ: { lat: 40.8135, lon: -74.0745,  dome: false }, // MetLife Stadium
    BAL: { lat: 39.2780, lon: -76.6227,  dome: false }, // M&T Bank Stadium
    CIN: { lat: 39.0955, lon: -84.5160,  dome: false }, // Paycor Stadium
    CLE: { lat: 41.5061, lon: -81.6995,  dome: false }, // Huntington Bank Field
    PIT: { lat: 40.4468, lon: -80.0158,  dome: false }, // Acrisure Stadium
    HOU: { lat: 29.6847, lon: -95.4107,  dome: true  }, // NRG Stadium (retractable)
    IND: { lat: 39.7601, lon: -86.1639,  dome: true  }, // Lucas Oil Stadium (retractable)
    JAX: { lat: 30.3239, lon: -81.6373,  dome: false }, // EverBank Stadium
    TEN: { lat: 36.1665, lon: -86.7713,  dome: false }, // Nissan Stadium
    DEN: { lat: 39.7439, lon: -105.0201, dome: false }, // Empower Field at Mile High
    KC:  { lat: 39.0489, lon: -94.4839,  dome: false }, // Arrowhead Stadium
    LV:  { lat: 36.0909, lon: -115.1833, dome: true  }, // Allegiant Stadium (fixed roof)
    LAC: { lat: 33.9535, lon: -118.3392, dome: true  }, // SoFi Stadium (fixed roof)
    DAL: { lat: 32.7473, lon: -97.0945,  dome: true  }, // AT&T Stadium (retractable)
    NYG: { lat: 40.8135, lon: -74.0745,  dome: false }, // MetLife Stadium
    PHI: { lat: 39.9008, lon: -75.1675,  dome: false }, // Lincoln Financial Field
    WAS: { lat: 38.9077, lon: -76.8645,  dome: false }, // Northwest Stadium
    CHI: { lat: 41.8623, lon: -87.6167,  dome: false }, // Soldier Field
    DET: { lat: 42.3400, lon: -83.0456,  dome: true  }, // Ford Field
    GB:  { lat: 44.5013, lon: -88.0622,  dome: false }, // Lambeau Field
    MIN: { lat: 44.9736, lon: -93.2575,  dome: true  }, // U.S. Bank Stadium (fixed roof)
    ATL: { lat: 33.7554, lon: -84.4008,  dome: true  }, // Mercedes-Benz Stadium (retractable)
    CAR: { lat: 35.2258, lon: -80.8528,  dome: false }, // Bank of America Stadium
    NO:  { lat: 29.9511, lon: -90.0812,  dome: true  }, // Caesars Superdome
    TB:  { lat: 27.9759, lon: -82.5033,  dome: false }, // Raymond James Stadium
    ARI: { lat: 33.5276, lon: -112.2626, dome: true  }, // State Farm Stadium (retractable)
    LAR: { lat: 33.9535, lon: -118.3392, dome: true  }, // SoFi Stadium (fixed roof)
    SF:  { lat: 37.4033, lon: -121.9694, dome: false }, // Levi's Stadium
    SEA: { lat: 47.5952, lon: -122.3316, dome: false }, // Lumen Field
};

// _windDegToCompass already defined in js/mlb.js (loads before this file) —
// reused directly, not duplicated.
async function _fetchNFLStadiumWeather(abbr) {
    const canon = _NFL_TEAM_COLOR_ALIAS[(abbr || '').toUpperCase()] || (abbr || '').toUpperCase();
    const stadium = _NFL_STADIUMS[canon];
    if (!stadium) return null;
    if (stadium.dome) return { dome: true };

    const cacheKey = `ss_nflweather_${abbr}`;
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

async function _injectNFLGameWeather(wrap) {
    const slots = wrap.querySelectorAll('[data-nfl-weather-team]');
    if (!slots.length) return;
    const abbrs = [...new Set([...slots].map(s => s.dataset.nflWeatherTeam))];
    const results = await Promise.all(abbrs.map(a => _fetchNFLStadiumWeather(a).then(w => [a, w])));
    const map = Object.fromEntries(results);
    slots.forEach(slot => {
        const w = map[slot.dataset.nflWeatherTeam];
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

async function fetchNFLSleeperPool() {
    if (_nflPool) return _nflPool;
    const res = await fetch('/api/sleeper?path=/v1/players/nfl');
    if (!res.ok) throw new Error(`Sleeper players ${res.status}`);
    const raw = await res.json();
    _nflPoolMap = raw;
    _nflPool = Object.values(raw)
        .filter(p => p && p.active && p.full_name && Array.isArray(p.fantasy_positions)
                     && p.fantasy_positions.length && p.search_rank && p.search_rank < 9999)
        .sort((a, b) => a.search_rank - b.search_rank);
    _nflPool.forEach((p, i) => { p._adp = i + 1; });  // dense ADP (search_rank has ties)
    return _nflPool;
}

// Team defense/special-teams entries (position 'DEF') have no full_name in
// Sleeper's pool -- only first_name/last_name (e.g. "Houston"/"Texans") --
// which rendered as a blank name on Trending and Waiver Wire (found live
// 2026-08-31, both surfaces pull from Sleeper's trending endpoint, which
// includes DEF as a real fantasy position). Individual skill-position
// players always have full_name, so this only changes DEF's own display.
function _nflPlayerName(p) {
    if (!p) return '';
    return p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || p.team || '';
}

function getNFLSleeperHeadshot(id) {
    return id ? `https://sleepercdn.com/content/nfl/players/${id}.jpg` : null;
}

// ── Display: Trending (fantasy add/drop — reuses leaderboard panel) ──
async function loadNFLLeaderboards() {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-trending', null);

    grid.innerHTML = Array.from({ length: 2 }, () =>
        `<div class="skeleton-card" style="min-height:360px"></div>`
    ).join('');

    try {
        await fetchNFLSleeperPool();
        const [adds, drops] = await Promise.all([
            fetch('/api/sleeper?path=/v1/players/nfl/trending/add').then(r => r.json()),
            fetch('/api/sleeper?path=/v1/players/nfl/trending/drop').then(r => r.json()),
        ]);
        displayNFLTrending(adds, drops);
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLLeaderboards, { tag: 'NFL', title: "Couldn't load NFL trending" });
    }
}

function displayNFLTrending(adds, drops) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';
    grid.innerHTML = (typeof _hqStrip === 'function') ? _hqStrip('nfl-trending', 'season') : '';

    const panel = (title, icon, list, accent) => {
        const card = document.createElement('div');
        card.className = 'card';
        card.style.cssText = 'padding:0;overflow:hidden';
        const items = (list || []).slice(0, 12);
        const rows = items.map((e, i) => {
            const p    = _nflPoolMap?.[e.player_id];
            const name = p ? _nflPlayerName(p) : 'Unknown player';
            const meta = p ? `${p.team || 'FA'}${p.position ? ' · ' + p.position : ''}` : '';
            const hs   = getNFLSleeperHeadshot(e.player_id);
            const clickAttr = p ? ` onclick="navigateTo('nfl-player-${e.player_id}')"` : '';
            return `
            <div${clickAttr} class="nfl-lrow${p ? ' nfl-lrow--link' : ''}">
                <span class="nfl-lrow-rank">${i + 1}</span>
                <div class="nfl-lrow-av"><img src="${hs || ''}" alt="" loading="lazy" data-hide-on-error></div>
                <div class="nfl-lrow-main">
                    <div class="nfl-lrow-name">${_escHtml(name)}</div>
                    <div class="nfl-lrow-meta">${_escHtml(meta)}</div>
                </div>
                <span class="nfl-lrow-val" style="color:${accent}">${Number(e.count || 0).toLocaleString()}</span>
            </div>`;
        }).join('');
        card.innerHTML = `
            <div class="nfl-card-head" style="gap:0.4rem">
                <span style="display:inline-flex">${icon}</span> ${title}
            </div>
            ${rows || '<div style="padding:1rem;color:var(--text-muted);text-align:center;font-size:var(--text-sm)">No trending data</div>'}`;
        return card;
    };

    const note = document.createElement('div');
    note.style.cssText = 'grid-column:1/-1;font-size:var(--text-xs);color:var(--text-muted);padding:0 0.25rem 0.4rem';
    note.textContent = 'Most-added and most-dropped players across fantasy leagues in the last 24 hours. Source: Sleeper.';

    grid.appendChild(note);
    grid.appendChild(panel('Trending Adds', _iconSvg('trendUp', 13), adds, 'var(--color-win)'));
    grid.appendChild(panel('Trending Drops', _iconSvg('trendDown', 13), drops, 'var(--color-loss)'));
}

// ── Display: Injury Report (N-17) — cross-team, grouped by status ──
// Pure client-side filter/group over the already-cached Sleeper pool, same
// data _renders_ inline elsewhere (roster rows, player cards) but was never
// browsable league-wide before this. Reuses .nfl-lrow (Trending's row shape)
// and _NFL_POS_FILTERS (shared with Waiver Wire) rather than inventing either.
const _NFL_INJ_STATUS_ORDER = ['Questionable', 'IR', 'PUP', 'DNR', 'Sus'];

// Injury status severity (DESIGN.md fix): "Questionable" is the routine,
// extremely common practice-report tag -- every one of these status strings
// was rendering in the same alarm-red as "Out"/"IR", which overstates a
// normal week's injury report as a crisis. Real sports coverage reserves red
// for genuinely out/doubtful, a neutral amber for day-to-day/questionable --
// --color-warn (css/variables.css), not --accent-light (a first pass reached
// for the brand-orange variant, which DESIGN.md's "brand orange = brand only"
// rule explicitly rules out for a state/severity job). Shared across the full
// Injury Report page, team roster/depth chart, and the NFL landing's Fantasy
// Pulse strip -- one severity model, not three.
const _NFL_INJ_MILD = new Set(['Questionable', 'Probable']);
function _nflInjurySeverityColor(status) {
    return _NFL_INJ_MILD.has(status) ? 'var(--color-warn)' : 'var(--color-loss)';
}
function _nflInjurySeverityClass(status) {
    return _NFL_INJ_MILD.has(status) ? ' roster-il-badge--mild' : '';
}
let _nflInjPosFilter = 'ALL';

async function loadNFLInjuries() {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-injuries', null);
    grid.innerHTML = (typeof _hqStrip === 'function' ? _hqStrip('nfl-injuries', 'season') : '') +
        Array.from({ length: 3 }, () => `<div class="skeleton-card" style="min-height:200px"></div>`).join('');
    try {
        await fetchNFLSleeperPool();
        displayNFLInjuries();
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLInjuries, { tag: 'NFL', title: "Couldn't load injury report" });
    }
}

function displayNFLInjuries() {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';

    // Rostered players only — an unassigned injury_status entry (free agent /
    // inactive DB record) isn't a "current" injury anyone can act on. Confirmed
    // live 2026-08-02: ~44% of raw injury_status entries have no team.
    const pool = Object.values(_nflPoolMap || {})
        .filter(p => p && p.active && p.team && p.injury_status);

    const filtered = _nflInjPosFilter === 'ALL'
        ? pool
        : pool.filter(p => p.position === _nflInjPosFilter);

    const chip = (f) => {
        const active = f === _nflInjPosFilter;
        return `<button data-nfl-inj-pos="${f}" style="padding:0.32rem 0.74rem;border-radius:var(--radius-full);
            border:1px solid ${active ? 'var(--accent)' : 'var(--border-default)'};
            background:${active ? 'var(--accent)' : 'transparent'};
            color:${active ? '#0b0b0d' : 'var(--text-secondary)'};
            font-weight:700;font-size:var(--text-xs);cursor:pointer">${f}</button>`;
    };
    const bar = `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem;padding:0 0.25rem 0.85rem">
        ${_NFL_POS_FILTERS.map(chip).join('')}
        <span style="margin-left:auto;font-size:var(--text-xs);color:var(--text-muted)">${filtered.length} reported</span>
    </div>`;

    let html = (typeof _hqStrip === 'function' ? _hqStrip('nfl-injuries', 'season') : '') + bar;

    if (!filtered.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'grid-column:1/-1';
        ErrorHandler.renderEmptyState(empty, 'No injuries currently reported league-wide.'); // icon arg removed 2026-09-07 -- was already dead
        grid.innerHTML = html;
        grid.appendChild(empty);
        grid.querySelectorAll('[data-nfl-inj-pos]').forEach(btn => {
            btn.addEventListener('click', () => { _nflInjPosFilter = btn.dataset.nflInjPos; displayNFLInjuries(); });
        });
        return;
    }

    const grouped = {};
    filtered.forEach(p => { (grouped[p.injury_status] || (grouped[p.injury_status] = [])).push(p); });
    const order = [..._NFL_INJ_STATUS_ORDER, ...Object.keys(grouped).filter(s => !_NFL_INJ_STATUS_ORDER.includes(s))];

    order.forEach(status => {
        const rows = grouped[status];
        if (!rows || !rows.length) return;
        rows.sort((a, b) => (a.search_rank || 1e9) - (b.search_rank || 1e9) || (a.full_name || '').localeCompare(b.full_name || ''));
        const color = _nflInjurySeverityColor(status);
        const rowsHtml = rows.map(p => {
            const hs = getNFLSleeperHeadshot(p.player_id);
            const detail = [p.injury_body_part, p.injury_notes].filter(Boolean).join(' · ');
            return `
            <div onclick="navigateTo('nfl-player-${p.player_id}')" class="nfl-lrow nfl-lrow--link">
                <div class="nfl-lrow-av"><img src="${hs || ''}" alt="" loading="lazy" data-hide-on-error></div>
                <div class="nfl-lrow-main">
                    <div class="nfl-lrow-name">${_escHtml(p.full_name)}</div>
                    <div class="nfl-lrow-meta">${_escHtml(p.team || 'FA')}${p.position ? ' · ' + _escHtml(p.position) : ''}${detail ? ' · ' + _escHtml(detail) : ''}</div>
                </div>
                <span class="nfl-lrow-val" style="color:${color};font-size:var(--text-xs)">${_escHtml(status)}</span>
            </div>`;
        }).join('');
        html += `<div class="card" style="padding:0;overflow:hidden;grid-column:1/-1">
            <div class="nfl-card-head" style="gap:0.4rem"><span>${_escHtml(status)}</span> <span class="team-section__count">${rows.length}</span></div>
            ${rowsHtml}
        </div>`;
    });

    grid.innerHTML = html;
    grid.querySelectorAll('[data-nfl-inj-pos]').forEach(btn => {
        btn.addEventListener('click', () => { _nflInjPosFilter = btn.dataset.nflInjPos; displayNFLInjuries(); });
    });
}

// ── Display: Waiver Wire (N-18) — trending adds, curated for pickups ──
// Adds-only (Trending keeps drops — no content duplication between the two
// pages). Checked live before designing: search_rank is NOT a usable filter
// here (every real trending-add entry carries Sleeper's 999/9999999 "no ADP"
// sentinel, since by definition these are undrafted deep-roster names). The
// real differentiator is a same-team/same-position injury_status join (N-17
// data) that surfaces WHY a name might be trending, which a raw add-count
// list can't. No login/roster on this site (D-031, not started), so this
// can't know "your" bench — it's a discovery tool, not a personalized one.
let _nflWaiverPosFilter = 'ALL';

async function loadNFLWaivers() {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-waivers', null);
    grid.innerHTML = (typeof _hqStrip === 'function' ? _hqStrip('nfl-waivers', 'season') : '') +
        Array.from({ length: 3 }, () => `<div class="skeleton-card" style="min-height:200px"></div>`).join('');
    try {
        await fetchNFLSleeperPool();
        const adds = await fetch('/api/sleeper?path=/v1/players/nfl/trending/add').then(r => r.json());
        displayNFLWaivers(adds);
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLWaivers, { tag: 'NFL', title: "Couldn't load waiver wire" });
    }
}

function displayNFLWaivers(adds) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';

    const byTeamPos = {};
    Object.values(_nflPoolMap || {}).forEach(p => {
        if (p && p.active && p.team && p.position) (byTeamPos[p.team + '|' + p.position] || (byTeamPos[p.team + '|' + p.position] = [])).push(p);
    });

    const enriched = (adds || []).map(e => {
        const p = _nflPoolMap?.[e.player_id];
        if (!p) return null;
        const teammate = (byTeamPos[p.team + '|' + p.position] || []).find(t => t.player_id !== p.player_id && t.injury_status);
        return { p, count: e.count, teammate };
    }).filter(Boolean);

    const filtered = _nflWaiverPosFilter === 'ALL'
        ? enriched
        : enriched.filter(e => e.p.position === _nflWaiverPosFilter);
    const shown = filtered.slice(0, 24);

    const chip = (f) => {
        const active = f === _nflWaiverPosFilter;
        return `<button data-nfl-wv-pos="${f}" style="padding:0.32rem 0.74rem;border-radius:var(--radius-full);
            border:1px solid ${active ? 'var(--accent)' : 'var(--border-default)'};
            background:${active ? 'var(--accent)' : 'transparent'};
            color:${active ? '#0b0b0d' : 'var(--text-secondary)'};
            font-weight:700;font-size:var(--text-xs);cursor:pointer">${f}</button>`;
    };
    const bar = `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem;padding:0 0.25rem 0.85rem">
        ${_NFL_POS_FILTERS.map(chip).join('')}
        <span style="margin-left:auto;font-size:var(--text-xs);color:var(--text-muted)">Top ${shown.length} adds, last 24h · Source: Sleeper</span>
    </div>`;

    let html = (typeof _hqStrip === 'function' ? _hqStrip('nfl-waivers', 'season') : '') + bar;

    if (!shown.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'grid-column:1/-1';
        ErrorHandler.renderEmptyState(empty, 'No trending waiver adds right now.'); // icon arg removed 2026-09-07 -- was already dead
        grid.innerHTML = html;
        grid.appendChild(empty);
        grid.querySelectorAll('[data-nfl-wv-pos]').forEach(btn => {
            btn.addEventListener('click', () => { _nflWaiverPosFilter = btn.dataset.nflWvPos; displayNFLWaivers(adds); });
        });
        return;
    }

    const rowsHtml = shown.map(({ p, count, teammate }) => {
        const hs = getNFLSleeperHeadshot(p.player_id);
        const hint = teammate ? `<div class="nfl-lrow-meta">↳ possible opportunity: ${_escHtml(teammate.full_name)} (${_escHtml(teammate.injury_status)})</div>` : '';
        return `
        <div onclick="navigateTo('nfl-player-${p.player_id}')" class="nfl-lrow nfl-lrow--link" style="align-items:flex-start">
            <div class="nfl-lrow-av"><img src="${hs || ''}" alt="" loading="lazy" data-hide-on-error></div>
            <div class="nfl-lrow-main">
                <div class="nfl-lrow-name">${_escHtml(_nflPlayerName(p))}</div>
                <div class="nfl-lrow-meta">${_escHtml(p.team || 'FA')}${p.position ? ' · ' + _escHtml(p.position) : ''}</div>
                ${hint}
            </div>
            <span class="nfl-lrow-val" style="color:var(--color-win)">+${Number(count || 0).toLocaleString()}</span>
        </div>`;
    }).join('');

    html += `<div class="card" style="padding:0;overflow:hidden;grid-column:1/-1">${rowsHtml}</div>`;

    grid.innerHTML = html;
    grid.querySelectorAll('[data-nfl-wv-pos]').forEach(btn => {
        btn.addEventListener('click', () => { _nflWaiverPosFilter = btn.dataset.nflWvPos; displayNFLWaivers(adds); });
    });
}

// ── Ticker ────────────────────────────────────────────────────

// Same fixed ET-offset convention _kickoffLabel (scorebug.js) already uses for
// display -- reused here for a calendar-date comparison, not just an hour.
function _nflIsGameToday(g) {
    if (!g.date) return false;
    const etKey = d => { const t = new Date(new Date(d).getTime() - 4 * 3600 * 1000); return `${t.getUTCFullYear()}-${t.getUTCMonth()}-${t.getUTCDate()}`; };
    return etKey(g.date) === etKey(new Date());
}

function updateNFLTicker(games) {
    const ticker = document.getElementById('scoreTicker');
    if (!ticker) return;

    // The default "Today" fetch actually returns ESPN's whole current-week
    // slate (NFL has no real daily schedule the way MLB does -- see
    // fetchNFLScoreboard's no-params call). Filtering that down to only
    // live/final/scored games meant a real game later today (e.g. tonight's
    // 8:20pm opener, still 0-0 pregame) got dropped entirely, so the ticker
    // fell through to "No NFL games today" while a game sat hours away --
    // found live on 2026 Week 1's opening night. A pregame game still counts
    // if its kickoff is actually today (ET); tomorrow's/Sunday's games in the
    // same week-wide fetch correctly stay excluded so they don't flood in early.
    const scored = (games || []).filter(g => g.isFinal || g.isLive || g.homeTeam.score > 0 || g.awayTeam.score > 0 || _nflIsGameToday(g));

    if (!scored.length) {
        ticker.classList.add('ticker--idle');
        // Distinguish "no games today" (a real in-season/preseason gap
        // between games) from "season hasn't started" (true Mar-Aug
        // offseason) -- flagged live 2026-08-13/14 during the preseason
        // debugging session (ISSUES.md "Live NFL preseason debugging
        // session"): the old copy was flatly wrong the moment a preseason
        // week is underway and today just happens to have no live/final
        // game yet. See DECISIONS.md D-094.
        const phase = (typeof _nflSeasonPhase === 'function') ? _nflSeasonPhase() : null;
        const idleMsg = (phase === 'preseason' || phase === 'regular' || phase === 'postseason')
            ? 'No NFL games today — check back soon'
            : 'No NFL scores — season runs Sep–Feb';
        ticker.innerHTML = `<div class="ticker__item">${idleMsg}</div>`;
        return;
    }

    const items = scored
        .map(g => Scorebug.renderTickerItem(Scorebug.normalizeNFLGame(g)))
        .join('');
    Scorebug.fillTicker(ticker, items, ['nfl']);
}

// ── Display: Stat Leaders (real season stats via /api/nflstats) ──
const _NFL_STAT_COLORS = ['var(--nfl-cat-1)','var(--nfl-cat-2)','var(--nfl-cat-3)','var(--nfl-cat-4)','var(--nfl-cat-5)','var(--nfl-cat-6)','var(--nfl-cat-7)','var(--nfl-cat-8)','var(--nfl-cat-9)'];

let _nflLeaderSeason = null;  // null = current season (server auto-detects)

async function loadNFLStatLeaders(opts = {}) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-leaders', null);

    grid.innerHTML = Array.from({ length: 6 }, () =>
        `<div class="skeleton-card" style="min-height:260px"></div>`
    ).join('');

    try {
        const qs = _nflLeaderSeason ? `?season=${_nflLeaderSeason}` : '';
        const cacheKey = `nfl:statleaders:${_nflLeaderSeason || 'cur'}`;
        let data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch('/api/nflstats' + qs);
            if (!res.ok) throw new Error(`Stat leaders ${res.status}`);
            data = await res.json();
            ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
        if (!data.categories || !data.categories.length) {
            ErrorHandler.renderEmptyState(grid, 'Stat leaders are unavailable right now.'); // icon arg removed 2026-09-07 -- was already dead
            return;
        }
        try { await fetchNFLSleeperPool(); } catch (err) { Logger.warn('Sleeper pool fetch failed on leaders load', err, 'NFL'); }
        displayNFLStatLeaders(data, opts);
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLStatLeaders, { tag: 'NFL', title: "Couldn't load NFL leaders" });
    }
}

function displayNFLStatLeaders(data, cfg = {}) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'players-grid';
    grid.style.cssText = '';
    grid.innerHTML = '';

    const bar = document.createElement('div');
    bar.style.cssText = 'grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;padding:0 0.25rem 0.6rem';
    let opts = '';
    for (let y = NFL_STATS_SEASON; y >= NFL_LEADERS_MIN_SEASON; y--) opts += `<option value="${y}" ${y === data.season ? 'selected' : ''}>${y}</option>`;
    bar.innerHTML = `
        <label style="display:flex;align-items:center;gap:0.5rem;font-size:var(--text-sm);color:var(--text-secondary);font-weight:700">
            Season
            <select id="nflLeaderSeason" style="background:var(--bg-elevated);color:var(--text-primary);border:1px solid var(--border-default);border-radius:var(--radius);padding:0.3rem 0.5rem;font-weight:700;cursor:pointer">${opts}</select>
        </label>
        <span style="font-size:var(--text-xs);color:var(--text-muted)">${data.season} regular-season leaders · Source: ESPN</span>`;
    grid.appendChild(bar);
    if (cfg.fallback) {
        const note = document.createElement('p');
        note.className = 'nst-foot';
        note.style.gridColumn = '1/-1';
        note.textContent = "The full stats table couldn't load from ESPN, so these are the top five in each category.";
        grid.appendChild(note);
    }
    bar.querySelector('#nflLeaderSeason').addEventListener('change', e => { _nflLeaderSeason = e.target.value; loadNFLStatLeaders(); });

    const _nflLeaderNrm = x => (x || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/\s+/g, ' ').trim();
    const _nflLeaderNameIdx = {}; (_nflPool || []).forEach(pl => { _nflLeaderNameIdx[_nflLeaderNrm(pl.full_name)] = pl.player_id; });

    data.categories.forEach((cat, ci) => {
        const color = _NFL_STAT_COLORS[ci % _NFL_STAT_COLORS.length];
        const card = document.createElement('div');
        card.className = 'card';
        card.style.cssText = `padding:0;overflow:hidden;border-left:3px solid ${color}`;
        const rows = cat.leaders.map((l, i) => {
            const _sid = _nflLeaderNameIdx[_nflLeaderNrm(l.name)];
            const _clk = _sid ? ` onclick="navigateTo('nfl-player-${_sid}')"` : '';
            return `
            <div${_clk} class="nfl-lrow${_sid ? ' nfl-lrow--link' : ''}">
                <span class="nfl-lrow-rank">${i + 1}</span>
                <div class="nfl-lrow-av"><img src="${l.headshot}" alt="" loading="lazy" data-hide-on-error></div>
                <div class="nfl-lrow-main">
                    <div class="nfl-lrow-name">${_escHtml(l.name)}</div>
                    <div class="nfl-lrow-meta">${_escHtml(l.team)}${l.pos ? ' · ' + _escHtml(l.pos) : ''}</div>
                </div>
                <span class="nfl-lrow-val">${_escHtml(String(l.value))}</span>
            </div>`;
        }).join('');
        card.innerHTML = `
            <div class="nfl-card-head" style="justify-content:space-between">
                <span>${_escHtml(cat.label)}</span><span style="color:${color};font-size:var(--text-2xs)">${_escHtml(cat.unit)}</span>
            </div>
            ${rows}`;
        grid.appendChild(card);
    });
}

// ── NFL Stats page (#nfl-leaders): every qualified player, sortable, shaded ──
// ESPN's byathlete table is read straight from the browser (open CORS), so the
// Cloudflare block on ESPN (D-176) never touches it. Pure logic: js/nflStatsTable.js.
const _NST_CAP = 150;
const _nst = { cat: 'passing', sort: null, dir: null, season: null, qualified: true, perGame: false,
    q: '', team: '', pos: '', showAll: false, data: null, want: null, view: null };

async function _nstFetch(cat, season, qualified) {
    const key = `nfl:byathlete:${cat.id}:${season}:${qualified ? 'q' : 'all'}`;
    const hit = ApiCache.get(key);
    if (hit) { noteFetched('nfl/byathlete', hit.fetchedAt); return hit; }
    const page = async n => {
        const res = await fetch(NFLStatsTable.url(cat.id, season, qualified, n));
        if (!res.ok) throw new Error(`NFL stats ${res.status}`);
        return res.json();
    };
    const first = await page(1);
    const pages = Math.min((first.pagination && first.pagination.pages) || 1, 3);
    for (let n = 2; n <= pages; n++) first.athletes = (first.athletes || []).concat((await page(n)).athletes || []);
    const parsed = NFLStatsTable.parse(first, cat.id);
    if (!parsed.rows.length) throw new Error('NFL stats: no rows');
    if (parsed.dropped.length) Logger.warn('ESPN stopped sending NFL stat columns', parsed.dropped, 'NFL');
    parsed.fetchedAt = Date.now();
    const live = season === NFL_STATS_SEASON && !_nflIsOffseason();
    ApiCache.set(key, parsed, live ? ApiCache.TTL.SHORT : ApiCache.TTL.DAILY);
    noteFetched('nfl/byathlete', parsed.fetchedAt);
    return parsed;
}

// Shading always ranks against qualified players, so "All players" loads both lists.
async function _nstLoad(cat, season, qualified) {
    const q = await _nstFetch(cat, season, true);
    const shown = (cat.toggle && !qualified) ? await _nstFetch(cat, season, false) : q;
    return { parsed: shown, poolIds: new Set(q.rows.map(r => r.id)), fetchedAt: Math.min(q.fetchedAt, shown.fetchedAt) };
}

async function loadNFLStats(view) {
    const grid = document.getElementById('playersGrid');
    grid.className = '';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-leaders', null);
    const p = NFLStatsTable.parseView(view) || { cat: 'passing', sort: null, dir: null };
    // "All players" stays on the tab it was chosen for: carried into Passing it
    // ranks a punter's one trick-play throw as the league's fewest interceptions.
    if (p.cat !== _nst.cat) { _nst.pos = ''; _nst.showAll = false; _nst.qualified = true; }
    Object.assign(_nst, p);
    const cat = NFLStatsTable.category(_nst.cat);
    const want = `${cat.id}:${_nst.season || 'cur'}:${cat.toggle ? _nst.qualified : true}`;
    _nst.want = want;
    if (!_nst.data || _nst.data.key !== want) {
        grid.innerHTML = '<div class="skeleton-card" style="min-height:520px"></div>';
        try {
            let season = _nst.season || NFL_STATS_SEASON, data;
            // The new season's table is empty until Week 1 is played; show last season meanwhile.
            try { data = await _nstLoad(cat, season, _nst.qualified); }
            catch (err) { if (_nst.season) throw err; season -= 1; data = await _nstLoad(cat, season, _nst.qualified); }
            if (_nst.want !== want) return;
            _nst.data = { ...data, key: want, season };
        } catch (err) {
            if (_nst.want !== want) return;
            Logger.warn('NFL stats table unavailable, showing leader cards', err, 'NFL');
            loadNFLStatLeaders({ fallback: true });
            return;
        }
    }
    try { await fetchNFLSleeperPool(); } catch (err) { Logger.warn('Sleeper pool fetch failed on stats load', err, 'NFL'); }
    if (_nst.want !== want) return;
    displayNFLStats();
}


function displayNFLStats() {
    const grid = document.getElementById('playersGrid');
    const T = NFLStatsTable, cat = T.category(_nst.cat), { parsed, poolIds } = _nst.data;
    const cols = parsed.cols;
    const sortCol = cols.find(c => c.k === _nst.sort) || cols.find(c => c.k === cat.sort) || cols[0];
    if (_nst.sort && _nst.sort !== sortCol.k) _nst.sort = null;
    const dir = (_nst.sort === sortCol.k && _nst.dir) || T.defaultDir(sortCol);
    const base = _nst.perGame ? T.perGame(parsed.rows, cols) : parsed.rows;
    const link = T.linker(_nflPool, _nflSleeperAbbr);
    _nst.view = { cols, sortCol, dir, base, pct: T.percentiles(base, cols, poolIds), link };
    const th = c => {
        const s = c.k === sortCol.k ? ` aria-sort="${dir === 'asc' ? 'ascending' : 'descending'}"` : '';
        return `<th class="nst-th" scope="col" data-sort="${c.k}"${s}><button type="button">${_escHtml(c.l)}</button></th>`;
    };
    grid.innerHTML = `<div class="nst">
        ${_nstHeadHtml(cat)}
        ${_nstLeadersHtml(T.leaders(parsed.rows, cat.id, poolIds), link)}
        ${_nstControlsHtml(cat, parsed.rows)}
        <div class="nst-wrap"><table class="nst-table">
            <thead><tr><th class="nst-rk" scope="col">#</th><th class="nst-name" scope="col">Player</th>${cols.map(th).join('')}</tr></thead>
            <tbody id="nstBody"></tbody>
        </table></div>
        <p class="nst-foot">Source: ESPN, ${_nst.data.season} regular season. Green and red mark the top and bottom quarter among qualified players with ${T.MIN_GP}+ games.</p>
    </div>`;
    _nstRenderBody();
    _nstWire(grid);
    _nstSyncHash();
    document.querySelectorAll('.nav-tab[data-view="nfl-leaders"]').forEach(t => t.classList.add('active'));
}

function _nstHeadHtml(cat) {
    const tabs = NFLStatsTable.CATEGORIES.map(c =>
        `<button type="button" role="tab" class="nst-tab${c.id === cat.id ? ' is-on' : ''}" aria-selected="${c.id === cat.id}" data-nst-cat="${c.id}">${c.label}</button>`).join('');
    return `<div class="nst-head"><h2 class="nst-title">${_nst.data.season} NFL Stats</h2>${freshnessHtml(_nst.data.fetchedAt)}</div>
        <div class="nst-tabs" role="tablist">${tabs}</div>`;
}

function _nstLeadersHtml(groups, link) {
    if (!groups.length) return '';
    return `<div class="nst-leaders">${groups.map(g => `<div class="nst-lead">
        <div class="nst-lead-h">${_escHtml(g.col.l)}</div>
        ${g.top.map((r, i) => { const v = _escHtml(link(r)); return `<a class="nst-lead-r" href="#${v}" data-go="${v}">
            <span class="nst-lead-n">${i + 1}. ${_escHtml(r.name)} <span class="nst-lead-t">${_escHtml(r.team)}</span></span>
            <span class="nst-lead-v">${NFLStatsTable.fmt(g.col, r.v[g.col.k], false)}</span></a>`; }).join('')}
    </div>`).join('')}</div>`;
}

function _nstControlsHtml(cat, rows) {
    const chip = (attr, v, label, on) => `<button type="button" class="nst-chip${on ? ' is-on' : ''}" ${attr}="${v}">${label}</button>`;
    const teams = [...new Set(rows.map(r => r.team).filter(Boolean))].sort();
    let seasons = '';
    for (let y = NFL_STATS_SEASON; y >= NFL_LEADERS_MIN_SEASON; y--) seasons += `<option value="${y}"${y === _nst.data.season ? ' selected' : ''}>${y}</option>`;
    return `<div class="nst-controls">
        <input id="nstSearch" class="nst-search" type="search" placeholder="Find a player" aria-label="Find a player" value="${_escHtml(_nst.q)}">
        <select id="nstTeam" aria-label="Team"><option value="">All teams</option>${teams.map(t => `<option value="${_escHtml(t)}"${t === _nst.team ? ' selected' : ''}>${_escHtml(t)}</option>`).join('')}</select>
        <select id="nstSeason" aria-label="Season">${seasons}</select>
        ${cat.pos.length ? `<span class="nst-group">${chip('data-nst-pos', '', 'All', !_nst.pos)}${cat.pos.map(p => chip('data-nst-pos', p, p, _nst.pos === p)).join('')}</span>` : ''}
        <span class="nst-group">${chip('data-nst-pg', '0', 'Totals', !_nst.perGame)}${chip('data-nst-pg', '1', 'Per game', _nst.perGame)}</span>
        ${cat.toggle ? `<span class="nst-group">${chip('data-nst-q', '1', 'Qualified', _nst.qualified)}${chip('data-nst-q', '0', 'All players', !_nst.qualified)}</span>` : ''}
    </div>`;
}

function _nstRenderBody() {
    const body = document.getElementById('nstBody');
    if (!body || !_nst.view) return;
    const T = NFLStatsTable, { cols, sortCol, dir, base, pct, link } = _nst.view;
    const rows = T.sortRows(T.filterRows(base, { q: _nst.q, team: _nst.team, pos: _nst.pos, cat: _nst.cat }), sortCol.k, dir);
    if (!rows.length) { body.innerHTML = `<tr><td class="nst-empty" colspan="${cols.length + 2}">No players match these filters.</td></tr>`; return; }
    const shown = _nst.showAll ? rows : rows.slice(0, _NST_CAP);
    let html = shown.map((r, i) => {
        const p = pct[r.id] || {}, go = _escHtml(link(r));
        const cells = cols.map(c => {
            const t = T.tier(p[c.k]);
            const cls = `${c.k === sortCol.k ? 'nst-sorted' : ''}${t ? ` nst-${t}` : ''}`.trim();
            return `<td${cls ? ` class="${cls}"` : ''}>${T.fmt(c, r.v[c.k], _nst.perGame)}</td>`;
        }).join('');
        return `<tr data-go="${go}"><td class="nst-rk">${i + 1}</td><th class="nst-name" scope="row"><span class="nst-pl">
            <img src="${_escHtml(r.headshot)}" alt="" loading="lazy" data-hide-on-error>
            <span class="nst-pt"><a class="nst-pn" href="#${go}" data-go="${go}">${_escHtml(r.name)}</a><span class="nst-pm">${_escHtml(r.team)} · ${_escHtml(r.pos)}</span></span>
        </span></th>${cells}</tr>`;
    }).join('');
    if (rows.length > shown.length) html += `<tr><td colspan="${cols.length + 2}"><button type="button" class="nst-more" data-nst-more>Show all ${rows.length} players</button></td></tr>`;
    body.innerHTML = html;
}

function _nstWire(grid) {
    const root = grid.querySelector('.nst');
    root.addEventListener('click', e => {
        const t = e.target;
        const go = t.closest('[data-go]');
        if (go) { e.preventDefault(); navigateTo(go.dataset.go); return; }
        const tab = t.closest('[data-nst-cat]');
        if (tab) { navigateTo(NFLStatsTable.viewFor({ cat: tab.dataset.nstCat })); return; }
        const th = t.closest('[data-sort]');
        if (th) {
            const col = _nst.view.cols.find(c => c.k === th.dataset.sort);
            _nst.dir = col.k === _nst.view.sortCol.k ? (_nst.view.dir === 'asc' ? 'desc' : 'asc') : NFLStatsTable.defaultDir(col);
            _nst.sort = col.k;
            displayNFLStats();
            return;
        }
        const pos = t.closest('[data-nst-pos]');
        if (pos) { _nst.pos = pos.dataset.nstPos; _nst.showAll = false; displayNFLStats(); return; }
        const pg = t.closest('[data-nst-pg]');
        if (pg) { _nst.perGame = pg.dataset.nstPg === '1'; displayNFLStats(); return; }
        const q = t.closest('[data-nst-q]');
        if (q) { _nst.qualified = q.dataset.nstQ === '1'; _nst.showAll = false; loadNFLStats(AppState.currentView); return; }
        if (t.closest('[data-nst-more]')) { _nst.showAll = true; _nstRenderBody(); }
    });
    root.querySelector('#nstSearch').addEventListener('input', e => { _nst.q = e.target.value; _nst.showAll = false; _nstRenderBody(); });
    root.querySelector('#nstTeam').addEventListener('change', e => { _nst.team = e.target.value; _nst.showAll = false; _nstRenderBody(); });
    root.querySelector('#nstSeason').addEventListener('change', e => { _nst.season = Number(e.target.value); _nst.team = ''; loadNFLStats(AppState.currentView); });
}

// Sort and tab live in the hash so a shared link reopens the same table.
function _nstSyncHash() {
    const view = NFLStatsTable.viewFor({ cat: _nst.cat, sort: _nst.sort, dir: _nst.sort ? _nst.view.dir : null });
    AppState.currentView = view;
    if (location.hash === '#' + view) return;
    history.replaceState({ ...(history.state || {}), view }, '', location.pathname + location.search + '#' + view);
}

// ── Team abbr alias: ESPN → Sleeper (Washington + legacy Oakland differ) ──
function _nflSleeperAbbr(abbr) {
    return ({ WSH: 'WAS', OAK: 'LV' })[abbr] || abbr;
}

// ── Player detail (reuses the .player-detail-* component) ─────
async function showNFLPlayerDetail(id) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'player-detail-container';
    grid.style.cssText = '';
    grid.innerHTML = `<div class="skeleton-card" style="min-height:320px"></div>`;
    if (window.setBreadcrumb) setBreadcrumb('nfl-leaders', null);
    try {
        await fetchNFLSleeperPool();
    } catch (err) {
        ErrorHandler.handle(grid, err, () => showNFLPlayerDetail(id), { tag: 'NFL', title: "Couldn't load player" });
        return;
    }
    const p = _nflPoolMap && _nflPoolMap[id];
    if (!p) { ErrorHandler.renderEmptyState(grid, 'Player not found'); return; } // icon arg removed 2026-09-07 -- was already dead
    _renderNFLPlayerDetail(p);
}

function _renderNFLPlayerDetail(p) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'player-detail-container';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-leaders', p.full_name);

    const pos      = p.position || (p.fantasy_positions && p.fantasy_positions[0]) || '';
    const posColor = _NFL_POS_COLOR[pos] || 'var(--accent)';
    const teamColor = getNFLTeamColor(p.team) || posColor;
    const headshot = getNFLSleeperHeadshot(p.player_id);
    const initials = (p.full_name || '').split(' ').map(w => w[0] || '').slice(0, 2).join('');
    const inches   = parseInt(p.height, 10);
    const htStr    = (!isNaN(inches) && inches > 0) ? `${Math.floor(inches / 12)}'${inches % 12}"` : (p.height || '—');
    const teamLogo = p.team ? getNFLTeamLogoUrl(p.team) : null;
    const headshotImg = headshot ? `<img class="player-headshot" src="${headshot}" alt="" loading="lazy" data-hide-on-error>` : '';

    const bio = [
        ['Age',         p.age != null ? p.age : '—'],
        ['Experience',  p.years_exp != null ? (p.years_exp === 0 ? 'Rookie' : `${p.years_exp} yr`) : '—'],
        ['Height',      htStr],
        ['Weight',      p.weight ? p.weight + ' lb' : '—'],
        ['College',     p.college || '—'],
        ['Jersey',      p.number ? '#' + p.number : '—'],
        ['Depth Chart', p.depth_chart_order ? `${p.depth_chart_position || pos} ${p.depth_chart_order}` : '—'],
        ['Status',      p.injury_status || p.status || '—'],
    ].map(([l, v]) =>
        `<div class="player-bio-item"><span class="bio-label">${l}</span><span class="bio-value">${_escHtml(String(v))}</span></div>`
    ).join('');

    const adpBadge = p._adp ? `<span class="player-hero-pos" style="background:${posColor};color:#0b0b0d">#${p._adp} ADP</span>` : '';
    const teamBtn = p.team
        ? `<button onclick="navigateTo('nfl-team-${_escHtml(p.team)}')" style="background:none;border:none;padding:0;color:var(--text-secondary);cursor:pointer;font-size:inherit;font-family:inherit;text-decoration:underline;text-underline-offset:3px">${_escHtml(p.team)}</button>`
        : '<span style="color:var(--text-secondary)">Free Agent</span>';

    const _exp = (typeof p.years_exp === 'number') ? p.years_exp : 1;
    const _rookieSeason = Math.max(2000, NFL_STATS_SEASON - Math.max(0, _exp - 1));
    let _seasonOpts = '';
    for (let _y = NFL_STATS_SEASON; _y >= _rookieSeason; _y--) _seasonOpts += `<option value="${_y}" ${_y === NFL_STATS_SEASON ? 'selected' : ''}>${_y}</option>`;

    const _nflHeader = detailHeader({
        back: { view: 'nfl-leaders', label: 'Stats' },
        actions: [{ label: 'Share', onclick: "window._shareCurrentPage && window._shareCurrentPage()", title: 'Copy link' }],
        avatar: { headshotHtml: headshotImg, initials, accent: teamColor, className: 'nfl-hero-avatar' },
        name: p.full_name,
        chips: [
            { html: `<span class="player-hero-pos" style="background:${_nflAlpha(posColor, 20)};color:${posColor}">${_escHtml(pos)}</span>` },
            { html: `<button class="shc-share-btn" id="nfl-hero-share" aria-label="Share ${_escHtml(p.full_name)}'s stat card" title="Share stat card"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.6" y1="13.5" x2="15.4" y2="17.5"/><line x1="15.4" y1="6.5" x2="8.6" y2="10.5"/></svg></button>` },
            ...(adpBadge ? [{ html: adpBadge }] : []),
            ...(typeof renderFollowStar === 'function' ? [{ html: renderFollowStar('nfl', 'player', p.player_id) }] : []),
        ],
        teamRow: `${teamLogo ? `<img src="${teamLogo}" alt="" class="player-hero-team-logo" loading="lazy" data-hide-on-error>` : ''}${teamBtn}`,
        meta: [`${NFL_FANTASY_SEASON} NFL Season \u00b7 Fantasy profile`],
        slots: [`<div class="player-bio-grid" style="margin-top:0.5rem">${bio}</div>`],
    });

    const _seasonRow = `<div class="detail-season-row">
            <span class="detail-season-label">Stats season</span>
            <select onchange="_nflChangeDetailSeason(this.value)" class="detail-season-select">${_seasonOpts}</select>
        </div>`;
    const _fantasyBody = `<p class="detail-prose">
                ${_escHtml(p.full_name)} enters ${NFL_FANTASY_SEASON} ${p._adp ? `as the <strong>#${p._adp}</strong> player off the board by Sleeper ADP` : 'as an undrafted-tier option'}${p.fantasy_positions && p.fantasy_positions.length ? `, eligible at <strong>${_escHtml(p.fantasy_positions.join(', '))}</strong>` : ''}.${p.depth_chart_order === 1 ? ' Currently atop the depth chart.' : p.depth_chart_order ? ` Listed ${_escHtml((p.depth_chart_position || pos) + ' ' + p.depth_chart_order)} on the depth chart.` : ''}${p.injury_status ? ` <span style="color:var(--color-loss)">Injury watch: ${_escHtml(p.injury_status)}.</span>` : ''}
            </p>
            <p class="detail-note">Fantasy/ADP and depth chart via Sleeper; season stats via ESPN.</p>`;

    grid.innerHTML = `
        ${_nflHeader}
        ${_seasonRow}
        <div class="nlg-layout">
            <div class="nlg-main">
                <div class="stats-card" id="nfl-radar-card" style="display:none">
                    <h2 class="detail-section-title">Stat Profile</h2>
                    <div style="position:relative;height:260px">
                        <canvas id="nfl-player-radar"></canvas>
                    </div>
                </div>
                <div id="nfl-stat-line"></div>
                <div id="nfl-advanced"></div>
                <div id="nfl-gamelog"></div>
                <div id="nfl-career"></div>
                ${detailSection({ title: 'Fantasy Outlook', body: _fantasyBody })}
            </div>
            <aside class="nlg-side">
                <div id="nfl-trophy-case"></div>
            </aside>
        </div>
    `;

    _nflDetailPlayer = p;
    _nflEspnId = null;
    _nflDetailSeason = NFL_STATS_SEASON;
    _nflCareerEspnId = null;
    _loadNFLPlayerStats(p, NFL_STATS_SEASON);
    _loadNFLAdvanced(p, NFL_STATS_SEASON);
    if (typeof initTrophyCase === 'function') initTrophyCase('nfl', p.full_name, 'nfl-trophy-case');
}

let _nflDetailPlayer = null, _nflDetailSeason = null, _nflCareerEspnId = null, _nflEspnId = null, _nflEspnSeason = null;
// Player-detail season switch — drives the stats / game log / advanced cards.
function _nflChangeDetailSeason(season) {
    season = String(season);
    _nflDetailSeason = season;
    const _sel = document.querySelector('#playersGrid select[onchange*="_nflChangeDetailSeason"]');
    if (_sel && String(_sel.value) !== season) _sel.value = season;
    ['nfl-advanced', 'nfl-stat-line', 'nfl-gamelog'].forEach(id => { const e = document.getElementById(id); if (e) { e.className = ''; e.innerHTML = ''; } });
    const _radarCard = document.getElementById('nfl-radar-card');
    if (_radarCard) _radarCard.style.display = 'none';
    if (_nflDetailPlayer) { _loadNFLPlayerStats(_nflDetailPlayer, season); _loadNFLAdvanced(_nflDetailPlayer, season); }
}

// Per-position "headline" stat for the hero share card (P3-027-style, mirrors MLB's
// OPS/ERA choice) -- matched by stat GROUP KEY first, then label, so e.g. a QB's
// rushing "YDS" never gets picked up instead of passing "YDS".
const _NFL_HEADLINE_STAT = {
    QB: { group: 'passing',   label: 'YDS' },
    RB: { group: 'rushing',   label: 'YDS' },
    FB: { group: 'rushing',   label: 'YDS' },
    WR: { group: 'receiving', label: 'YDS' },
    TE: { group: 'receiving', label: 'YDS' },
};

// Stat groups/categories that make sense per position — a QB never shows kicking,
// a kicker never shows receiving. Falls back to the full set if filtering empties it.
const _NFL_STAT_POS = {
    QB:['passing','rushing'],
    RB:['rushing','receiving'], FB:['rushing','receiving'],
    WR:['receiving','rushing'], TE:['receiving','rushing'],
    K:['kicking','scoring'],
    DL:['defense','defensive'], DE:['defense','defensive'], DT:['defense','defensive'], NT:['defense','defensive'],
    LB:['defense','defensive'], DB:['defense','defensive'], CB:['defense','defensive'], S:['defense','defensive'],
};
function _nflStatByPos(items, pos, keyOf) {
    const allow = _NFL_STAT_POS[pos];
    if (!allow) return items;
    const f = items.filter(x => allow.includes(keyOf(x)));
    return f.length ? f : items;
}

// Career year-by-year table (ESPN /api/nflcareer) — season-independent.
// Per-category-key trend stats for the Career section's year-over-year chart
// (mirrors MLB's _MLB_CAREER_TREND_HITTING/_PITCHING pattern). Only the primary
// position-matching category gets a trend -- a QB's Rushing table, e.g., stays
// a plain table, same as it already was.
const _NFL_CAREER_TREND = {
    passing:   [{ key: 'YDS', label: 'YDS', color: '#60a5fa' }, { key: 'TD', label: 'TD', color: '#34d399' }, { key: 'INT', label: 'INT', color: '#f87171' }, { key: 'RTG', label: 'RTG', color: '#a78bfa' }],
    rushing:   [{ key: 'YDS', label: 'YDS', color: '#fb7185' }, { key: 'TD', label: 'TD', color: '#34d399' }, { key: 'AVG', label: 'AVG', color: '#60a5fa' }],
    receiving: [{ key: 'YDS', label: 'YDS', color: '#a78bfa' }, { key: 'TD', label: 'TD', color: '#34d399' }, { key: 'REC', label: 'REC', color: '#60a5fa' }],
};

async function _loadNFLCareer(espnId, pos) {
    if (!espnId) return;
    const host = document.getElementById('nfl-career');
    if (!host) return;
    try {
        const cacheKey = `nfl:career2:${espnId}`;
        let data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/nflcareer?id=${encodeURIComponent(espnId)}`);
            if (!res.ok) return;
            data = await res.json();
            if (data.found) ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
        if (!data.found || !data.categories || !data.categories.length) return;
        if (!document.body.contains(host)) return;

        const cats = _nflStatByPos(data.categories, pos, c => c.name);
        let primaryTrend = null; // { cat, statsRows, pills } for the first eligible category only

        const tables = cats.map((c, idx) => {
            const head = `<th class="nfl-tbl-sticky-head">SZN</th><th class="nfl-tbl-left">TM</th>` +
                (c.labels || []).map(l => `<th>${_escHtml(l)}</th>`).join('');
            const rows = (c.seasons || []).map(sn => `<tr onclick="_nflCareerRowClick('${sn.year}')" style="cursor:pointer">
                <td class="nfl-tbl-sticky-cell">${_escHtml(String(sn.year || ''))}</td>
                <td class="nfl-tbl-muted">${_escHtml(sn.team || '')}</td>
                ${(sn.stats || []).map(v => `<td class="nfl-tbl-center">${_escHtml(String(v))}</td>`).join('')}
            </tr>`).join('');
            const totals = `<tr class="nfl-tbl-totals-row">
                <td class="nfl-tbl-sticky-plain">Career</td><td></td>
                ${(c.totals || []).map(v => `<td class="nfl-tbl-center">${_escHtml(String(v))}</td>`).join('')}
            </tr>`;

            // First category with >=2 seasons and a known trend-stat set gets the
            // year-over-year chart underneath its table (matches MLB's placement).
            const pills = _NFL_CAREER_TREND[c.name];
            let trendHtml = '';
            if (!primaryTrend && pills && c.seasons && c.seasons.length >= 2) {
                const usable = pills.filter(p2 => (c.labels || []).includes(p2.key));
                if (usable.length) {
                    const canvasId = 'nfl-pd-career-trend';
                    const controlsId = 'nfl-career-trend-controls';
                    const btns = usable.map((p2, i) =>
                        `<button class="career-stat-btn${i === 0 ? ' active' : ''}" data-stat="${p2.key}" data-color="${p2.color}">${p2.label}</button>`
                    ).join('');
                    trendHtml = `<div class="career-trend-section">
                        <div class="career-trend-controls" id="${controlsId}">${btns}</div>
                        <div class="chart-wrap chart-wrap--tall" style="margin-top:0.75rem">
                            <canvas id="${canvasId}"></canvas>
                        </div>
                    </div>`;
                    // Zip labels+values into a {LABEL: number} row per season, stripping
                    // display commas ("5,097" -> 5097) -- careerTrend() does a bare
                    // parseFloat, which silently truncates at the first comma otherwise.
                    const statsRows = (c.seasons || []).map(sn => {
                        const stats = {};
                        (c.labels || []).forEach((l, i) => { stats[l] = parseFloat(String(sn.stats?.[i] ?? '').replace(/,/g, '')); });
                        return { season: parseInt(sn.year, 10), stats };
                    });
                    primaryTrend = { canvasId, controlsId, pills: usable, statsRows };
                }
            }

            return `<div class="nfl-tbl-group">
                <div class="nfl-tbl-group-title">${_escHtml(c.displayName)}</div>
                <div class="table-wrapper" style="overflow-x:auto"><table class="stats-table" style="min-width:max-content;white-space:nowrap"><thead><tr>${head}</tr></thead><tbody>${rows}${totals}</tbody></table></div>
                ${trendHtml}
            </div>`;
        }).join('');

        host.className = 'stats-card';
        host.innerHTML = `<h2 class="detail-section-title">Career</h2>${tables}<p class="nfl-tbl-note">Regular season · tap a row to load that season above · Source: ESPN.</p>`;

        if (primaryTrend && window.StatsCharts && StatsCharts.careerTrend) {
            const chronRows = primaryTrend.statsRows.slice().sort((a, b) => a.season - b.season);
            const renderTrend = (statKey, color) => StatsCharts.careerTrend(primaryTrend.canvasId, chronRows, statKey, color);
            renderTrend(primaryTrend.pills[0].key, primaryTrend.pills[0].color);
            const controls = document.getElementById(primaryTrend.controlsId);
            if (controls) {
                controls.addEventListener('click', e => {
                    const btn = e.target.closest('.career-stat-btn');
                    if (!btn) return;
                    controls.querySelectorAll('.career-stat-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    renderTrend(btn.dataset.stat, btn.dataset.color);
                });
            }
        }
    } catch (e) { Logger.warn('NFL career load failed', e, 'NFL'); }
}

const _NFL_STAT_GROUP_COLOR = { passing:'var(--nfl-stat-passing)', rushing:'var(--nfl-stat-rushing)', receiving:'var(--nfl-stat-receiving)', defense:'var(--nfl-stat-defense)', kicking:'var(--nfl-stat-kicking)' };

// Explicit placeholder when the Sleeper->ESPN name match yields no stats, so a
// real player never shows a blank stat area with no explanation (N-1).
function _nflStatsUnavailable(host, name, failed) {
    if (!host || !document.body.contains(host)) return;
    host.className = 'stats-card';
    const why = failed
        ? `ESPN, our stats source, didn't answer. Try again in a few minutes.`
        : `we couldn't match this player to a stats source. This is common for free agents and recent roster moves.`;
    host.innerHTML = `<h2 class="detail-section-title">Season Stats</h2>
        <p style="color:var(--text-muted);font-size:var(--text-sm);margin:0;line-height:1.5">Season stats aren't available for ${_escHtml(name || 'this player')} right now — ${why}</p>`;
}

// Season stat line on the player-detail page. Sleeper has no game stats, so we
// bridge to ESPN via /api/nflplayer (team roster name-match -> athlete stats).
async function _loadNFLPlayerStats(p, season) {
    season = season || NFL_STATS_SEASON;
    const host = document.getElementById('nfl-stat-line');
    if (!host) return;
    if (!p || !p.team) { _nflStatsUnavailable(host, p && p.full_name); return; }
    try {
        const cacheKey = `nfl:pstats3:${p.player_id}:${season}`;
        let data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/nflplayer?name=${encodeURIComponent(p.full_name)}&team=${encodeURIComponent(p.team)}&season=${season}`);
            if (!res.ok) { Logger.warn('NFL player stats fetch ' + res.status, null, 'NFL'); _nflStatsUnavailable(host, p.full_name, true); return; }
            data = await res.json();
            if (!/fetch failed/.test(data.reason || '')) ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
        // Bug found live 2026-09-15: this used to read data.season here (the season the
        // aggregate stat line fell back to, e.g. 2025) instead of the season the user
        // actually selected, on the theory that the game log endpoint was equally empty
        // for the new season so keeping both in sync avoided a stats-2025/gamelog-empty
        // mismatch. That's gone stale -- /api/nflgamelog has its OWN, independent season
        // fallback-free lookup, and real Week 1 2026 games ARE in it (confirmed live:
        // /api/nflgamelog?id=3139477&season=2026 returns a real Mahomes Week 1 game) even
        // though /api/nflplayer's season-aggregate statistics resource hadn't caught up
        // yet. Requesting `season` (not data.season) here means the game log now shows
        // real, available current-season games instead of being needlessly held back to
        // whatever year the aggregate stat line fell back to.
        if (data.espnId) _loadNFLGameLog(data.espnId, season);
        if (data.espnId && _nflCareerEspnId !== data.espnId) { _nflCareerEspnId = data.espnId; _loadNFLCareer(data.espnId, p.position); }
        if (!data.found || !data.groups || !data.groups.length) { _nflStatsUnavailable(host, p.full_name, /fetch failed/.test(data.reason || '')); return; }
        if (!document.body.contains(host)) return;  // user navigated away

        const _statPos = p.position || (p.fantasy_positions && p.fantasy_positions[0]) || '';
        const groupsHtml = _nflStatByPos(data.groups, _statPos, g => g.key).map(g => {
            const color = _NFL_STAT_GROUP_COLOR[g.key] || 'var(--accent)';
            const tiles = g.stats.map(([l, v]) =>
                `<div class="stat-item"><div class="stat-value">${_escHtml(String(v))}</div><div class="stat-label">${_escHtml(l)}</div></div>`).join('');
            return `<div style="margin-bottom:0.9rem">
                <div style="font-size:var(--text-xs);font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:${color};margin-bottom:0.5rem">${_escHtml(g.label)}</div>
                <div class="stats-grid">${tiles}</div>
            </div>`;
        }).join('');

        // Honest, visible callout rather than a quiet header-only label change: the
        // requested season and the season actually returned can differ (the season-
        // aggregate stats resource lags real games by more than a week, see the
        // fallback note in functions/api/nflplayer.js) -- a user who picked 2026 from
        // the dropdown should see why 2025 numbers are showing, not just a small title
        // that reads "2025 Season Stats" easy to miss right after clicking "2026".
        const fellBack = Number(data.season) !== Number(season);
        const fallbackNote = fellBack
            ? `<p style="color:var(--text-secondary);font-size:var(--text-sm);background:var(--bg-interactive);border-radius:var(--radius);padding:0.5rem 0.75rem;margin:0 0 0.75rem">${season} season stats aren't posted by ESPN yet — showing ${data.season} instead.</p>`
            : '';

        host.className = 'stats-card';
        host.innerHTML = `
            <h2 class="detail-section-title">${data.season} Season Stats${data.gp ? ` · ${_escHtml(String(data.gp))} GP` : ''}</h2>
            ${fallbackNote}
            ${groupsHtml}
            <p style="color:var(--text-muted);font-size:var(--text-xs);margin:0.25rem 0 0">Source: ESPN.</p>
        `;

        // Hero share button (mirrors MLB's #mlb-hero-share, P3-027 Phase 2) — only the
        // 5 skill positions this session's Key Metrics/radar work already covers have a
        // defined headline stat; anyone else's button quietly removes itself.
        const heroBtn = document.getElementById('nfl-hero-share');
        if (heroBtn) {
            const headline = _NFL_HEADLINE_STAT[_statPos];
            const grp = headline && data.groups.find(g => g.key === headline.group);
            const stat = grp && grp.stats.find(([l]) => l === headline.label);
            if (headline && stat && typeof shareStatCard === 'function') {
                heroBtn.onclick = () => {
                    shareStatCard({
                        playerId: p.player_id,
                        playerName: p.full_name || '',
                        teamAbbr: p.team || '',
                        position: _statPos,
                        statLabel: `${data.season} ${headline.label}`,
                        statValue: String(stat[1]),
                        rank: null,
                        headshotUrl: getNFLSleeperHeadshot(p.player_id),
                        btn: heroBtn,
                    });
                };
            } else {
                heroBtn.remove();
            }
        }
    } catch (e) { Logger.warn('NFL player stats load failed', e, 'NFL'); _nflStatsUnavailable(host, p.full_name); }
}

// Game-by-game log on the player-detail page (ESPN, via the resolved athlete id).
async function _loadNFLGameLog(espnId, season) {
    if (!espnId) return;
    const host = document.getElementById('nfl-gamelog');
    if (!host) return;
    try {
        const cacheKey = `nfl:gamelog2:${espnId}:${season}`;
        let data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await _espnFetch(`/api/nflgamelog?id=${encodeURIComponent(espnId)}&season=${encodeURIComponent(season)}`);
            if (!res.ok) return;
            data = await res.json();
            if (!/fetch failed/.test(data.reason || '')) ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
        if (!data.found || !data.games || !data.games.length) return;
        if (!document.body.contains(host)) return;

        const cols = data.columns || [];
        const head = `<th class="nfl-tbl-sticky-head">WK</th>` +
            `<th class="nfl-tbl-left">OPP</th><th>RES</th>` +
            cols.map(c => `<th title="${_escHtml(c.full)}">${_escHtml(c.label)}</th>`).join('');
        const rows = data.games.map(gm => {
            const resColor = gm.res === 'W' ? 'var(--color-win)' : gm.res === 'L' ? 'var(--color-loss)' : 'var(--text-muted)';
            const wk = gm.post ? 'P' : (gm.wk != null ? gm.wk : '');
            const statTds = (gm.stats || []).map(v => `<td class="nfl-tbl-center">${_escHtml(String(v))}</td>`).join('');
            return `<tr>
                <td class="nfl-tbl-sticky-cell">${_escHtml(String(wk))}</td>
                <td class="nfl-opp-cell">${gm.atVs === '@' ? '@' : 'vs'} <strong>${_escHtml(gm.opp)}</strong></td>
                <td class="nfl-res-cell"><span class="nfl-res" style="--rc:${resColor}">${_escHtml(gm.res)}</span> <span class="nfl-res-score">${_escHtml(gm.score)}</span></td>
                ${statTds}
            </tr>`;
        }).join('');

        host.className = 'stats-card';
        host.innerHTML = `
            <h2 class="detail-section-title">${data.season} Game Log</h2>
            <div id="nfl-gl-chart-wrap" class="nfl-gl-chart-host"><canvas id="nfl-gl-chart"></canvas></div>
            <div class="table-wrapper" style="overflow-x:auto">
                <table class="stats-table" style="min-width:max-content;white-space:nowrap">
                    <thead><tr>${head}</tr></thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
            <p class="nfl-tbl-note nfl-tbl-note--gl">Game-by-game · Source: ESPN.</p>`;
        const _glChart = (window.StatsCharts && StatsCharts.nflGameTrend) ? StatsCharts.nflGameTrend('nfl-gl-chart', data.games, data.columns) : null;
        if (!_glChart) { const w = document.getElementById('nfl-gl-chart-wrap'); if (w) w.remove(); }
    } catch (e) { Logger.warn('NFL game log load failed', e, 'NFL'); }
}

const _NFL_NGS_LABEL = { receiving: 'receivers', passing: 'passers', rushing: 'rushers' };

// Advanced metrics card (Next Gen Stats via nflverse) with league percentile bars.
async function _loadNFLAdvanced(p, season) {
    if (!p || !p.full_name) return;
    season = season || NFL_STATS_SEASON;
    const host = document.getElementById('nfl-advanced');
    if (!host) return;
    const pos = p.position || (p.fantasy_positions && p.fantasy_positions[0]) || '';
    if (!['QB', 'RB', 'FB', 'WR', 'TE'].includes(pos)) return;  // NGS covers skill positions only
    try {
        const cacheKey = `nfl:adv:${p.player_id}:${season}`;
        let data = ApiCache.get(cacheKey);
        if (!data) {
            const res = await fetch(`/api/nfladv?name=${encodeURIComponent(p.full_name)}&team=${encodeURIComponent(p.team || '')}&pos=${encodeURIComponent(pos)}&season=${season}`);
            if (!res.ok) return;
            data = await res.json();
            ApiCache.set(cacheKey, data, ApiCache.TTL.DAILY);
        }
        if (!data.found || !data.metrics || !data.metrics.length) return;
        if (!document.body.contains(host)) return;

        const fmt = v => { const n = +v; if (!isFinite(n)) return '—'; return Number.isInteger(n) ? String(n) : n.toFixed(1); };
        const ord = n => (n % 10 === 1 && n % 100 !== 11) ? 'st' : (n % 10 === 2 && n % 100 !== 12) ? 'nd' : (n % 10 === 3 && n % 100 !== 13) ? 'rd' : 'th';
        const pool = _NFL_NGS_LABEL[data.type] || 'players';
        const rows = data.metrics.map(m => {
            const display = `${_escHtml(fmt(m.value))}${m.unit ? ` <span style="font-size:0.7em;color:var(--text-muted)">${_escHtml(m.unit)}</span>` : ''}`;
            if (m.pct == null) {
                return `<div class="pct-row pct-row--plain"><span class="pct-label">${_escHtml(m.label)}</span><span class="pct-value">${display}</span></div>`;
            }
            const color = (typeof _pctColor === 'function') ? _pctColor(m.pct) : 'var(--accent)';
            return `<div class="pct-row" role="img" aria-label="${_escHtml(m.label)}: ${m.pct}${ord(m.pct)} percentile of qualified ${_escHtml(pool)}" title="${m.pct}${ord(m.pct)} percentile of qualified ${_escHtml(pool)}">
                <span class="pct-label">${_escHtml(m.label)}</span>
                <div class="pct-track"><div class="pct-fill" style="width:${m.pct}%;background:${color}"></div><span class="pct-bubble" style="left:${m.pct}%;background:${color}">${m.pct}</span></div>
                <span class="pct-value">${display}</span>
            </div>`;
        }).join('');

        const _reqSeason = Number(season) || NFL_STATS_SEASON;
        const _ngsGap = data.season ? _reqSeason - Number(data.season) : 0;
        // Visible callout, not just a caption suffix -- mirrors the treatment
        // b7a6fc3 gave the season-aggregate stats card for the same class of
        // fallback. Worded by gap size: confirmed live 2026-09-18 that
        // nflverse's 2025/2026 NGS files don't exist yet (both 404) and 2024's
        // file is a 616-byte stub this function's own >100-row guard correctly
        // rejects, so the real fallback right now is a full 3 seasons back
        // (2023) -- a flat "(latest available)" reads the same for a 1-year
        // gap and a 3-year one, which understates how stale this actually is.
        const _ngsNote = _ngsGap > 0
            ? `<p style="color:var(--text-secondary);font-size:var(--text-sm);background:var(--bg-interactive);border-radius:var(--radius);padding:0.5rem 0.75rem;margin:0 0 0.75rem">${_reqSeason} Next Gen Stats aren't published yet — showing ${data.season}${_ngsGap > 1 ? `, the most recent complete season nflverse has released` : ' instead'}.</p>`
            : '';
        host.className = 'stats-card';
        host.innerHTML = `
            <h2 class="detail-section-title">Key Metrics · Next Gen Stats</h2>
            ${_ngsNote}
            ${rows}
            <p class="pct-caption">${data.season} season · percentile vs ${data.qualifiedPlayers} qualified ${_escHtml(pool)} · red = elite · Data via nflverse Next Gen Stats (CC-BY)</p>`;

        // Stat Profile radar — same NGS metrics as the percentile bars above,
        // just plotted as a shape instead of a list (mirrors MLB's Stat Profile card).
        // Needs >=3 real (non-null-pct) axes to be a meaningful polygon.
        const radarCard = document.getElementById('nfl-radar-card');
        const _radarAxes = data.metrics.filter(m => m.pct != null).length;
        if (radarCard && _radarAxes >= 3 && window.StatsCharts && StatsCharts.nflRadar) {
            const radarColor = getNFLTeamColor(p.team) || 'var(--accent)';
            radarCard.style.display = '';
            StatsCharts.nflRadar('nfl-player-radar', [{
                label: p.full_name,
                color: radarColor,
                metrics: data.metrics,
            }]);
        }
    } catch (e) { Logger.warn('NFL advanced stats load failed', e, 'NFL'); }
}

// ── Team detail (header + roster grouped by position) ─────────
// N-16 (2026-08-02): 9 individual-position groups, broadcast-familiar order,
// instead of the original 3 broad units — lets a fan answer "who's their WR2"
// without scanning a mixed 18-player Offense list. Each entry's 2nd element
// is a "side" tag ('off'/'def'/'st') so the hero fact grid (below) can still
// roll these up into Offense/Defense/Special-Teams counts without hardcoding
// array indices against a group list that's no longer 3 long.
const _NFL_ROSTER_GROUPS = [
    ['QB', ['QB'], 'off'],
    ['RB', ['RB', 'FB'], 'off'],
    ['WR', ['WR'], 'off'],
    ['TE', ['TE'], 'off'],
    ['OL', ['OL', 'OT', 'T', 'G', 'OG', 'C'], 'off'],
    ['DL', ['DL', 'DE', 'DT', 'NT'], 'def'],
    ['LB', ['LB'], 'def'],
    ['DB', ['DB', 'CB', 'S'], 'def'],
    ['K/P', ['K', 'P', 'LS'], 'st'],
];

// Per-team schedule (recent results + upcoming games) for the team-detail page's
// Recent Games / Upcoming cards (P-parity: brings MLB's showMLBTeamDetail click-a-
// team-see-recent-games capability to NFL). ESPN's /teams/{abbr}/schedule mirrors
// the same site.web.api.espn.com family already proxied for /teams and /leaders —
// with no season/seasontype params it returns whatever ESPN considers the "current"
// slate (live-confirmed 2026-08-16: preseason right now returns exactly this team's
// 3 preseason games, both played and upcoming; a completed regular season returns
// all 17 games with real scores). That single call covers both halves of the feature
// without any phase branching on our side — same "let the data drive it" convention
// _mlbTeamOddsBio and the roster-stats fallback already use elsewhere in this file.
async function fetchNFLTeamSchedule(abbr) {
    const data = await espnNFLFetch(`/teams/${abbr}/schedule`, {}, ApiCache.TTL.SHORT);
    return (data.events || []).map(ev => {
        const comp = ev.competitions?.[0];
        if (!comp) return null;
        const home = comp.competitors?.find(c => c.homeAway === 'home');
        const away = comp.competitors?.find(c => c.homeAway === 'away');
        const isHome = home?.team?.abbreviation === abbr;
        const me  = isHome ? home : away;
        const opp = isHome ? away : home;
        return {
            id:        ev.id,
            date:      ev.date,
            // ESPN parks an unscheduled kickoff at midnight Eastern with
            // timeValid false; the page says TBD instead of "12:00 AM".
            tbd:       comp.timeValid === false || ev.timeValid === false,
            isHome,
            completed: !!comp.status?.type?.completed,
            live:      comp.status?.type?.state === 'in',
            venue:     comp.venue?.fullName || '',
            oppAbbr:   opp?.team?.abbreviation || '?',
            oppLogo:   opp?.team?.logos?.[0]?.href || getNFLTeamLogoUrl(opp?.team?.abbreviation),
            myScore:   me?.score?.value  ?? null,
            oppScore:  opp?.score?.value ?? null,
        };
    }).filter(Boolean);
}

async function showNFLTeamDetail(abbr) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'player-detail-container';
    grid.style.cssText = '';
    grid.innerHTML = `<div class="skeleton-card" style="min-height:360px"></div>`;
    if (window.setBreadcrumb) setBreadcrumb('nfl-teams', null);
    try {
        if (!AppState.nflTeams.length) AppState.nflTeams = await fetchNFLTeams();
    } catch (err) {
        ErrorHandler.handle(grid, err, () => showNFLTeamDetail(abbr), { tag: 'NFL', title: "Couldn't load team" });
        return;
    }
    // Every source below is optional: a failed one drops its module, never the page.
    const soft = (p, what) => p.catch(err => { Logger.warn(`${what} failed (team page)`, err, 'NFL'); return null; });
    const season = NFL_STATS_SEASON;
    const view = AppState.currentView;
    const [, schedule, games, teamStats, ...lists] = await Promise.all([
        soft(fetchNFLSleeperPool(), 'Sleeper pool'),
        soft(fetchNFLTeamSchedule(abbr), 'Team schedule'),
        soft(fetchNFLSeasonGames(), 'League games'),
        soft(_nflTeamStatsLeague(season), 'Team stats'),
        ..._NFL_TEAM_LEADER_CATS.map(c => soft(_nstFetch(NFLStatsTable.category(c), season, false), `${c} leaders`)),
    ]);
    if (AppState.currentView !== view) return;
    const byCat = {};
    _NFL_TEAM_LEADER_CATS.forEach((c, i) => { byCat[c] = lists[i]; });
    _renderNFLTeamDetail(abbr, { schedule: schedule || [], games: games || [], teamStats, lists: byCat });
}

const _NFL_TEAM_LEADER_CATS = ['passing', 'rushing', 'receiving'];

// Conference/division is stable NFL data, not in the ESPN team payload and empty
// in the offseason standings — a small static map keeps the team hero populated year-round.
const _NFL_DIVISIONS = {
    BUF:'AFC East', MIA:'AFC East', NE:'AFC East', NYJ:'AFC East',
    BAL:'AFC North', CIN:'AFC North', CLE:'AFC North', PIT:'AFC North',
    HOU:'AFC South', IND:'AFC South', JAX:'AFC South', TEN:'AFC South',
    DEN:'AFC West', KC:'AFC West', LV:'AFC West', LAC:'AFC West',
    DAL:'NFC East', NYG:'NFC East', PHI:'NFC East', WSH:'NFC East',
    CHI:'NFC North', DET:'NFC North', GB:'NFC North', MIN:'NFC North',
    ATL:'NFC South', CAR:'NFC South', NO:'NFC South', TB:'NFC South',
    ARI:'NFC West', LAR:'NFC West', SF:'NFC West', SEA:'NFC West',
};

// Shared team Game Log (NBA, NCAAF). Splits an ESPN /teams/{id}/schedule
// event list into the last `nRecent` finished games (newest first), the next
// `nNext` unfinished ones (live included), and a newest-first log of
// regular-season finals with margin and running record.
function _espnTeamGames(events, teamId, nRecent = 5, nNext = 3) {
    const rows = (events || []).map(ev => {
        const comp = ev.competitions && ev.competitions[0];
        if (!comp) return null;
        const comps = comp.competitors || [];
        const me = comps.find(c => String(c.id || (c.team && c.team.id)) === String(teamId));
        const opp = comps.find(c => c !== me);
        if (!me || !opp) return null;
        const st = (comp.status && comp.status.type) || {};
        const ot = opp.team || {};
        const score = c => (c.score && c.score.value != null) ? Number(c.score.value) : null;
        return {
            id: ev.id, date: ev.date, isHome: me.homeAway === 'home', neutral: comp.neutralSite === true,
            oppAbbr: ot.abbreviation || '', oppName: ot.displayName || '',
            oppLogo: (ot.logos && ot.logos[0] && ot.logos[0].href) || '',
            done: !!st.completed, live: st.state === 'in',
            reg: !ev.seasonType || ev.seasonType.type === 2,
            my: score(me), opp: score(opp), won: me.winner === true,
        };
    }).filter(Boolean);
    const t = r => (r.date ? new Date(r.date).getTime() : 0);
    let w = 0, l = 0;
    const log = rows.filter(r => r.done && r.reg && r.my != null && r.opp != null).sort((a, b) => t(a) - t(b)).map(r => {
        if (r.won) w++; else l++;
        return { ...r, margin: r.my - r.opp, record: `${w}-${l}` };
    }).reverse();
    return {
        recent: rows.filter(r => r.done).sort((a, b) => t(b) - t(a)).slice(0, nRecent),
        upcoming: rows.filter(r => !r.done).sort((a, b) => t(a) - t(b)).slice(0, nNext),
        log,
    };
}

// W-L, per-game points for/against/margin, and high/low points scored and
// allowed over the newest `n` games of a newest-first log (n = null: season).
function _teamSplit(log, n) {
    const g = n == null ? log : log.slice(0, n);
    if (!g.length) return null;
    const sum = f => g.reduce((s, r) => s + f(r), 0);
    const per = v => Math.round((v / g.length) * 10) / 10;
    const w = g.filter(r => r.won).length;
    const my = g.map(r => r.my), opp = g.map(r => r.opp);
    return {
        n: g.length, w, l: g.length - w, pf: per(sum(r => r.my)), pa: per(sum(r => r.opp)), margin: per(sum(r => r.margin)),
        pfHi: Math.max(...my), pfLo: Math.min(...my), paHi: Math.max(...opp), paLo: Math.min(...opp),
    };
}

const _teamSigned = v => (v > 0 ? '+' : v < 0 ? '\u2212' : '') + Math.abs(v).toFixed(Number.isInteger(v) ? 0 : 1);

function _teamGameLogCard(log, { gamePrefix }) {
    if (!log.length) return `<div class="stats-card" style="grid-column:1/-1"><h2 class="detail-section-title">Game Log</h2><div class="team-empty">No games played yet this season.</div></div>`;
    const spans = [['Last 5', 5], ['Last 10', 10], ['Season', null]]
        .filter(([, n]) => n == null || log.length > n)
        .map(([label, n]) => [label, _teamSplit(log, n)]);
    const splitRows = spans.map(([label, s]) => `<tr><td class="gl-l">${label}</td><td>${s.w}-${s.l}</td><td>${s.pf.toFixed(1)}</td><td>${s.pa.toFixed(1)}</td><td style="color:${s.margin >= 0 ? 'var(--color-win)' : 'var(--color-loss)'}">${_teamSigned(s.margin)}</td></tr>`).join('');
    const season = _teamSplit(log, null);
    const row = g => {
        let day = '';
        try { day = new Date(g.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); } catch (_) {}
        return `<tr class="roster-row--clickable" role="button" tabindex="0" onclick="navigateTo('${_escHtml(gamePrefix + String(g.id))}')" onkeydown="if(event.key==='Enter')this.click()">
            <td class="gl-l">${_escHtml(day)}</td>
            <td class="gl-l">${g.isHome || g.neutral ? 'vs' : '@'} <span title="${_escHtml(g.oppName)}">${_escHtml(g.oppAbbr)}</span>${g.neutral ? ' <span title="Neutral site">(N)</span>' : ''}</td>
            <td style="font-family:var(--font-mono)"><span class="${g.won ? 'gl-res--w' : 'gl-res--l'}">${g.won ? 'W' : 'L'}</span> ${g.my}-${g.opp}</td>
            <td style="font-family:var(--font-mono)">${_teamSigned(g.margin)}</td>
            <td>${g.record}</td></tr>`;
    };
    const table = rows => `<div class="table-wrapper" style="overflow-x:auto"><table class="stats-table gl-table gl-table--compact" style="white-space:nowrap"><thead><tr><th class="gl-l">Date</th><th class="gl-l">Opp</th><th>Result</th><th>Margin</th><th>Record</th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`;
    const SHOWN = 10;
    const rest = log.length > SHOWN
        ? `<details style="margin-top:0.5rem"><summary style="cursor:pointer;color:var(--text-secondary);font-size:var(--text-sm)">All ${log.length} games</summary>${table(log.slice(SHOWN))}</details>`
        : '';
    return `<div class="stats-card" style="grid-column:1/-1"><h2 class="detail-section-title">Game Log</h2>
        <div class="table-wrapper" style="overflow-x:auto;margin-bottom:0.5rem"><table class="stats-table gl-table gl-table--compact" style="white-space:nowrap"><thead><tr><th></th><th>W-L</th><th title="Points per game">PF/G</th><th title="Points allowed per game">PA/G</th><th title="Average margin">Margin</th></tr></thead><tbody>${splitRows}</tbody></table></div>
        <p class="detail-note" style="margin:0 0 0.75rem">Season high/low: scored <span style="font-family:var(--font-mono)">${season.pfHi}/${season.pfLo}</span> · allowed <span style="font-family:var(--font-mono)">${season.paHi}/${season.paLo}</span></p>
        ${table(log.slice(0, SHOWN))}${rest}
        <p class="detail-note" style="margin-top:0.5rem">Regular season, newest first. (N) is a neutral site. Margin is points scored minus points allowed.</p></div>`;
}

// Generic, sport-agnostic team landing page (P3-030). Feed it a normalized model
// and NHL/NBA can reuse it; team color drives accents via the --team custom prop.
function _renderTeamPage(m) {
    const esc = _escHtml;
    const color = m.teamColor || 'var(--accent)';
    const logo = m.logo;
    const initials = s => (s || '').split(' ').map(w => w[0] || '').slice(0, 2).join('');

    // Hero — mirrors MLB _mlbTeamHeader: chipped avatar + bio-grid facts.
    const skip = new Set(['Division', 'Conference']); // shown in the meta line already
    const factItems = [];
    if (m.record) factItems.push(`<div class="player-bio-item"><span class="bio-label">Record</span><span class="bio-value" style="font-weight:800">${esc(m.record)}</span></div>`);
    (m.facts || []).forEach(f => { if (skip.has(f.label)) return; factItems.push(`<div class="player-bio-item"><span class="bio-label">${esc(f.label)}</span><span class="bio-value">${esc(String(f.value))}</span></div>`); });
    const factGrid = factItems.length ? `<div class="player-bio-grid" style="margin-top:0.75rem">${factItems.join('')}</div>` : '';

    const header = `
        <div class="player-detail-header" style="background:var(--bg-card);border-top:3px solid ${color}88">
            <button class="back-button" onclick="navigateTo('${m.backView}')">← ${esc(m.backLabel || 'Back')}</button>
            <div class="player-hero">
                <div class="player-detail-avatar" style="background:${color}cc;color:#fff;font-size:var(--text-2xl);font-weight:800">
                    ${logo ? `<img class="player-headshot player-headshot--detail" src="${esc(logo)}" alt="${esc(m.name)}" loading="lazy" style="object-fit:contain;object-position:center;padding:10px" data-hide-on-error>` : esc(m.abbr || '?')}
                </div>
                <div class="player-hero-info">
                    <div class="player-hero-top">
                        <h1 class="player-detail-name">${esc(m.name)}</h1>
                        ${m.abbr ? `<span class="player-hero-pos">${esc(m.abbr)}</span>` : ''}
                        ${(m.sport && m.abbr && typeof renderFollowStar === 'function') ? renderFollowStar(m.sport, 'team', m.abbr) : ''}
                    </div>
                    ${m.division ? `<p class="player-detail-meta" style="color:var(--color-text-secondary)">${esc(m.division)}</p>` : ''}
                    ${m.seasonLabel ? `<p class="player-detail-meta" style="color:var(--color-text-muted)">${esc(m.seasonLabel)}</p>` : ''}
                    ${factGrid}
                </div>
            </div>
        </div>`;

    // Team Record card — mirrors MLB's Team Batting/Team Pitching card
    // (_mlbTeamStatsCard): a .stats-card of .player-bio-item chips positioned
    // right after the header, before roster/assets. Omitted entirely when the
    // caller has no recordChips (standings lookup missed, or nothing real to
    // show yet) — same graceful-omit convention as MLB's.
    const recordCard = (m.recordChips && m.recordChips.length)
        ? `<div class="stats-card" style="grid-column:1/-1">
            <h3 class="detail-section-title">Team Record${m.recordSeasonLabel ? ` <span class="team-section__count">${esc(m.recordSeasonLabel)}</span>` : ''}</h3>
            <div class="player-bio-grid" style="margin-top:0.5rem">${m.recordChips.map(([lbl, val]) =>
                `<div class="player-bio-item"><span class="bio-label">${esc(lbl)}</span><span class="bio-value">${esc(String(val))}</span></div>`
            ).join('')}</div>
        </div>`
        : '';

    const assets = (m.assets || []).map(a =>
        `<button class="team-asset" style="--pc:${a.posColor}" onclick="navigateTo('${m.playerPrefix}${a.id}')">
            <div class="team-asset__av">${a.headshot ? `<img src="${esc(a.headshot)}" alt="" loading="lazy" data-hide-on-error>` : ''}</div>
            <div class="team-asset__name">${esc(a.name)}</div>
            <div class="team-asset__meta">${esc(a.pos)}${a.number ? ' · #' + esc(String(a.number)) : ''}</div>
            ${a.adp ? `<div class="team-asset__adp">#${esc(String(a.adp))} ADP</div>` : ''}
            ${a.injury ? `<div class="team-asset__inj">${esc(a.injury)}</div>` : ''}
        </button>`
    ).join('');
    const assetsCard = assets ? `<div class="stats-card" style="grid-column:1/-1;--team:${color}"><h3 class="detail-section-title">${esc(m.assetsTitle || 'Top Fantasy Assets')} <span class="team-section__count">${esc(m.assetsCountLabel || 'by ADP')}</span></h3><div class="team-assets">${assets}</div></div>` : '';

    const groups = (m.groups || []).map(grp => {
        if (!grp.players.length) return '';
        const rows = grp.players.map(p =>
            `<div class="roster-row" role="button" tabindex="0" style="cursor:pointer" onclick="navigateTo('${m.playerPrefix}${p.id}')" onkeydown="if(event.key==='Enter')this.click()">
                <div class="roster-avatar" style="background:${color}cc;position:relative;overflow:hidden">
                    ${p.headshot ? `<img src="${esc(p.headshot)}" alt="" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%;z-index:1" data-hide-on-error>` : ''}
                    <span style="position:relative">${esc(initials(p.name))}</span>
                </div>
                <div class="roster-info">
                    <span class="roster-name">${esc(p.name)}${p.starter ? ` <span style="color:${color}" title="Projected starter">${_iconSvg('star', 12)}</span>` : ''}${p.injury ? ` <span class="roster-il-badge${_nflInjurySeverityClass(p.injury)}">${esc(p.injury)}</span>` : ''}</span>
                    <span class="roster-meta">${esc(p.pos)}${p.number ? ' · #' + esc(String(p.number)) : ''}</span>
                </div>
            </div>`
        ).join('');
        return `<h3 class="detail-section-title" style="font-size:var(--text-base);margin-top:1.1rem">${esc(grp.label)} <span class="team-section__count">${grp.players.length}</span></h3><div class="roster-list">${rows}</div>`;
    }).join('');
    // Phase 2 competitor-feature pass ("depth chart quick-view"): this roster
    // was already grouped by position and sorted by depth_chart_order with a
    // starter star (see the sortFn/groups computation in _renderNFLTeamDetail)
    // -- it's functionally a depth chart already, just never labeled or
    // explained as one. Rather than build a near-duplicate second view, this
    // relabels the existing section and adds a visible legend (the star
    // previously only had a hover tooltip, invisible on touch devices).
    const rosterHead = m.rosterTitle
        ? `<h2 class="detail-section-title">${esc(m.rosterTitle)}</h2>${m.rosterCaption ? `<p class="pct-caption" style="margin:-0.4rem 0 0.6rem">${esc(m.rosterCaption)}</p>` : ''}`
        : `<h2 class="detail-section-title">Depth Chart</h2><p class="pct-caption" style="margin:-0.4rem 0 0.6rem">Grouped by position, ordered by depth chart · <span style="color:${color}">${_iconSvg('star', 12)}</span> = starter</p>`;
    const rosterCard = groups
        ? `<div class="stats-card mlb-roster-card" style="grid-column:1/-1">${rosterHead}${groups}</div>`
        : (m.rosterEmpty ? `<div class="stats-card" style="grid-column:1/-1"><h2 class="detail-section-title">Roster</h2><p style="color:var(--color-text-muted);text-align:center;padding:2rem">${esc(m.rosterEmpty)}</p></div>` : '');

    const storiesHost = m.storiesSport ? '<div class="nfl-team-stories" id="nflTeamStories" style="grid-column:1/-1"></div>' : '';
    return `${header}${recordCard}${m.scheduleHtmlTop || ''}${assetsCard}${rosterCard}${m.scheduleHtml || ''}${storiesHost}`;
}

// SportStrata Stories whose subject is this team (D-166; storiesAboutTeam in
// js/news.js). Shared by the NFL, NCAAF and NBA team pages. `norm` maps a
// frontmatter team code to the page's key, for sports whose stories spell
// one team more than one way (NBA: SAS and SA).
async function _loadTeamStories(sport, abbr, norm) {
    const host = document.getElementById('nflTeamStories');
    if (!host || typeof fetchStoriesIndex !== 'function') return;
    if (typeof Clips !== 'undefined') Clips.place(host, { sport, teams: [abbr], norm });
    const stories = storiesAboutTeam(await fetchStoriesIndex(sport), abbr, norm).slice(0, 3);
    if (!host.isConnected) return;
    if (!stories.length) { host.remove(); return; }
    host.innerHTML = storiesBlockHtml(stories, 'SportStrata Stories', sport);
}

// The NFL registration for the shared team-page shell (js/teamPage.js). All
// NFL specifics live here and in the adapter below, never in the shell.
TeamPage.register({
    sport: 'nfl',
    leaders: [
        { key: 'passing',   label: 'Passing',   stat: 'passing.passingYards',     unit: 'YDS' },
        { key: 'rushing',   label: 'Rushing',   stat: 'rushing.rushingYards',     unit: 'YDS' },
        { key: 'receiving', label: 'Receiving', stat: 'receiving.receivingYards', unit: 'YDS' },
    ],
    stateStats: [
        { key: 'ppg',    label: 'PTS / G',         better: 'high', d: 1, source: 'pf/g' },
        { key: 'papg',   label: 'PTS ALLOWED / G', better: 'low',  d: 1, source: 'pa/g' },
        { key: 'diff',   label: 'POINT DIFF',      better: 'high', signed: true, source: 'diff' },
        { key: 'toDiff', label: 'TURNOVER DIFF',   better: 'high', signed: true },
        { key: 'ypg',    label: 'YDS / G',         better: 'high', d: 1 },
        { key: 'yapg',   label: 'YDS ALLOWED / G', better: 'low',  d: 1 },
    ],
    edges: [
        { off: 'ppg', def: 'papg', offLabel: 'scoring offense', defLabel: 'scoring defense' },
        { off: 'ypg', def: 'yapg', offLabel: 'total offense',   defLabel: 'total defense' },
    ],
    rosterGroups: [{ key: 'off', label: 'Offense' }, { key: 'def', label: 'Defense' }, { key: 'st', label: 'Special Teams' }],
    standingsScope: 'group',
    standingsCut: { after: 1, label: 'Division title' },
    conferenceCut: 7,
    formWindow: 5,
    backView: 'nfl-teams', backLabel: 'Teams',
    gameRoute: id => `nfl-game-${id}`,
    teamRoute: abbr => `nfl-team-${abbr}`,
    playerRoute: id => `nfl-player-${id}`,
    injuryClass: s => _nflInjurySeverityClass(s),
    rosterTitle: 'Depth Chart',
    rosterCaption: 'Grouped by position, ordered by depth chart. Star = projected starter.',
    rosterEmpty: 'Roster data unavailable for this team right now.',
    stateReceipt: 'Points from every final regular-season game; yards and turnovers from ESPN team stats. Ranks among all 32 teams, ties share a rank',
    leadersReceipt: 'Season yards. Rank is among every player with a stat in that category (ESPN).',
});

// League-wide team stats in one call: ESPN's byteam table, open CORS like
// byathlete, so the Cloudflare block (D-176) never touches it. Each team has
// an own split and an opponent split (splitId 900).
const _NFL_BYTEAM = 'https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/statistics/byteam';

function _nflParseTeamStats(json) {
    const names = {};
    ((json && json.categories) || []).forEach(c => { names[c.name] = c.names || []; });
    const out = { toDiff: {}, ypg: {}, yapg: {} };
    ((json && json.teams) || []).forEach(t => {
        const abbr = t.team && t.team.abbreviation;
        if (!abbr) return;
        const val = (cat, field, opp) => {
            const c = (t.categories || []).find(x => x.name === cat && (String(x.splitId) === '900') === opp);
            const i = (names[cat] || []).indexOf(field);
            const v = c && i >= 0 ? Number(c.values[i]) : NaN;
            return Number.isFinite(v) ? v : null;
        };
        if (!val('general', 'gamesPlayed', false)) return;
        const set = (k, v) => { if (v != null) out[k][abbr] = v; };
        set('toDiff', val('miscellaneous', 'turnOverDifferential', false));
        set('ypg', val('passing', 'netYardsPerGame', false));
        set('yapg', val('passing', 'netYardsPerGame', true));
    });
    return out;
}

async function _nflTeamStatsLeague(season) {
    const key = `nfl:byteam:${season}`;
    const hit = ApiCache.get(key);
    if (hit) return hit;
    const res = await fetch(`${_NFL_BYTEAM}?region=us&lang=en&contentorigin=espn&seasontype=2&season=${season}`);
    if (!res.ok) throw new Error(`NFL team stats ${res.status}`);
    const parsed = _nflParseTeamStats(await res.json());
    if (!Object.keys(parsed.ypg).length) throw new Error('NFL team stats: no teams');
    parsed.fetchedAt = Date.now();
    const live = season === NFL_STATS_SEASON && !_nflIsOffseason();
    ApiCache.set(key, parsed, live ? ApiCache.TTL.SHORT : ApiCache.TTL.DAILY);
    return parsed;
}

function _renderNFLTeamDetail(abbr, d) {
    const grid = document.getElementById('playersGrid');
    grid.className = 'player-detail-container';
    grid.style.cssText = '';

    const team = (AppState.nflTeams || []).find(t => t.abbr === abbr)
        || { abbr, name: abbr, logo: getNFLTeamLogoUrl(abbr), color: '#334155' };
    if (window.setBreadcrumb) setBreadcrumb('nfl-teams', team.name || abbr);
    const sAbbr  = _nflSleeperAbbr(abbr);
    // `p.active` is Sleeper's "still rostered somewhere in the league" flag and
    // stays true for players on IR; `status: 'Inactive'` is the IR marker
    // (live-verified 2026-08-31). IR players surface on the Injury Report.
    const roster = Object.values(_nflPoolMap || {})
        .filter(p => p && p.active && p.status !== 'Inactive' && p.team === sAbbr && p.position && p.position !== 'DEF');
    const sortFn = (a, b) =>
        (a.depth_chart_order || 99) - (b.depth_chart_order || 99) ||
        (a.search_rank || 1e9) - (b.search_rank || 1e9) ||
        (a.full_name || '').localeCompare(b.full_name || '');
    const groups = _NFL_ROSTER_GROUPS.map(([label, positions, side]) => ({
        label, side,
        players: roster.filter(p => positions.includes(p.position)).sort(sortFn).map(p => ({
            id: p.player_id, name: p.full_name, pos: p.position, number: p.number,
            starter: p.depth_chart_order === 1, injury: p.injury_status,
            headshot: getNFLSleeperHeadshot(p.player_id),
        })),
    }));

    const teams = Object.keys(_NFL_DIVISIONS).map(a => {
        const t = (AppState.nflTeams || []).find(x => x.abbr === a) || {};
        return { abbr: a, name: t.name || a, logo: t.logo || getNFLTeamLogoUrl(a), group: _NFL_DIVISIONS[a], conf: _NFL_DIVISIONS[a].split(' ')[0] };
    });
    const cfg = TeamPage.config('nfl');
    const players = {};
    cfg.leaders.forEach(l => {
        const list = d.lists[l.key];
        if (list) players[l.key] = list.rows.map(r => ({ id: r.id, name: r.name, team: r.team, headshot: r.headshot, value: r.v[l.stat] }));
    });
    const stamps = [d.teamStats && d.teamStats.fetchedAt, ...Object.values(d.lists).map(x => x && x.fetchedAt)].filter(Boolean);
    const ts = d.teamStats || {};

    const model = TeamPage.build('nfl', {
        team: { abbr, name: team.name, logo: team.logo, color: team.color },
        teams, games: d.games, schedule: d.schedule,
        metrics: { toDiff: ts.toDiff, ypg: ts.ypg, yapg: ts.yapg },
        players, groups,
        fetchedAt: stamps.length ? Math.min(...stamps) : 0,
        seasonLabel: `Enters the ${NFL_FANTASY_SEASON} season`,
    });
    grid.innerHTML = TeamPage.html(model, {
        afterState: '<div id="nflStartHistory" style="grid-column:1/-1"></div>',
        end: '<div class="nfl-team-stories" id="nflTeamStories" style="grid-column:1/-1"></div>',
    });
    _loadTeamStories('nfl', abbr);
    _loadNFLStartHistory(abbr);
}


// How this start compares with every start since 1999 (D-201; derived stats
// #83, #98, #99, #105). /api/nflstarts does the counting from nflverse's
// games.csv; this only words it. Pure, so tests can run it.
function _nflStartHistoryHtml(d) {
    if (!d || !d.ok || d.through < 4) return '';
    const esc = _escHtml;
    const signed = v => (v > 0 ? '+' : '') + v;
    const who = t => `${t.season} ${t.team}`;
    const n = d.through;
    const rec = `${d.record.w}-${d.record.l}${d.record.t ? '-' + d.record.t : ''}`;
    const listed = (group, fmt) => (group.count <= 8 ? ` (${group.teams.map(fmt).join('; ')})` : '');
    const lines = [];
    lines.push(d.diff >= 0
        ? `${d.diffAtLeast} of ${d.pool} teams since ${d.since} were at ${signed(d.diff)} or better through ${n} games.`
        : `${d.diffAtMost} of ${d.pool} teams since ${d.since} were at ${signed(d.diff)} or worse through ${n} games.`);
    const fewer = d.fewerPoints.count
        ? `${d.fewerPoints.count} of the others scored ${d.pf} points or fewer${listed(d.fewerPoints, t => `${who(t)}, ${t.value}`)}`
        : `none of the others scored as few as ${d.pf} points${d.nextFewestPoints ? ` (next: ${who(d.nextFewestPoints)}, ${d.nextFewestPoints.value})` : ''}`;
    const smaller = d.smallerDiff.count
        ? `${d.smallerDiff.count} had a differential of ${signed(d.diff)} or smaller${listed(d.smallerDiff, t => `${who(t)}, ${signed(t.value)}`)}`
        : `none had a differential as small as ${signed(d.diff)}`;
    lines.push(`${d.peers} teams had ${d.record.w} or more wins through ${n} games: ${fewer}, and ${smaller}.`);
    lines.push(d.sameSequence.count
        ? `${d.sameSequence.count} other team${d.sameSequence.count === 1 ? '' : 's'} opened in the same order${d.sameSequence.count <= 12 ? ': ' + d.sameSequence.teams.map(t => who(t) + (t.final ? ` (finished ${t.final})` : '')).join(', ') : ''}.`
        : `No other team since ${d.since} opened in this exact order.`);
    const chips = [['Record', rec], ['Points', d.pf], ['Allowed', d.pa], ['Differential', signed(d.diff)], ['Order', d.sequence.split('').join(' ')]];
    return `<div class="stats-card">
        <h3 class="detail-section-title">This Start Since ${esc(String(d.since))} <span class="team-section__count">through ${esc(String(n))} games</span></h3>
        <div class="player-bio-grid" style="margin-top:0.5rem">${chips.map(([l, v]) => `<div class="player-bio-item"><span class="bio-label">${esc(l)}</span><span class="bio-value">${esc(String(v))}</span></div>`).join('')}</div>
        ${lines.map(l => `<p style="margin:0.6rem 0 0;color:var(--text-secondary)">${esc(l)}</p>`).join('')}
        <p class="pct-caption" style="margin-top:0.6rem">Regular season, each team's first ${esc(String(n))} games in week order. Data: nflverse (CC-BY 4.0).</p>
    </div>`;
}

async function _loadNFLStartHistory(abbr) {
    const host = document.getElementById('nflStartHistory');
    if (!host) return;
    const cacheKey = `nflStarts_${abbr}`;
    let data = ApiCache.get(cacheKey);
    if (!data) {
        try {
            const res = await fetch(`/api/nflstarts?team=${encodeURIComponent(abbr)}`);
            data = res.ok ? await res.json() : null;
            if (data && data.ok) ApiCache.set(cacheKey, data, ApiCache.TTL.MEDIUM);
        } catch (err) {
            Logger.warn('NFL start history fetch failed', err, 'NFL');
            data = null;
        }
    }
    if (!host.isConnected) return;
    const html = _nflStartHistoryHtml(data);
    if (html) host.innerHTML = html; else host.remove();
}

// ── Display: Rankings (Sleeper ADP — overall + positional ranks + tiers) ──
let _nflRankPos = 'ALL';

async function loadNFLRankings() {
    const grid = document.getElementById('playersGrid');
    grid.className = '';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-rankings', null);
    grid.innerHTML = `<div class="skeleton-card" style="min-height:420px"></div>`;
    try {
        await fetchNFLSleeperPool();
        displayNFLRankings();
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLRankings, { tag: 'NFL', title: "Couldn't load NFL rankings" });
    }
}

function displayNFLRankings() {
    const grid = document.getElementById('playersGrid');
    grid.className = '';
    grid.style.cssText = '';
    const pool = _nflPool || [];
    if (!pool.length) { ErrorHandler.renderEmptyState(grid, 'No NFL ranking data available'); return; } // icon arg removed 2026-09-07 -- was already dead

    const posCount = {};
    const ranked = pool.map((p, i) => {
        const pos = p.position || (p.fantasy_positions && p.fantasy_positions[0]) || '';
        posCount[pos] = (posCount[pos] || 0) + 1;
        return { p, overall: i + 1, pos, posRank: posCount[pos] };
    });
    const isAll = _nflRankPos === 'ALL';
    const filtered = isAll ? ranked : ranked.filter(r => r.pos === _nflRankPos || (r.p.fantasy_positions || []).includes(_nflRankPos));
    const shown = filtered.slice(0, 200);

    const chip = f => {
        const a = f === _nflRankPos;
        return `<button data-nfl-rank-pos="${f}" style="padding:0.32rem 0.74rem;border-radius:var(--radius-full);border:1px solid ${a ? 'var(--accent)' : 'var(--border-default)'};background:${a ? 'var(--accent)' : 'transparent'};color:${a ? '#0b0b0d' : 'var(--text-secondary)'};font-weight:700;font-size:var(--text-xs);cursor:pointer">${f}</button>`;
    };

    let html = `<div style="max-width:760px;margin:0 auto">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.4rem;padding:0 0.25rem 0.85rem">
            ${['ALL', 'QB', 'RB', 'WR', 'TE', 'K'].map(chip).join('')}
            <span style="margin-left:auto;font-size:var(--text-xs);color:var(--text-muted)">${NFL_FANTASY_SEASON} rankings · ADP via Sleeper</span>
        </div>`;

    let lastTier = null;
    shown.forEach(r => {
        const tier = isAll ? Math.ceil(r.overall / 12) : Math.ceil(r.posRank / 6);
        if (tier !== lastTier) {
            lastTier = tier;
            const label = isAll ? `Round ${tier}` : `${_escHtml(_nflRankPos)} Tier ${tier}`;
            html += `<div style="font-size:var(--text-2xs);font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:var(--accent);margin:0.9rem 0 0.35rem;padding-bottom:0.2rem;border-bottom:1px solid var(--border-mid)">${label}</div>`;
        }
        const pos = r.pos, pc = _NFL_POS_COLOR[pos] || 'var(--accent)';
        const hs = getNFLSleeperHeadshot(r.p.player_id);
        const rankNum = isAll ? r.overall : r.posRank;
        const posTag = (isAll && pos) ? `${_escHtml(pos)}${r.posRank}` : '';
        const inj = r.p.injury_status ? ` <span style="color:var(--color-loss);font-size:var(--text-2xs);font-weight:700">${_escHtml(r.p.injury_status)}</span>` : '';
        html += `<div onclick="navigateTo('nfl-player-${r.p.player_id}')" style="display:flex;align-items:center;gap:0.7rem;padding:0.4rem 0.5rem;border-bottom:1px solid var(--border-subtle);cursor:pointer">
            <span style="width:28px;text-align:right;font-weight:800;font-size:var(--text-base);color:var(--text-primary)">${rankNum}</span>
            <div style="width:30px;height:30px;border-radius:50%;overflow:hidden;flex-shrink:0;background:var(--bg-subtle);border:1px solid var(--border-subtle)">
                <img src="${hs}" alt="" style="width:100%;height:100%;object-fit:cover" loading="lazy" data-hide-on-error>
            </div>
            <div style="flex:1;min-width:0">
                <div style="font-weight:700;font-size:var(--text-sm);color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_escHtml(r.p.full_name)}${inj}</div>
                <div style="font-size:var(--text-xs);color:var(--text-muted)">${_escHtml(r.p.team || 'FA')}</div>
            </div>
            ${posTag ? `<span style="font-size:var(--text-xs);font-weight:800;color:${pc};min-width:38px;text-align:right">${posTag}</span>` : ''}
            <span style="font-size:var(--text-xs);color:var(--text-secondary);min-width:56px;text-align:right">ADP ${r.p._adp}</span>
        </div>`;
    });
    html += `</div>`;
    grid.innerHTML = ((typeof _hqStrip === 'function') ? _hqStrip('nfl-rankings') : '') + html;
    grid.querySelectorAll('[data-nfl-rank-pos]').forEach(b => b.addEventListener('click', () => { _nflRankPos = b.dataset.nflRankPos; displayNFLRankings(); }));
}

// ── Player Compare (two-player side-by-side; reuses .cmp-* + /api/nflplayer) ──
const _NFL_CMP_A = '#4cc9f0';
const _NFL_CMP_B = '#a78bfa';

async function loadNFLCompare() {
    const grid = document.getElementById('playersGrid');
    grid.className = '';
    grid.style.cssText = '';
    if (window.setBreadcrumb) setBreadcrumb('nfl-compare', null);
    // No hq-strip here (D-111) — Compare isn't part of Draft HQ. D-103 already
    // decided this ("nfl-compare... reachable from Stats & Leaders now, no view
    // lost, just one path instead of two") and pulled it from the header's
    // Fantasy dropdown, but this in-page strip kept listing it under Draft Prep
    // regardless — a Compare page advertising Draft HQ siblings it isn't one of.
    grid.innerHTML = `<div class="skeleton-card" style="min-height:300px"></div>`;
    try {
        await fetchNFLSleeperPool();
        _renderNFLCompareView();
    } catch (err) {
        ErrorHandler.handle(grid, err, loadNFLCompare, { tag: 'NFL', title: "Couldn't load compare" });
    }
}

function _renderNFLCompareView() {
    const grid = document.getElementById('playersGrid');
    grid.className = '';
    grid.style.cssText = '';
    const top = (_nflPool || []).slice(0, 300);
    const opts = '<option value="">— Select player —</option>' +
        top.map(p => `<option value="${p.player_id}">${_escHtml(p.full_name)} · ${_escHtml(p.team || 'FA')} ${_escHtml(p.position || '')}</option>`).join('');
    grid.innerHTML = `
        <div class="cmp-page-wrap">
            <div class="cmp-page-hdr"><h1 class="cmp-page-title">Player Compare</h1></div>
            <div class="cmp-selects-row">
                <div class="cmp-player-slot"><label class="cmp-slot-label">Player A</label><select id="nfl-cmp-a" class="cmp-select">${opts}</select></div>
                <div class="cmp-vs-badge">VS</div>
                <div class="cmp-player-slot"><label class="cmp-slot-label">Player B</label><select id="nfl-cmp-b" class="cmp-select">${opts}</select></div>
            </div>
            <div id="nfl-cmp-results" class="cmp-results" style="display:none"></div>
        </div>`;
    const a = document.getElementById('nfl-cmp-a'), b = document.getElementById('nfl-cmp-b');
    a.addEventListener('change', _updateNFLCompare);
    b.addEventListener('change', _updateNFLCompare);
    const m = location.hash.replace('#', '').match(/^nfl-compare-([A-Za-z0-9]+)-([A-Za-z0-9]+)$/);
    if (m) { a.value = m[1]; b.value = m[2]; _updateNFLCompare(); }
}

async function _updateNFLCompare() {
    const selA = document.getElementById('nfl-cmp-a'), selB = document.getElementById('nfl-cmp-b');
    const results = document.getElementById('nfl-cmp-results');
    if (!selA || !selB || !results) return;
    const idA = selA.value, idB = selB.value;
    if (!idA || !idB || idA === idB) { results.style.display = 'none'; return; }
    const pA = _nflPoolMap && _nflPoolMap[idA], pB = _nflPoolMap && _nflPoolMap[idB];
    if (!pA || !pB) { results.style.display = 'none'; return; }
    history.replaceState(null, '', `#nfl-compare-${idA}-${idB}`);
    results.style.display = '';
    results.innerHTML = `<div aria-busy="true" aria-label="Loading comparison">${Array.from({ length: 5 }, () => '<div class="skeleton-line" style="height:28px;margin-bottom:var(--space-2)"></div>').join('')}</div>`;

    const fetchStats = async p => {
        try { const r = await _espnFetch(`/api/nflplayer?name=${encodeURIComponent(p.full_name)}&team=${encodeURIComponent(p.team || '')}`); return r.ok ? await r.json() : null; }
        catch { return null; }
    };
    const [dA, dB] = await Promise.all([fetchStats(pA), fetchStats(pB)]);
    if (!document.body.contains(results)) return;

    const flat = d => { const m = {}; (d && d.groups || []).forEach(g => g.stats.forEach(([l, v]) => { m[`${g.label} · ${l}`] = v; })); return m; };
    const mA = flat(dA), mB = flat(dB);
    const keys = [...Object.keys(mA), ...Object.keys(mB).filter(k => !(k in mA))];
    const num = v => { const n = parseFloat(String(v).replace(/,/g, '')); return isNaN(n) ? null : n; };

    const headCard = (p, d, color) => `
        <div style="flex:1;text-align:center;min-width:0">
            <div style="width:54px;height:54px;border-radius:50%;overflow:hidden;margin:0 auto 0.4rem;border:2px solid ${color};background:var(--bg-subtle)"><img src="${getNFLSleeperHeadshot(p.player_id)}" alt="" style="width:100%;height:100%;object-fit:cover" data-hide-on-error></div>
            <div style="font-weight:800;font-size:var(--text-base);color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_escHtml(p.full_name)}</div>
            <div style="font-size:var(--text-xs);color:var(--text-muted)">${_escHtml(p.team || 'FA')} · ${_escHtml(p.position || '')}${d && d.gp ? ' · ' + _escHtml(String(d.gp)) + ' GP' : ''}</div>
        </div>`;

    const rows = keys.map(k => {
        const va = mA[k], vb = mB[k], na = num(va), nb = num(vb);
        let barA = 50, barB = 50;
        if (na != null && nb != null && (na + nb) > 0) { barA = Math.round(na / (na + nb) * 100); barB = 100 - barA; }
        const aWin = na != null && nb != null && na > nb, bWin = nb != null && na != null && nb > na;
        return `<div style="display:grid;grid-template-columns:1fr 2fr 1fr;align-items:center;gap:0.6rem;padding:0.35rem 0;border-bottom:1px solid var(--border-subtle)">
            <span style="text-align:right;font-weight:${aWin ? '800' : '600'};color:${aWin ? 'var(--text-primary)' : 'var(--text-secondary)'};font-size:var(--text-sm)">${va != null ? _escHtml(String(va)) : '—'}</span>
            <div style="min-width:0">
                <div style="font-size:var(--text-2xs);text-align:center;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.4px;margin-bottom:2px">${_escHtml(k.split(' · ')[1])}</div>
                <div style="display:flex;height:7px;border-radius:var(--radius);overflow:hidden;background:var(--bg-subtle)"><div style="width:${barA}%;background:${_NFL_CMP_A}"></div><div style="width:${barB}%;background:${_NFL_CMP_B}"></div></div>
            </div>
            <span style="text-align:left;font-weight:${bWin ? '800' : '600'};color:${bWin ? 'var(--text-primary)' : 'var(--text-secondary)'};font-size:var(--text-sm)">${vb != null ? _escHtml(String(vb)) : '—'}</span>
        </div>`;
    }).join('');

    results.innerHTML = `
        <div style="display:flex;align-items:flex-start;gap:0.5rem;margin-bottom:0.8rem">${headCard(pA, dA, _NFL_CMP_A)}<div style="align-self:center;font-weight:900;color:var(--text-muted);font-size:var(--text-sm)">VS</div>${headCard(pB, dB, _NFL_CMP_B)}</div>
        ${keys.length ? rows : '<p style="text-align:center;color:var(--text-muted);padding:1rem">No season stats to compare for these players.</p>'}
        <p style="color:var(--text-muted);font-size:var(--text-xs);margin:0.7rem 0 0;text-align:center">${NFL_STATS_SEASON} season · bar = share of each stat · Source: ESPN</p>`;
}

// Career-row click dispatcher — works on the Sleeper detail and the all-time (ESPN) detail.
function _nflCareerRowClick(year) {
    if (_nflEspnId) _nflEspnSetSeason(year);
    else _nflChangeDetailSeason(year);
}

function _nflEspnSetSeason(season) {
    _nflEspnSeason = String(season);
    const sel = document.querySelector('#playersGrid select[onchange*="_nflEspnSetSeason"]');
    if (sel && String(sel.value) !== String(season)) sel.value = season;
    const g = document.getElementById('nfl-gamelog'); if (g) { g.className = ''; g.innerHTML = ''; }
    if (_nflEspnId) _loadNFLGameLog(_nflEspnId, season);
}

// All-time player detail (any current or retired player, keyed by ESPN athlete id).
async function showNFLEspnPlayer(espnId) {
    espnId = String(espnId).replace(/[^0-9]/g, '');
    const grid = document.getElementById('playersGrid');
    grid.className = 'player-detail-container';
    grid.style.cssText = '';
    grid.innerHTML = `<div class="skeleton-card" style="min-height:320px"></div>`;
    if (window.setBreadcrumb) setBreadcrumb('nfl-leaders', null);
    _nflDetailPlayer = null;
    _nflEspnId = espnId;

    let prof = {}, career = null;
    try {
        const [pr, cr] = await Promise.all([
            _espnFetch(`/api/nflathlete?id=${espnId}`).then(r => r.ok ? r.json() : null),
            _espnFetch(`/api/nflcareer?id=${espnId}`).then(r => r.ok ? r.json() : null),
        ]);
        prof = pr || {}; career = cr;
    } catch (err) { Logger.warn('ESPN player profile/career fetch failed', err, 'NFL'); }
    if (!prof.found) { ErrorHandler.renderEmptyState(grid, 'Player not found'); return; } // icon arg removed 2026-09-07 -- was already dead
    if (window.setBreadcrumb) setBreadcrumb('nfl-leaders', prof.name);

    const years = [];
    (career && career.categories || []).forEach(c => (c.seasons || []).forEach(sn => { if (sn.year && years.indexOf(sn.year) < 0) years.push(sn.year); }));
    years.sort((a, b) => b - a);
    _nflEspnSeason = years[0] || NFL_STATS_SEASON;

    const pos = prof.pos || '';
    const posColor = _NFL_POS_COLOR[pos] || 'var(--accent)';
    const teamColor = (prof.team && getNFLTeamColor(prof.team)) || posColor;
    const initials = (prof.name || '').split(' ').map(w => w[0] || '').slice(0, 2).join('');
    const retired = prof.statusType && prof.statusType !== 'active';
    const bits = [prof.team, (prof.height && prof.weight) ? `${prof.height}, ${prof.weight}` : '', prof.college, prof.debutYear ? `Debut ${prof.debutYear}` : '', prof.jersey ? '#' + prof.jersey : ''].filter(Boolean);
    const yearOpts = years.map(y => `<option value="${y}" ${y === _nflEspnSeason ? 'selected' : ''}>${y}</option>`).join('');

    grid.innerHTML = `
        <div class="player-detail-header">
            <div style="display:flex;align-items:center;justify-content:space-between">
                <button onclick="navigateTo('nfl-leaders')" class="back-button">← Stats</button>
                ${retired ? '<span class="player-hero-pos" style="background:var(--bg-elevated);color:var(--text-muted)">Retired</span>' : ''}
            </div>
            <div class="player-hero">
                <div class="player-detail-avatar nfl-hero-avatar" style="--pc:${teamColor}">
                    ${prof.headshot ? `<img class="player-headshot" src="${prof.headshot}" alt="" loading="lazy" data-hide-on-error>` : ''}<span class="avatar-text">${initials}</span>
                </div>
                <div class="player-hero-info">
                    <div class="player-hero-top">
                        <h1 class="player-detail-name">${_escHtml(prof.name)}</h1>
                        <span class="player-hero-pos" style="background:${_nflAlpha(posColor, 20)};color:${posColor}">${_escHtml(pos)}</span>
                    </div>
                    <p class="player-detail-meta" style="color:var(--text-muted)">${_escHtml(bits.join(' · '))}</p>
                </div>
            </div>
        </div>
        <div class="nlg-layout">
            <div class="nlg-main">
                <div id="nfl-career"></div>
                ${years.length ? `<div style="display:flex;align-items:center;gap:0.5rem;margin:0.6rem 0 0.45rem;padding:0 0.1rem">
                    <span style="font-size:var(--text-xs);font-weight:700;color:var(--text-secondary)">Game log season</span>
                    <select onchange="_nflEspnSetSeason(this.value)" style="background:var(--bg-elevated);color:var(--text-primary);border:1px solid var(--border-default);border-radius:var(--radius);padding:0.3rem 0.5rem;font-weight:700;cursor:pointer">${yearOpts}</select>
                </div>` : ''}
                <div id="nfl-gamelog"></div>
                <p style="color:var(--text-muted);font-size:var(--text-xs);margin:0.6rem 0 0;text-align:center">All-time player data · Source: ESPN</p>
            </div>
            <aside class="nlg-side">
                <div id="nfl-trophy-case"></div>
            </aside>
        </div>
    `;
    _loadNFLCareer(espnId, (prof && prof.pos) || '');
    if (years.length) _loadNFLGameLog(espnId, _nflEspnSeason);
    if (typeof initTrophyCase === 'function' && prof.name) initTrophyCase('nfl', prof.name, 'nfl-trophy-case');
}

if (typeof window !== 'undefined') {
    window.loadNFLTeams        = loadNFLTeams;
    window.showNFLEspnPlayer   = showNFLEspnPlayer;
    window.loadNFLStats        = loadNFLStats;
    window.loadNFLRankings     = loadNFLRankings;
    window.loadNFLCompare      = loadNFLCompare;
    window.showNFLPlayerDetail = showNFLPlayerDetail;
    window.showNFLTeamDetail   = showNFLTeamDetail;
    window.displayNFLTeams     = displayNFLTeams;
    window.loadNFLGames        = loadNFLGames;
    window.displayNFLGames     = displayNFLGames;
    // loadNFLStandings/displayNFLStandings intentionally NOT assigned here — the
    // functions were removed (see the comment above ~line 148); nflStandings.js
    // (D-029, loaded after this file) is the sole source of both globals.
    window.loadNFLLeaderboards = loadNFLLeaderboards;
    window.displayNFLTrending  = displayNFLTrending;
    window.loadNFLInjuries     = loadNFLInjuries;
    window.displayNFLInjuries  = displayNFLInjuries;
    window.loadNFLWaivers      = loadNFLWaivers;
    window.displayNFLWaivers   = displayNFLWaivers;
    window.loadNFLStatLeaders  = loadNFLStatLeaders;
    window.displayNFLStatLeaders = displayNFLStatLeaders;
    window.updateNFLTicker     = updateNFLTicker;
}
