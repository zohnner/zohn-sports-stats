// ============================================================
// NFL playoff odds: a Monte Carlo of the rest of the regular season, shown
// on NFL Standings ("Playoff Odds"). The pure core (NflOdds.simulate) takes
// teams, finished games, games left and team ratings, and is seeded so tests
// are deterministic. The data layer below feeds it the season's ESPN
// scoreboards and the Power Rankings rating (computeSRS).
//
// Tiebreakers modeled: head-to-head, division record, conference record, then
// a coin flip. The NFL's common-games, strength-of-victory and points steps
// are not, so a race that comes down to those can be off by a few points.
// Clinched and eliminated marks are ESPN's, never the sim's.
// ============================================================

const NflOdds = (() => {
    const SIMS = 10000;
    const SIGMA = 13.5;        // sd of an NFL game margin around the spread
    const SHRINK = 0.8;        // regress ratings: a 13-game rating overstates the gap
    const P_MIN = 0.05, P_MAX = 0.95;

    function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0; a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // Abramowitz-Stegun 7.1.26
    function normCdf(x) {
        const z = Math.abs(x) / Math.SQRT2;
        const t = 1 / (1 + 0.3275911 * z);
        const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
        return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
    }

    function gameProb(rHome, rAway, hfa) {
        const p = normCdf((SHRINK * ((rHome || 0) - (rAway || 0)) + (hfa || 0)) / SIGMA);
        return Math.min(P_MAX, Math.max(P_MIN, p));
    }

    // Records the tiebreakers read. pts counts a win 1, a tie 0.5. Conference
    // and division are integer ids so the hot loop compares numbers.
    function makeRecords(teams) {
        const n = teams.length, ids = {};
        const id = (k) => (k in ids ? ids[k] : (ids[k] = Object.keys(ids).length));
        return {
            n,
            conf: Int32Array.from(teams, t => id('c:' + t.conf)),
            div: Int32Array.from(teams, t => id('d:' + t.conf + '|' + t.div)),
            pts: new Float64Array(n), g: new Float64Array(n),
            divPts: new Float64Array(n), divG: new Float64Array(n),
            confPts: new Float64Array(n), confG: new Float64Array(n),
            h2hPts: new Float64Array(n * n), h2hG: new Float64Array(n * n),
        };
    }
    const COUNTS = ['pts', 'g', 'divPts', 'divG', 'confPts', 'confG', 'h2hPts', 'h2hG'];
    function copyRecords(dst, src) {
        for (const k of COUNTS) dst[k].set(src[k]);
    }
    function addGame(R, h, a, homePts) {
        const n = R.n, awayPts = 1 - homePts;
        R.pts[h] += homePts; R.pts[a] += awayPts; R.g[h]++; R.g[a]++;
        R.h2hPts[h * n + a] += homePts; R.h2hPts[a * n + h] += awayPts;
        R.h2hG[h * n + a]++; R.h2hG[a * n + h]++;
        if (R.conf[h] === R.conf[a]) {
            R.confPts[h] += homePts; R.confPts[a] += awayPts; R.confG[h]++; R.confG[a]++;
            if (R.div[h] === R.div[a]) {
                R.divPts[h] += homePts; R.divPts[a] += awayPts; R.divG[h]++; R.divG[a]++;
            }
        }
    }

    const pct = (p, g) => g ? p / g : 0.5;

    // The members of `group` with the best pct of pts/g (within 1e-9).
    function leaders(group, pts, g) {
        let best = -1;
        for (const i of group) { const v = pct(pts[i], g[i]); if (v > best) best = v; }
        return group.filter(i => pct(pts[i], g[i]) > best - 1e-9);
    }

    // Head-to-head pct among the group only (a division's mini-league).
    function h2hMini(R, group) {
        const n = R.n;
        let best = -1;
        const v = group.map(i => {
            let p = 0, g = 0;
            for (const j of group) if (j !== i) { p += R.h2hPts[i * n + j]; g += R.h2hG[i * n + j]; }
            const x = pct(p, g);
            if (x > best) best = x;
            return x;
        });
        return group.filter((_, k) => v[k] > best - 1e-9);
    }

    // Wild card: two clubs compare head-to-head if they met; three or more
    // only if one club beat every other (it advances) or lost to every other
    // (it drops).
    function h2hSweep(R, group) {
        const n = R.n;
        if (group.length === 2) return R.h2hG[group[0] * n + group[1]] ? h2hMini(R, group) : group;
        const all = (i, won) => group.every(j => j === i ||
            (R.h2hG[i * n + j] > 0 && R.h2hPts[i * n + j] === (won ? R.h2hG[i * n + j] : 0)));
        for (const i of group) if (all(i, true)) return [i];
        for (const i of group) if (all(i, false)) return group.filter(x => x !== i);
        return group;
    }

    // One club out of a tied group: head-to-head, division record (division
    // ties only), conference record, coin. When a step narrows the group, the
    // rest start over from step one, as the NFL's procedure does.
    function breakTie(R, group, kind, rng) {
        if (group.length === 1) return group[0];
        let sub = kind === 'div' ? h2hMini(R, group) : h2hSweep(R, group);
        if (sub.length < group.length) return breakTie(R, sub, kind, rng);
        if (kind === 'div') {
            sub = leaders(group, R.divPts, R.divG);
            if (sub.length < group.length) return breakTie(R, sub, kind, rng);
        }
        sub = leaders(group, R.confPts, R.confG);
        if (sub.length < group.length) return breakTie(R, sub, kind, rng);
        return group[Math.floor(rng() * group.length)];
    }

    // Order `members` best first by win pct P, running the tiebreakers only
    // inside groups with the same pct (the common case has none).
    function orderBy(R, members, P, kind, rng) {
        const sorted = members.slice().sort((a, b) => P[b] - P[a]);
        const out = [];
        for (let i = 0; i < sorted.length;) {
            let j = i + 1;
            while (j < sorted.length && P[sorted[i]] - P[sorted[j]] < 1e-9) j++;
            if (j - i === 1) out.push(sorted[i]);
            else {
                const rest = sorted.slice(i, j);
                while (rest.length) {
                    const w = breakTie(R, rest, kind, rng);
                    out.push(w);
                    rest.splice(rest.indexOf(w), 1);
                }
            }
            i = j;
        }
        return out;
    }

    function winPcts(R, out) {
        for (let i = 0; i < R.n; i++) out[i] = pct(R.pts[i], R.g[i]);
        return out;
    }

    // Seeds 1..cut for one conference: division winners first, then wild
    // cards, where only each division's highest remaining club is eligible
    // to be compared at a time.
    function seedConference(R, divisions, cut, rng, P = winPcts(R, new Float64Array(R.n))) {
        const orders = divisions.map(m => orderBy(R, m, P, 'div', rng));
        const seeds = orderBy(R, orders.map(o => o[0]), P, 'wc', rng);
        const ptr = orders.map(() => 1);
        while (seeds.length < cut) {
            let best = -1, tied = null;
            for (let d = 0; d < orders.length; d++) {
                if (ptr[d] >= orders[d].length) continue;
                const t = orders[d][ptr[d]];
                if (best < 0 || P[t] > P[best] + 1e-9) { best = t; tied = null; }
                else if (P[best] - P[t] < 1e-9) (tied || (tied = [best])).push(t);
            }
            if (best < 0) break;
            const w = tied ? breakTie(R, tied, 'wc', rng) : best;
            seeds.push(w);
            ptr[orders.findIndex((o, d) => o[ptr[d]] === w)]++;
        }
        return seeds;
    }

    // teams: [{ abbr, conf, div }]; finals: [{ home, away, homeScore, awayScore }];
    // remaining: [{ home, away, week }]; ratings: { abbr: points }.
    // createSim(...).run(k) plays k more seasons, so a caller can yield to the
    // page between chunks; result() reads whatever has been played so far as
    // { byTeam: { abbr: { playoff, div, top } } (0-100), stakes, sims }.
    function createSim({ teams, finals = [], remaining = [], ratings = {}, hfa = 2, rng = Math.random, cut = 7, stakesWeek = null } = {}) {
        const n = teams.length;
        const idx = {};
        teams.forEach((t, i) => { idx[t.abbr] = i; });
        const base = makeRecords(teams);
        finals.forEach(g => {
            const h = idx[g.home], a = idx[g.away];
            if (h === undefined || a === undefined) return;
            const hp = g.homeScore > g.awayScore ? 1 : g.homeScore < g.awayScore ? 0 : 0.5;
            addGame(base, h, a, hp);
        });
        const left = remaining
            .map(g => ({ h: idx[g.home], a: idx[g.away], week: g.week }))
            .filter(g => g.h !== undefined && g.a !== undefined);
        const pHome = left.map(g => gameProb(ratings[teams[g.h].abbr], ratings[teams[g.a].abbr], hfa));

        const confDivs = {};
        teams.forEach((t, i) => {
            const c = confDivs[t.conf] || (confDivs[t.conf] = {});
            (c[t.div] || (c[t.div] = [])).push(i);
        });
        const confList = Object.values(confDivs).map(c => Object.values(c));

        const stakeIdx = stakesWeek == null ? [] : left.map((g, k) => g.week === stakesWeek ? k : -1).filter(k => k >= 0);
        const S = stakeIdx.length;
        const homeWonCount = new Float64Array(S);
        const inIfHome = new Float64Array(S * n), inIfAway = new Float64Array(S * n);
        const homeWon = new Uint8Array(left.length);

        const made = new Float64Array(n), divWon = new Float64Array(n), topSeed = new Float64Array(n);
        const R = makeRecords(teams);
        const inThisSim = new Uint8Array(n);
        const P = new Float64Array(n);

        let sims = 0;

        function playOne() {
            sims++;
            copyRecords(R, base);
            for (let k = 0; k < left.length; k++) {
                const hw = rng() < pHome[k] ? 1 : 0;
                homeWon[k] = hw;
                addGame(R, left[k].h, left[k].a, hw);
            }
            inThisSim.fill(0);
            winPcts(R, P);
            for (const divs of confList) {
                const seeds = seedConference(R, divs, cut, rng, P);
                seeds.forEach((t, k) => {
                    inThisSim[t] = 1; made[t]++;
                    if (k < divs.length) divWon[t]++;
                    if (k === 0) topSeed[t]++;
                });
            }
            for (let q = 0; q < S; q++) {
                const hw = homeWon[stakeIdx[q]];
                if (hw) homeWonCount[q]++;
                const arr = hw ? inIfHome : inIfAway;
                for (let t = 0; t < n; t++) if (inThisSim[t]) arr[q * n + t]++;
            }
        }

        function run(k) { for (let s = 0; s < k; s++) playOne(); }

        function result() {
            const byTeam = {};
            teams.forEach((t, i) => {
                byTeam[t.abbr] = { playoff: made[i] / sims * 100, div: divWon[i] / sims * 100, top: topSeed[i] / sims * 100 };
            });

            const stakes = stakeIdx.map((k, q) => {
                const hN = homeWonCount[q], aN = sims - hN;
                const swings = [];
                if (hN && aN) {
                    for (let t = 0; t < n; t++) {
                        const ifH = inIfHome[q * n + t] / hN * 100, ifA = inIfAway[q * n + t] / aN * 100;
                        if (Math.abs(ifH - ifA) >= 1) swings.push({ abbr: teams[t].abbr, ifHome: ifH, ifAway: ifA });
                    }
                }
                swings.sort((x, y) => Math.abs(y.ifHome - y.ifAway) - Math.abs(x.ifHome - x.ifAway));
                return {
                    home: teams[left[k].h].abbr, away: teams[left[k].a].abbr, week: left[k].week,
                    pHome: pHome[k] * 100,
                    leverage: swings.reduce((sum, w) => sum + Math.abs(w.ifHome - w.ifAway), 0),
                    swings,
                };
            }).sort((x, y) => y.leverage - x.leverage);

            return { byTeam, stakes, sims };
        }

        return { run, result, get played() { return sims; } };
    }

    function simulate(opts = {}) {
        const sim = createSim(opts);
        sim.run(opts.sims || SIMS);
        return sim.result();
    }

    // ESPN's clincher letter: e = eliminated; z or * = division clinched
    // (* adds the bye); any other letter = a playoff spot clinched.
    function clinchState(letter) {
        const c = (letter || '').trim().toLowerCase();
        if (!c) return null;
        if (c === 'e') return { playoff: 'out' };
        if (c === '*') return { playoff: 'in', div: 'in', top: 'in' };
        if (c === 'z') return { playoff: 'in', div: 'in' };
        return { playoff: 'in' };
    }

    // True while any team has a regular-season game left, counted from the
    // standings rows. Not from the calendar: Week 18 is played in January,
    // which _nflSeasonPhase() already calls postseason.
    function gamesLeft(rows, season) {
        const per = season >= 2021 ? 17 : 16;
        return Array.isArray(rows) && rows.length === 32
            && rows.some(t => (t.wins || 0) + (t.losses || 0) + (t.ties || 0) < per);
    }

    return { simulate, createSim, seedConference, gameProb, clinchState, gamesLeft, mulberry32, makeRecords, addGame, SIMS };
})();

// ── Data layer ───────────────────────────────────────────────
// Season games come from the same weekly scoreboards (and ApiCache keys)
// Power Rankings reads, so a visit to either warms the other.
let _noddsPromise = null;
const _noddsState = { season: null, result: null, ts: 0 };

async function _noddsFetchWeeks(season) {
    const weeks = await Promise.all(Array.from({ length: 18 }, (_, i) => i + 1).map(week =>
        fetchNFLScoreboard({ seasontype: 2, week, season, persist: false })
            .then(games => (games || []).map(g => ({ ...g, week })))
            .catch(() => null)));
    if (weeks.some(w => w === null)) throw new Error('NFL schedule incomplete');
    return weeks.flat();
}

// The Playoff Odds tab exists for the current season once games count
// (not offseason or preseason) and until every team has played them all.
function nflOddsOpen(rows, season) {
    if (season !== _nstdSeasonDefault()) return false;
    if (typeof _nflHasNoOfficialRecord === 'function' && _nflHasNoOfficialRecord()) return false;
    return NflOdds.gamesLeft(rows, season);
}

// rows: the standings rows from fetchNFLStandings. Resolves to the cached
// result, or null when nflOddsOpen says there is nothing to simulate.
async function nflOddsEnsure(rows, season) {
    if (!nflOddsOpen(rows, season)) return null;
    if (_noddsState.season === season && _noddsState.result && Date.now() - _noddsState.ts < 15 * 60 * 1000) return _noddsState.result;
    if (_noddsPromise) return _noddsPromise;
    _noddsPromise = (async () => {
        const canon = _nstdCanon;
        const teams = rows.map(t => ({ abbr: canon(t.abbr), conf: t.conference, div: t.division }));
        if (teams.length !== 32) return null;
        const games = await _noddsFetchWeeks(season);
        const finals = [], remaining = [];
        games.forEach(g => {
            const home = canon(g.homeTeam?.abbr), away = canon(g.awayTeam?.abbr);
            if (g.isFinal) finals.push({ home, away, homeScore: g.homeTeam.score, awayScore: g.awayTeam.score, date: g.date });
            else remaining.push({ home, away, week: g.week });
        });
        const cfg = (typeof _PWR_SPORTS !== 'undefined' && _PWR_SPORTS.nfl) || {};
        const ratings = {};
        if (typeof computeSRS === 'function') {
            computeSRS(finals, teams.map(t => t.abbr), {
                marginCap: cfg.marginCap || 24,
                homeAdvantage: cfg.homeAdvantage || 2.5,
                recencyHalfLifeDays: cfg.recencyHalfLifeDays || 50,
            }).forEach(r => { ratings[r.team] = r.rating; });
        }
        const stakesWeek = remaining.length ? Math.min(...remaining.map(g => g.week)) : null;
        const t0 = Date.now();
        const sim = NflOdds.createSim({
            teams, finals, remaining, ratings, stakesWeek,
            // seeded by the results so far: a reload shows the same numbers
            rng: NflOdds.mulberry32(season * 1000 + finals.length),
            hfa: cfg.homeAdvantage || 2.5,
            cut: _nstdCut(season),
        });
        // 500 seasons a slice, then hand the page back a frame
        while (sim.played < NflOdds.SIMS) {
            sim.run(Math.min(500, NflOdds.SIMS - sim.played));
            await new Promise(r => setTimeout(r, 0));
        }
        const result = sim.result();
        result.stakesWeek = stakesWeek;
        result.gamesLeft = remaining.length;
        Object.assign(_noddsState, { season, result, ts: Date.now() });
        Logger.info(`NFL playoff odds: ${result.sims} sims × ${remaining.length} games in ${Date.now() - t0}ms`, undefined, 'NFL');
        return result;
    })().finally(() => { _noddsPromise = null; });
    return _noddsPromise;
}

// ── Render: the "Playoff Odds" view of NFL Standings ─────────
function _noddsFmt(v) {
    // A simulation never prints certainty; only ESPN's clinch marks do.
    if (v >= 99.5) return '&gt;99';
    if (v < 0.5) return '&lt;1';
    return String(Math.round(v));
}

function _noddsCell(v, state) {
    if (state === 'in') return '<span class="nodds-tag nodds-tag--in">In</span>';
    if (state === 'out') return '<span class="nodds-tag nodds-tag--out">Out</span>';
    if (state === 'na') return '<span class="nstd-dim">—</span>';
    return `<span class="nodds-pct" style="--p:${Math.max(0, Math.min(100, v)).toFixed(1)}%">${_noddsFmt(v)}</span>`;
}

// Per team: ESPN's clinch marks, and the columns a rival's clinch settles.
function _noddsStates(rows) {
    const cl = {};
    rows.forEach(t => { cl[t.abbr] = NflOdds.clinchState(t.clincher) || {}; });
    const out = {};
    rows.forEach(t => {
        const c = cl[t.abbr];
        const gone = c.playoff === 'out';
        const divTaken = rows.some(o => o !== t && o.division === t.division && cl[o.abbr].div === 'in');
        const topTaken = rows.some(o => o !== t && o.conference === t.conference && cl[o.abbr].top === 'in');
        out[t.abbr] = {
            playoff: c.playoff || null,
            div: c.div || (gone || divTaken ? 'na' : null),
            top: c.top || (gone || topTaken ? 'na' : null),
        };
    });
    return out;
}

function _noddsConfTable(conf, rows, res, states) {
    const odds = (t) => res.byTeam[_nstdCanon(t.abbr)] || { playoff: 0, div: 0, top: 0 };
    const rank = (t) => states[t.abbr].playoff === 'in' ? 1000 : states[t.abbr].playoff === 'out' ? -1 : odds(t).playoff;
    const teams = rows.filter(t => t.conference === conf)
        .sort((a, b) => rank(b) - rank(a) || odds(b).div - odds(a).div || b.pct - a.pct);
    const body = teams.map(t => {
        const o = odds(t), st = states[t.abbr];
        return `<tr class="nstd-trow" onclick="${_nstdNav(t.abbr)}">
            <td class="nstd-teamcell"><img src="${_escHtml(t.logo)}" alt="" loading="lazy" data-hide-on-error><span>${_escHtml(t.shortName)}</span></td>
            <td>${t.wins}-${t.losses}${t.ties ? '-' + t.ties : ''}</td>
            <td class="nodds-col">${_noddsCell(o.playoff, st.playoff)}</td>
            <td class="nodds-col">${_noddsCell(o.div, st.div)}</td>
            <td class="nodds-col">${_noddsCell(o.top, st.top)}</td>
        </tr>`;
    }).join('');
    return `<section class="nstd-conf">
        <h2 class="nstd-conf-title">${_escHtml(conf)}</h2>
        <div class="nstd-tablewrap"><table class="nstd-table nodds-table">
            <thead><tr><th class="nstd-teamcell">Team</th><th>W-L</th><th>Playoffs</th><th>Division</th><th>No. 1 seed</th></tr></thead>
            <tbody>${body}</tbody>
        </table></div>
    </section>`;
}

// The week's games that move the most playoff probability, with the teams
// each one moves. Teams ESPN has already settled are left out.
function _noddsStakes(res, rows, states) {
    const byAbbr = {};
    rows.forEach(t => { byAbbr[_nstdCanon(t.abbr)] = t; });
    const open = (abbr) => byAbbr[abbr] && !states[byAbbr[abbr].abbr].playoff;
    const games = (res.stakes || []).map(g => {
        const swings = g.swings.filter(w => open(w.abbr) && Math.abs(w.ifHome - w.ifAway) >= 3);
        return { ...g, swings, lev: swings.reduce((s, w) => s + Math.abs(w.ifHome - w.ifAway), 0) };
    }).filter(g => g.swings.length).sort((a, b) => b.lev - a.lev).slice(0, 4);
    if (!games.length) return '';
    const name = (abbr) => _escHtml(byAbbr[abbr] ? byAbbr[abbr].shortName : abbr);
    const logo = (abbr) => byAbbr[abbr] ? `<img src="${_escHtml(byAbbr[abbr].logo)}" alt="" loading="lazy" data-hide-on-error>` : '';
    const cards = games.map(g => {
        const lines = g.swings.slice(0, 4).map(w => `<tr>
            <td class="nstd-teamcell">${logo(w.abbr)}<span>${name(w.abbr)}</span></td>
            <td>${_noddsFmt(w.ifAway)}%</td><td>${_noddsFmt(w.ifHome)}%</td>
        </tr>`).join('');
        return `<div class="nodds-stake">
            <div class="nodds-stake__head">${logo(g.away)}<span>${name(g.away)}</span><span class="nstd-dim">at</span>${logo(g.home)}<span>${name(g.home)}</span></div>
            <table class="nodds-stake__table">
                <thead><tr><th>Playoff chance</th><th>If ${name(g.away)} win</th><th>If ${name(g.home)} win</th></tr></thead>
                <tbody>${lines}</tbody>
            </table>
        </div>`;
    }).join('');
    return `<section class="nodds-stakes">
        <h2 class="nstd-conf-title">What's at stake in Week ${res.stakesWeek}</h2>
        <div class="nodds-stakes__grid">${cards}</div>
    </section>`;
}

function _noddsView(rows, res) {
    const states = _noddsStates(rows);
    return `${_noddsStakes(res, rows, states)}
        <div class="nstd-conf-cols">${['AFC', 'NFC'].map(c => _noddsConfTable(c, rows, res, states)).join('')}</div>
        <p class="nodds-note">Each team's chance from ${res.sims.toLocaleString()} simulations of the ${res.gamesLeft} regular-season games left. A game's odds come from the Power Rankings rating plus home field. Ties are broken by head-to-head, division record and conference record, then a coin flip; the NFL's later steps (common games, strength of victory) aren't modeled, so a race decided by them can be a few points off. In and Out are clinches and eliminations as ESPN reports them.${freshnessHtml(_noddsState.ts)}</p>`;
}

// Fill the placeholder NFL Standings drew for the Playoff Odds view.
async function nflOddsFill(el, rows, season) {
    try {
        const res = await nflOddsEnsure(rows, season);
        if (!el.isConnected) return;
        el.innerHTML = res ? _noddsView(rows, res)
            : `<div class="nstd-empty"><p>Playoff odds run during the regular season, while there are games left to play.</p></div>`;
    } catch (err) {
        Logger.warn('nfl playoff odds failed', err, 'NFL');
        if (el.isConnected) el.innerHTML = `<div class="nstd-empty"><p>Couldn't load the schedule the odds need. The Division and Playoff Seeding views still work.</p></div>`;
    }
}

if (typeof window !== 'undefined') {
    window.NflOdds = NflOdds;
    window.nflOddsOpen = nflOddsOpen;
    window.nflOddsEnsure = nflOddsEnsure;
    window.nflOddsFill = nflOddsFill;
}
