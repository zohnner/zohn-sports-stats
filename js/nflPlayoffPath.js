// ============================================================
// NFL Playoff Path (D-268): "What do the <team> need to make the playoffs?"
// Views nfl-playoff-path and nfl-playoff-path-{ABBR}; path URLs
// /nfl/playoff-path/{abbr} (functions/nfl/playoff-path/).
//
// Three layers: js/nflTiebreakers.js (the official procedure), js/nflPathSolver.js
// (every combination of results left), and this file (data and words). Words are
// pure functions on PlayoffPath so tests can read them without a page.
// Nothing here is a probability. Every claim is the solver's or the league's mark.
// ============================================================

const PlayoffPath = (() => {
    const CUT = 7;
    const ORD = ['', '1st', '2nd', '3rd', '4th'];
    const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
    const num = n => NUM[n] || String(n);
    const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
    const list = (a, word = 'and') => (a.length < 3 ? a.join(` ${word} `) : `${a.slice(0, -1).join(', ')} ${word} ${a[a.length - 1]}`);

    // League mark from ESPN's clincher letter: e out; z division; * No. 1 seed;
    // any other letter a playoff spot.
    function officialMark(letter) {
        const c = String(letter || '').trim().toLowerCase();
        return !c ? null : c === 'e' ? 'out' : c === '*' ? 'top' : c === 'z' ? 'div' : 'in';
    }

    const rec = r => `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}`;
    const loser = l => (l.res ? l.game.away : l.game.home);
    const victor = l => (l.res ? l.game.home : l.game.away);
    const other = (abbr, g) => (g.home === abbr ? g.away : g.home);

    // names: { ABBR: 'Chiefs' }
    function wording(names, abbr) {
        const n = a => names[a] || a;
        const the = a => `the ${n(a)}`;
        const at = g => `${g.home === abbr ? 'vs' : 'at'} ${n(other(abbr, g))}`;
        const beat = l => `${n(victor(l))} beat the ${n(loser(l))}`;

        // The team's own part. null when no win is needed.
        function wins(sets, left) {
            if (!sets || !sets.length || !sets[0].length) return null;
            const total = left.length;
            const lastN = total === 1 ? 'their last game' : `their last ${num(total)}`;
            if (sets.length === 1) {
                const s = sets[0];
                if (s.length === total) {
                    return { short: total === 1 ? `beat ${the(other(abbr, s[0]))}` : 'win out', games: s, text: total === 1 ? `Beat ${the(other(abbr, s[0]))}` : `Win out: ${list(s.map(at))}` };
                }
                return { short: `beat ${list(s.map(g => the(other(abbr, g))))}`, games: s, text: `Beat ${list(s.map(g => the(other(abbr, g))))}` };
            }
            const size = sets[0].length;
            const used = new Set(sets.flat());
            let combos = 1;
            for (let i = 0; i < size; i++) combos = combos * (used.size - i) / (i + 1);
            if (sets.every(s => s.length === size) && sets.length === Math.round(combos)) {
                const from = used.size === total ? lastN : `these ${num(used.size)}`;
                const short = `win ${used.size === 2 && size === 1 ? 'either' : num(size)} of ${from}${used.size === total ? '' : ' games'}`;
                return { short, text: `${cap(short)}: ${list([...used].map(at), size === 1 ? 'or' : 'and')}` };
            }
            const opts = sets.map(s => `beat ${list(s.map(g => the(other(abbr, g))))}`);
            return { short: list(opts, 'or'), text: cap(list(opts, 'or')) };
        }

        // One requirement about other teams: { short, text, items? }.
        // Same team losing in every literal reads as that team's losses.
        function clause(c, contenders) {
            const lits = c.of, losers = new Set(lits.map(loser));
            if (lits.length === 1 && !contenders.includes(loser(lits[0]))) return { text: beat(lits[0]), short: beat(lits[0]) };
            if (losers.size === 1) {
                const x = n(loser(lits[0])), to = lits.map(l => the(victor(l)));
                if (lits.length === 1) return { text: `${x} lose to ${to[0]}`, short: `the ${x} to lose to ${to[0]}` };
                if (c.need === lits.length) return { text: `${x} lose ${c.need === 2 ? 'twice' : `all ${num(c.need)}`}: to ${list(to)}`, short: `the ${x} to lose to ${list(to)}` };
                return { text: `${x} lose ${c.need === 1 ? 'at least once' : `at least ${num(c.need)} of ${num(lits.length)}`}: to ${list(to, c.need === 1 ? 'or' : 'and')}`, short: `the ${x} to lose ${c.need === 1 ? 'once' : c.need === 2 ? 'twice' : `${num(c.need)} times`}` };
            }
            const head = c.need === 1 ? 'one' : num(c.need);
            return { text: `${cap(head)} of these ${num(lits.length)} results`, short: `${head} of ${num(lits.length)} other results`, items: lits.map(beat) };
        }

        // Several one-result requirements about the same team are one line.
        function merge(clauses) {
            const out = [], by = {};
            clauses.forEach(c => {
                const single = c.of.length === c.need && new Set(c.of.map(loser)).size === 1;
                const k = single && loser(c.of[0]);
                if (k && by[k]) { by[k].of.push(...c.of); by[k].need = by[k].of.length; return; }
                const copy = { need: c.need, of: c.of.slice() };
                if (k) by[k] = copy;
                out.push(copy);
            });
            return out;
        }

        // Help from other teams, in whichever of its two exact forms is shorter:
        // requirements that all must be met, or ways in that are each enough.
        function help(h, contenders) {
            if (!h) return [];
            const cost = a => a.reduce((s, c) => s + (c.of || c).length, 0);
            if (h.all && h.all.length <= 4 && cost(h.all) <= 9 && cost(h.all) <= Math.max(cost(h.routes), 1)) {
                return merge(h.all).map(c => ({ ...clause(c, contenders), lits: c.of, kind: 'all' }));
            }
            const show = h.routes.slice(0, h.routes.length > 6 ? 4 : 6);
            const more = h.routes.length - show.length;
            return [{
                text: h.routes.every(r => r.length === 1) ? 'Any one of these results' : 'Any one of these, each enough by itself',
                short: `one of ${num(h.routes.length)} combinations of other results`,
                items: show.map(route).concat(more > 0 ? [`or ${num(more)} longer combination${more === 1 ? '' : 's'}`] : []),
                lits: h.routes.flat(), kind: 'routes',
            }];
        }

        // One team's losses said once.
        function byLoser(lits, word) {
            const by = {};
            lits.forEach(l => { (by[loser(l)] || (by[loser(l)] = [])).push(l); });
            return Object.values(by).map(g => (g.length === 1 ? beat(g[0]) : `${n(loser(g[0]))} lose to ${list(g.map(l => the(victor(l))), word)}`));
        }
        const route = r => list(byLoser(r, 'and'));
        const anyOf = r => byLoser(r, 'or').join('; ');

        return { n, the, at, beat, wins, clause, help, merge, route, anyOf };
    }

    // One goal as a single sentence fragment: "win out and get the Bills to lose to ..."
    function goalLine(path, W, left, contenders) {
        const own = W.wins(path.wins, left);
        const extra = W.help(path.help, contenders).map(h => h.short);
        const base = own ? own.short : null;
        if (path.onlyTiebreak) return `${base || 'get help'}, then win a tiebreaker that isn't settled yet`;
        if (!extra.length) return base || 'nothing more needed from them';
        return base ? `${base}, and need ${list(extra)}` : `need ${list(extra)}`;
    }

    // Everything the page says about a team, from the solver's answer.
    // ctx: { names, record, now (seed today), divName }
    function describe(r, ctx) {
        const W = wording(ctx.names, r.abbr);
        const team = W.n(r.abbr);
        const left = r.ownGames.length;
        const items = [];
        const out = { status: r.status, label: '', headline: '', lead: '', items, notes: [], share: '' };
        const contenders = r.contenders || [];
        const add = (state, text, extra = {}) => items.push({ state, text, ...extra });
        const goalState = (key, name, wonText) => {
            const g = r.goals[key];
            if (!g) return;
            if (g.state === 'won') add('done', wonText);
            else if (g.state === 'gone') add('dead', `${name}: out of reach`);
            else if (g.path) {
                const listed = W.help(g.path.help, contenders).find(h => h.items);
                add('need', `${name}: ${goalLine(g.path, W, r.ownGames, contenders)}`, listed ? { items: listed.items } : {});
            }
        };

        if (r.status === 'in') {
            const [lo, hi] = r.seedRange || [0, 0];
            out.label = 'Clinched';
            out.headline = r.over ? `The ${team} are in as the No. ${ctx.now} seed.`
                : lo && lo === hi ? `The ${team} are in, locked at No. ${lo}.` : `The ${team} are in.`;
            const open = [r.goals.top?.state === 'open' && 'the No. 1 seed', r.goals.div?.state === 'open' && `the ${ctx.divName} title`].filter(Boolean);
            out.lead = r.over ? 'The regular season is finished.'
                : open.length ? `Still playing for ${list(open)}.`
                    : lo && lo !== hi ? `Still to settle: which seed, No. ${lo} to No. ${hi}.` : '';
            add('done', 'Playoff spot');
            goalState('div', `${ctx.divName} title and a home playoff game`, `${ctx.divName} title and a home playoff game`);
            goalState('top', 'No. 1 seed and the bye', 'No. 1 seed and the bye');
            if (lo && lo !== hi) out.notes.push(`Every seed from No. ${lo} to No. ${hi} is still in range.`);
            out.share = `${team} playoff path: they're in.${out.lead ? ` ${out.lead}` : ''}`;
        } else if (r.status === 'out') {
            out.label = 'Eliminated';
            out.headline = r.over ? `The ${team} missed the playoffs.` : `The ${team} are out.`;
            const w = ctx.record.w + left;
            out.lead = r.over ? `They finished ${rec(ctx.record)}.`
                : left ? `No result left on the schedule gets them in. The best they can finish is ${rec({ ...ctx.record, w })}.` : 'No result left on the schedule gets them in.';
            out.share = `${team} playoff path: eliminated.`;
        } else if (r.path) {
            const own = W.wins(r.path.wins, r.ownGames);
            const help = W.help(r.path.help, contenders);
            if (r.status === 'controls') {
                out.label = 'Controls its destiny';
                out.headline = `${cap(own ? own.short : 'finish the season')} and the ${team} are in.`;
                out.lead = 'No help needed.';
            } else {
                const min = r.path.help && r.path.help.routes[0] ? r.path.help.routes[0].length : 0;
                out.label = r.status === 'longshot' ? 'Long shot' : 'Needs help';
                out.headline = !left ? `The ${team} are done playing and need help.`
                    : own && own.short === 'win out' ? `Winning out isn't enough for the ${team}.` : `The ${team} can't get in on their own.`;
                out.lead = r.path.onlyTiebreak ? 'Even with every result going their way, it would come down to a tiebreaker that can\'t be settled yet.'
                    : `They ${own ? 'also ' : ''}need at least ${num(min)} other result${min === 1 ? '' : 's'} to go their way.`;
            }
            if (own) {
                if (own.games && own.games.length > 1) own.games.forEach(g => add('need', `Beat ${W.the(other(r.abbr, g))}`, { games: [g] }));
                else add('need', own.text, { games: r.path.wins.flat() });
            }
            help.forEach(h => add('need', h.text, { items: h.items, games: h.lits.map(l => l.game), help: true }));
            if (r.path.onlyTiebreak) add('need', 'Win a tiebreaker on strength of victory or points');
            const f = r.path.fallback;
            if (f) {
                const lostWord = f.wins.length ? `Going ${f.wins.length}-${left - f.wins.length} by beating ${list(f.wins.map(g => W.the(other(r.abbr, g))))}` : left === 1 ? 'Losing it' : 'Losing out';
                const more = f.routes.length - 1;
                out.notes.push(more > 0 && f.routes.every(x => x.length === 1)
                    ? `${lostWord} still works if any one of these happens: ${W.anyOf(f.routes.flat())}.`
                    : f.routes.length ? `${lostWord} can still work with help. The shortest way: ${W.route(f.routes[0])}${more ? `, or ${num(more)} other combination${more === 1 ? '' : 's'}` : ''}.`
                    : `${lostWord} would leave it to a tiebreaker that can't be settled yet.`);
            } else if (own) out.notes.push('Fall short of that and there is no way in.');
            const d = r.goals.div;
            if (d?.state === 'gone') out.notes.push(`The ${ctx.divName} title is out of reach, so a wild card is the only way in.`);
            else if (d?.path) {
                const line = goalLine(d.path, W, r.ownGames, contenders);
                const same = JSON.stringify([d.path.wins, d.path.help]) === JSON.stringify([r.path.wins, r.path.help]);
                out.notes.push(same ? `That path wins the ${ctx.divName}.` : `To win the ${ctx.divName}: ${line}.`);
            }
            const plan = [own && own.short, ...help.map(h => h.short)].filter(Boolean);
            out.share = r.status === 'controls' ? `${team} playoff path: ${own.short} and they're in.`
                : `${team} playoff path: ${own ? `${own.short} + ` : ''}need ${list(help.map(h => h.short)) || 'a tiebreaker'}.`;
            out.plan = plan;
        } else {
            out.label = r.status === 'controls' ? 'Controls its destiny' : 'Still open';
            out.headline = r.status === 'controls' ? `Win out and the ${team} are in.` : `The ${team} are still alive.`;
            out.lead = `There are too many games left to list every path. The full checklist appears once ${NflPathSolver.MAX_VARS} or fewer games can still affect them, usually after Week 16.`;
            if (r.status === 'controls') add('need', 'Win out', { games: r.ownGames });
            out.share = `${team} playoff path: ${r.status === 'controls' ? "win out and they're in" : 'still alive'}.`;
        }

        if (!r.over && r.exact) {
            if (r.status === 'controls' && !r.tiesChecked) out.notes.push('Checked for every win and loss. A drawn game elsewhere could change it.');
            else if (r.status === 'help' || r.status === 'longshot') out.notes.push('This list covers wins and losses. A drawn game would change it.');
            if (r.decidedBy.length && r.status !== 'out') out.notes.push('Some finishes would come down to strength of victory or points tiebreakers that later results decide. Those are never counted here as a way in.');
        }
        return out;
    }

    // Why a game matters, in one line.
    function why(x, r, ctx) {
        const W = wording(ctx.names, r.abbr);
        const team = W.n(r.abbr);
        if (x.own) return r.status === 'in' ? 'Their own game, for a better seed.' : 'Their own game.';
        const lit = { game: x.game, res: x.score > 0 ? 1 : 0 };
        const out = loser(lit), rival = (r.contenders || []).includes(out) ? out : victor(lit);
        const seed = ctx.seeds[rival];
        const who = `The ${W.n(rival)} are ${rec(ctx.records[rival])}${seed ? `, No. ${seed} now` : ''}.`;
        if (r.status === 'in') return `${who} This can move the ${team}' seed, not their spot.`;
        const h = r.path && r.path.help;
        const hit = c => c.some(l => l.game === x.game);
        if (h && h.all && h.all.some(c => c.need === c.of.length && hit(c.of))) return `${who} The ${team} need this one.`;
        if (h && ((h.all && h.all.some(c => hit(c.of))) || h.routes.some(hit))) return `${who} One of the results that can satisfy the checklist.`;
        return `${who} Only matters if the ${team} fall short of the wins above.`;
    }

    // First tiebreak step that put `a` ahead of `b`, or null if records did.
    function tieReason(notes, a, b) {
        const x = notes.find(n => n.up.includes(a) && n.down.includes(b));
        return x ? NflTiebreakers.STEP_LABEL[x.step] : null;
    }

    return { CUT, ORD, officialMark, rec, wording, describe, why, tieReason, loser, victor, other, num, list };
})();

// ── Data ─────────────────────────────────────────────────────
// The same weekly scoreboards Scores and Power Rankings read, so records, head to
// head and tiebreakers all come from game results. Standings supplies only the
// divisions, team names and the league's clinched/eliminated marks.
const _pp = { data: null, abbr: null, timer: null, solved: new Map(), token: 0 };
const _PP_TEAM_KEY = 'zs_playoff_team';
const _PP_WEEKS = 18;
const _PP_ALIAS = { WAS: 'WSH', JAC: 'JAX', LA: 'LAR', ARZ: 'ARI' };
const _ppAbbr = a => { const u = String(a || '').toUpperCase(); return _PP_ALIAS[u] || u; };

function _ppGame(g, week) {
    if (/cancel/i.test(g.statusText || '')) return null;
    const hs = g.homeTeam.score, as = g.awayTeam.score;
    return {
        id: g.id, week, date: g.date, home: g.homeTeam.abbr, away: g.awayTeam.abbr,
        homeScore: hs, awayScore: as, res: g.isFinal ? (hs > as ? 1 : hs < as ? 0 : 0.5) : null,
        live: !!g.isLive, status: g.statusText || '',
    };
}

// The daily file (tools/espn-snapshots.cjs, D-271), or null. Saves a first visit
// 18 scoreboards, and is the fallback when ESPN can't be reached at all.
async function _ppSnapshot(season) {
    try {
        const res = await fetch('/content/espn/nfl-playoff-path.json', { signal: AbortSignal.timeout(3000) });
        const file = res.ok ? await res.json() : null;
        return file && file.data.season === season ? _ppFromSnapshot(file) : null;
    } catch (_) { return null; }
}

function _ppFromSnapshot({ fetchedAt: ts, data }) {
    return {
        season: data.season, ts, stale: false,
        teams: data.teams.map(({ clincher, ...t }) => ({ ...t, mark: PlayoffPath.officialMark(clincher) })),
        games: data.games.map(([id, week, date, away, home, awayScore, homeScore, state, status]) => ({
            id, week, date, home, away, homeScore, awayScore,
            res: state === 'f' ? (homeScore > awayScore ? 1 : homeScore < awayScore ? 0 : 0.5) : null, live: false, status,
        })),
    };
}

// True when nothing can have changed since `d` was saved: no unfinished game has
// kicked off. A TBD game carries a placeholder date, and Week 18 plays some of
// those a day early. Past eight days a schedule change could have been missed.
const _PP_DAY = 24 * 60 * 60 * 1000;
function _ppStillTrue(d, now = Date.now()) {
    const open = d.games.filter(g => g.res === null);
    return !open.length || (now - d.ts < 8 * _PP_DAY && open.every(g => now < Date.parse(g.date) - (/TBD/i.test(g.status) ? 1.5 * _PP_DAY : 0)));
}

// This browser's own last copy if it still holds, else the newer of it and the daily file.
async function _ppSaved(season) {
    const last = ApiCache.get(`nflpp:last:${season}`);
    if (last && _ppStillTrue(last)) return last;
    const file = await _ppSnapshot(season);
    return file && last ? (last.ts > file.ts ? last : file) : file || last || null;
}

async function _ppLoad({ fresh = false, saved = null } = {}) {
    const season = _nstdSeasonDefault();
    const doneKey = `nflpp:weeks:${season}`, lastKey = `nflpp:last:${season}`;
    try {
        const done = ApiCache.get(doneKey) || {};
        // Finished weeks come from the saved copy, so only open ones go to ESPN.
        if (saved) for (let w = 1; w <= _PP_WEEKS; w++) {
            const list = saved.games.filter(g => g.week === w);
            if (!done[w] && list.length >= 12 && list.every(g => g.res !== null)) done[w] = list;
        }
        let ts = Date.now();
        const rowsP = fetchNFLStandings(season);
        rowsP.catch(() => {}); // awaited below; the weeks may fail first
        const weeks = await Promise.all(Array.from({ length: _PP_WEEKS }, (_, i) => i + 1).map(async week => {
            if (done[week]) return done[week];
            const list = await fetchNFLScoreboard({ seasontype: 2, week, season, persist: false, fresh });
            ts = Math.min(ts, fetchedAt('nfl/scoreboard') || ts);
            const games = list.map(g => _ppGame(g, week)).filter(Boolean);
            if (games.length < 12) throw new Error(`Week ${week}: ${games.length} games`);
            if (games.every(g => g.res !== null)) done[week] = games;
            return games;
        }));
        ApiCache.set(doneKey, done, ApiCache.TTL.DAILY);
        const rows = await rowsP;
        if (rows.length !== 32) throw new Error(`standings: ${rows.length} teams`);
        const teams = rows.map(t => ({
            abbr: t.abbr, conf: t.conference, div: t.division, name: t.name, short: t.shortName, logo: t.logo,
            mark: PlayoffPath.officialMark(t.clincher),
        }));
        const games = weeks.flat();
        const known = new Set(teams.map(t => t.abbr));
        const stray = games.find(g => !known.has(g.home) || !known.has(g.away));
        if (stray) throw new Error(`unknown team in ${stray.away} at ${stray.home}`);
        const data = { season, teams, games, ts, stale: false };
        ApiCache.set(lastKey, data, 7 * 24 * 60 * 60 * 1000);
        return data;
    } catch (err) {
        Logger.warn('playoff path: live data failed', err && err.message, 'NFL');
        const last = _pp.data || saved || ApiCache.get(lastKey);
        if (last) return { ...last, stale: true };
        throw err;
    }
}

const _ppPause = () => new Promise(r => setTimeout(r, 0));
const _ppKey = d => d.season + d.games.map(g => (g.res === null ? '-' : g.res === 0.5 ? 't' : g.res)).join('');

async function _ppSolve(d, abbr) {
    const key = `${abbr}:${_ppKey(d)}`;
    if (!_pp.solved.has(key)) {
        const team = d.teams.find(t => t.abbr === abbr);
        const p = NflPathSolver.solve({ teams: d.teams, games: d.games, abbr, cut: PlayoffPath.CUT, official: team.mark, pause: _ppPause })
            .then(r => {
                if (r.conflict) Logger.warn('playoff path: league mark and solver disagree', { abbr, mark: team.mark }, 'NFL');
                return r;
            });
        p.catch(() => _pp.solved.delete(key));
        _pp.solved.set(key, p);
    }
    return _pp.solved.get(key);
}

function _ppContext(d, abbr) {
    const now = NflPathSolver.standNow(d.teams, d.games);
    const records = NflPathSolver.records(d.teams, d.games);
    const seeds = {}, names = {};
    Object.values(now).forEach(c => c.order.forEach((a, i) => { seeds[a] = i + 1; }));
    d.teams.forEach(t => { names[t.abbr] = t.short; });
    const team = d.teams.find(t => t.abbr === abbr);
    const order = now[team.conf].order;
    const divRank = order.filter(a => d.teams.find(t => t.abbr === a).div === team.div).indexOf(abbr) + 1;
    return { now, records, seeds, names, team, record: records[abbr], divRank, divName: team.div };
}

// ── Page ─────────────────────────────────────────────────────
const _ppPath = abbr => `/nfl/playoff-path${abbr ? `/${abbr.toLowerCase()}` : ''}`;
const _ppView = abbr => `nfl-playoff-path${abbr ? `-${abbr}` : ''}`;
const _ppOnPage = () => /^nfl-playoff-path/.test(AppState.currentView);

function _ppRemember(abbr) { try { localStorage.setItem(_PP_TEAM_KEY, abbr); } catch (_) { /* private mode */ } }
function _ppRemembered() { try { return _ppAbbr(localStorage.getItem(_PP_TEAM_KEY)); } catch (_) { return ''; } }

function _ppSkeleton() {
    const line = (h, w) => `<div class="skeleton-line" style="height:${h}px;width:${w}%"></div>`;
    return `<div class="pp-wrap" aria-busy="true" aria-label="Loading playoff path">
        <div class="pp-pick pp-pick--skel">${line(20, 50)}</div>
        <div class="pp-verdict">${line(18, 30)}${line(28, 85)}${line(16, 60)}</div>
        <div class="pp-card pp-card--skel">${line(18, 40)}${line(20, 80)}${line(20, 70)}${line(20, 75)}</div>
    </div>`;
}

async function loadNFLPlayoffPath(view) {
    const grid = document.getElementById('playersGrid');
    if (!grid) return;
    const token = ++_pp.token;
    clearTimeout(_pp.timer);
    grid.className = ''; grid.style.cssText = '';
    // The page carries its own question as the heading, and a phone needs the room.
    document.getElementById('viewHeader')?.style.setProperty('display', 'none');
    if (window.setBreadcrumb) setBreadcrumb('nfl-playoff-path', null);
    grid.innerHTML = _ppSkeleton();
    const asked = _ppAbbr(String(view || '').replace(/^nfl-playoff-path-?/, '')) || _ppRemembered();
    const saved = await _ppSaved(_nstdSeasonDefault());
    if (token !== _pp.token || !_ppOnPage()) return;
    const ready = !!saved && _ppStillTrue(saved);
    let d;
    try { d = _pp.data = ready ? { ...saved, stale: false } : await _ppLoad({ saved }); } catch (err) {
        if (token !== _pp.token || !_ppOnPage()) return;
        grid.innerHTML = `<div class="pp-wrap"><div class="pp-card pp-error">
            <h1 class="pp-h1">NFL playoff paths</h1>
            <p>We couldn't load this season's NFL results, so there is no path to show. Nothing here is a guess, and we'd rather show nothing than an old answer.</p>
            <button class="md-btn" type="button" data-pp-retry>Try again</button>
            <button class="md-btn" type="button" onclick="navigateTo('nfl-standings')">NFL Standings</button></div></div>`;
        grid.querySelector('[data-pp-retry]').addEventListener('click', () => loadNFLPlayoffPath(view));
        return;
    }
    if (token !== _pp.token || !_ppOnPage()) return;
    const team = d.teams.find(t => t.abbr === asked);
    _pp.abbr = team ? team.abbr : null;
    _ppSyncUrl(_pp.abbr);
    await _ppRender(token);
    if (ready) await _ppConfirm(token, saved);
    _ppSchedule(token);
}

// Drawn from a saved copy that is still true: check it against ESPN, and redraw
// only if something moved (a kickoff time, a clinch mark, a corrected result).
async function _ppConfirm(token, saved) {
    const seen = d => JSON.stringify([d.teams.map(t => [t.abbr, t.mark]), d.games.map(g => [g.id, g.date, g.res, g.status])]);
    const d = await _ppLoad({ saved }).catch(() => null);
    if (!d || d.stale || token !== _pp.token || !_ppOnPage()) return;
    const moved = seen(d) !== seen(_pp.data);
    _pp.data = d;
    if (moved) { _pp.solved.clear(); await _ppRender(token); return; }
    const foot = document.querySelector('.pp-foot');
    if (foot) foot.outerHTML = _ppFoot(d);
}

// The address bar always holds the team's own shareable, crawlable URL.
function _ppSyncUrl(abbr) {
    const view = _ppView(abbr), path = _ppPath(abbr);
    AppState.currentView = view;
    // The entry needs its view even when the address is already right, or Back lands on Home.
    if (location.pathname !== path || location.hash || history.state?.view !== view) history.replaceState({ view }, '', path + location.search);
    const team = abbr && _pp.data.teams.find(t => t.abbr === abbr);
    const title = team ? `What do the ${team.short} need to make the playoffs? | SportStrata` : _PAGE_META['nfl-playoff-path'].title;
    document.title = title;
    document.getElementById('ogTitle')?.setAttribute('content', title);
    const url = `https://sportstrata.cc${path}`;
    document.getElementById('canonicalLink')?.setAttribute('href', url);
    document.getElementById('ogUrl')?.setAttribute('content', url);
}

function _ppPick(abbr) {
    _ppRemember(abbr);
    navigateTo(_ppView(abbr));
}

function _ppPicker(d, abbr) {
    const team = d.teams.find(t => t.abbr === abbr);
    const divs = [...new Set(d.teams.map(t => t.div))].sort();
    const row = div => `<div class="pp-pick__div"><span class="pp-pick__name">${_escHtml(div)}</span>${d.teams.filter(t => t.div === div)
        .sort((a, b) => a.abbr.localeCompare(b.abbr)).map(t => `<a class="pp-pick__team${t.abbr === abbr ? ' pp-pick__team--on' : ''}" href="${_ppPath(t.abbr)}" data-pp-team="${_escHtml(t.abbr)}" aria-label="${_escHtml(t.name)}"${t.abbr === abbr ? ' aria-current="page"' : ''}>
            <img src="${_escHtml(t.logo)}" alt="" width="24" height="24" data-hide-on-error><span>${_escHtml(t.abbr)}</span></a>`).join('')}</div>`;
    return `<details class="pp-pick"${team ? '' : ' open'}>
        <summary>${team ? `<img src="${_escHtml(team.logo)}" alt="" width="28" height="28" data-hide-on-error><span class="pp-pick__cur">${_escHtml(team.name)}</span><span class="pp-pick__hint">Change team</span>` : '<span class="pp-pick__cur">Pick your team</span>'}</summary>
        <div class="pp-pick__grid">${divs.map(row).join('')}</div>
    </details>`;
}

function _ppWhen(g) {
    if (g.live) return g.status;
    if (g.res !== null) return 'Final';
    if (!g.status || /TBD/i.test(g.status)) return `Week ${g.week}, time TBD`;
    const d = new Date(g.date);
    return `${d.toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
}

function _ppMeta(r, ctx) {
    const { record, divRank, divName, team, seeds, now, records } = ctx;
    const seed = seeds[team.abbr];
    const bits = [PlayoffPath.rec(record), `${PlayoffPath.ORD[divRank]} in the ${divName}`];
    if (!r.over) {
        if (seed <= PlayoffPath.CUT) bits.push(`No. ${seed} seed if the season ended today`);
        else {
            const last = records[now[team.conf].order[PlayoffPath.CUT - 1]];
            const gb = ((last.w - record.w) + (record.l - last.l)) / 2;
            bits.push(gb > 0 ? `${gb} game${gb === 1 ? '' : 's'} back of the last wild card` : 'level with the last wild card, behind on a tiebreaker');
        }
        bits.push(`${record.left} game${record.left === 1 ? '' : 's'} left`);
    }
    return bits.join(' · ');
}

const _PP_MARK = {
    need: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/></svg>',
    done: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>',
    dead: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
};
const _PP_MARK_WORD = { need: 'Still needed', done: 'Done', dead: 'Dead' };

function _ppItem(state, text, extra = '') {
    return `<li class="pp-item pp-item--${state}"><span class="pp-item__mark">${_PP_MARK[state]}</span>
        <div class="pp-item__body"><span class="pp-item__text">${_escHtml(text)}</span>${extra}</div>
        <span class="pp-item__state">${_PP_MARK_WORD[state]}</span></li>`;
}

function _ppChecklist(say, r) {
    if (!say.items.length) return '';
    const items = say.items.map(i => {
        const g = i.games && i.games.length === 1 ? `<span class="pp-item__when">${_escHtml(_ppWhen(i.games[0]))}</span>` : '';
        const sub = i.items ? `<ul class="pp-item__list">${i.items.map(x => `<li>${_escHtml(x)}</li>`).join('')}</ul>` : '';
        return _ppItem(i.state, i.text, g + sub);
    }).join('');
    const title = r.status === 'in' ? "What's left to play for" : 'What needs to happen';
    return `<section class="pp-card"><h2 class="pp-h2">${title}</h2>
        <ol class="pp-list">${items}</ol>
        ${say.notes.length ? `<div class="pp-notes">${say.notes.map(n => `<p>${_escHtml(n)}</p>`).join('')}</div>` : ''}</section>`;
}

function _ppGameRow(x, r, ctx) {
    const g = x.game, home = x.own ? g.home === r.abbr : x.score > 0;
    const pick = home ? g.home : g.away;
    const logo = a => { const t = ctx.teams[a]; return `<img src="${_escHtml(t.logo)}" alt="" width="20" height="20" loading="lazy" data-hide-on-error>`; };
    const side = (a, s) => `<span class="pp-game__side${a === pick ? ' pp-game__side--pick' : ''}">${logo(a)}<span>${_escHtml(ctx.names[a])}</span>${g.live ? `<b class="pp-game__score">${s}</b>` : ''}</span>`;
    return `<li class="pp-game"><a href="/nfl/game/${encodeURIComponent(g.id)}" data-pp-game="${_escHtml(g.id)}">
        <span class="pp-game__root">Root for the ${_escHtml(ctx.names[pick])}</span>
        <span class="pp-game__match">${side(g.away, g.awayScore)}<span class="pp-game__at">at</span>${side(g.home, g.homeScore)}</span>
        <span class="pp-game__when">${g.live ? '<span class="pp-live">LIVE</span> ' : ''}${_escHtml(_ppWhen(g))}</span>
        <span class="pp-game__why">${_escHtml(PlayoffPath.why(x, r, ctx))}</span></a></li>`;
}

function _ppGuide(r, ctx) {
    if (r.over || r.status === 'out' || !r.exact) return '';
    if (!r.impacts.length) return `<section class="pp-card"><h2 class="pp-h2">Who to root for</h2><p class="pp-quiet">No game left can change where the ${_escHtml(ctx.names[r.abbr])} finish.</p></section>`;
    const sorted = r.impacts.slice().sort((a, b) => b.own - a.own || Math.abs(b.score) - Math.abs(a.score) || b.moved - a.moved);
    const week = Math.min(...sorted.map(x => x.game.week));
    const rows = a => `<ul class="pp-games">${a.map(x => _ppGameRow(x, r, ctx)).join('')}</ul>`;
    const later = sorted.filter(x => x.game.week !== week);
    return `<section class="pp-card"><h2 class="pp-h2">Who to root for in Week ${week}</h2>${rows(sorted.filter(x => x.game.week === week))}
        ${later.length ? `<h3 class="pp-h3">After that</h3>${rows(later)}` : ''}
        <p class="pp-quiet">Their own games first, then sorted by how many of the ${r.combos.toLocaleString('en-US')} win and loss combinations left each game changes. That is a count of outcomes, not a probability. Games that can't matter are left out.</p></section>`;
}

function _ppField(d, r, ctx) {
    const teamsBy = ctx.teams;
    const confs = [ctx.team.conf, ctx.team.conf === 'AFC' ? 'NFC' : 'AFC'];
    const table = conf => {
        const { order, notes } = ctx.now[conf];
        const pct = a => { const x = ctx.records[a]; return (x.w + x.t / 2) / ((x.w + x.l + x.t) || 1); };
        const row = (a, i) => {
            const up = order[i - 1];
            const sameBlock = up && (i < 4) === (i - 1 < 4);
            const tie = sameBlock && Math.abs(pct(up) - pct(a)) < 1e-9 && PlayoffPath.tieReason(notes, up, a);
            const t = teamsBy[a];
            return `<tr class="${a === r.abbr ? 'pp-me' : ''}${i === PlayoffPath.CUT ? ' pp-cut' : ''}"${a === r.abbr ? ' aria-current="true"' : ''}><td class="pp-seed">${i + 1}</td>
                <td class="pp-team"><a href="${_ppPath(a)}" data-pp-team="${_escHtml(a)}"><img src="${_escHtml(t.logo)}" alt="" width="20" height="20" loading="lazy" data-hide-on-error><span>${_escHtml(t.short)}</span></a>${tie ? `<span class="pp-tie">behind ${_escHtml(teamsBy[up].short)} on ${_escHtml(tie)}</span>` : ''}</td>
                <td class="pp-rec">${PlayoffPath.rec(ctx.records[a])}</td></tr>`;
        };
        return `<div><h3 class="pp-h3">${conf}</h3><table class="pp-table"><thead class="sr-only"><tr><th>Seed</th><th>Team</th><th>Record</th></tr></thead><tbody>${order.slice(0, PlayoffPath.CUT + 3).map(row).join('')}</tbody></table></div>`;
    };
    return `<section class="pp-card"><h2 class="pp-h2">${r.over ? 'The playoff field' : 'If the season ended today'}</h2>
        <div class="pp-field">${confs.map(table).join('')}</div>
        <p class="pp-quiet">Seeds 1 to 4 are division winners, 5 to 7 are wild cards, and the line is the cut. Ties are broken by the <a href="https://www.nfl.com/standings/tie-breaking-procedures" target="_blank" rel="noopener">NFL's official procedure</a>.</p></section>`;
}

async function _ppRender(token) {
    const grid = document.getElementById('playersGrid');
    const d = _pp.data, abbr = _pp.abbr;
    if (!abbr) {
        const ctx = _ppContext(d, d.teams[0].abbr);
        ctx.teams = Object.fromEntries(d.teams.map(t => [t.abbr, t]));
        const over = !d.games.some(g => g.res === null);
        grid.innerHTML = `<div class="pp-wrap">${_ppStale(d)}<h1 class="pp-h1">What does your team need to make the playoffs?</h1>${_ppPicker(d, null)}
            ${_ppField(d, { abbr: null, over }, ctx)}${_ppFoot(d)}</div>`;
        _ppWire(grid);
        return;
    }
    const r = await _ppSolve(d, abbr);
    if (token !== _pp.token || !_ppOnPage()) return;
    const ctx = _ppContext(d, abbr);
    ctx.teams = Object.fromEntries(d.teams.map(t => [t.abbr, t]));
    const say = PlayoffPath.describe(r, { ...ctx, now: ctx.seeds[abbr] });
    const color = (typeof getNFLTeamColor === 'function' && getNFLTeamColor(abbr)) || 'var(--accent)';
    const open = !!grid.querySelector('.pp-pick[open]') && !!grid.querySelector('.pp-verdict[data-abbr]');
    grid.innerHTML = `<div class="pp-wrap">${_ppStale(d)}${_ppPicker(d, abbr)}
        <section class="pp-verdict" data-abbr="${_escHtml(abbr)}" style="--pp-team:${color}">
            <h1 class="pp-h1">What do the ${_escHtml(ctx.names[abbr])} need to make the playoffs?</h1>
            <span class="pp-pill pp-pill--${r.status}">${_escHtml(say.label)}</span>
            <p class="pp-headline">${_escHtml(say.headline)}</p>
            ${say.lead ? `<p class="pp-lead">${_escHtml(say.lead)}</p>` : ''}
            <p class="pp-meta">${_escHtml(_ppMeta(r, ctx))}</p>
        </section>
        ${_ppChecklist(say, r)}
        ${r.status === 'out' ? '<section class="pp-card pp-card--out"><h2 class="pp-h2">How it ended</h2><p id="ppOut" class="pp-quiet">Finding the week it was settled…</p></section>' : ''}
        <div class="pp-share"><button class="md-btn" type="button" data-pp-copy>Copy summary</button><button class="md-btn" type="button" onclick="navigateTo('nfl-team-${_escHtml(abbr)}')">${_escHtml(ctx.names[abbr])} team page</button></div>
        ${_ppGuide(r, ctx)}
        <div id="ppBack"></div>
        ${_ppField(d, r, ctx)}
        ${_ppFoot(d)}</div>`;
    if (open) grid.querySelector('.pp-pick').open = true;
    _ppWire(grid, `${say.share} Full breakdown: sportstrata.cc${_ppPath(abbr)}`);
    if (r.status === 'out') _ppFillOut(d, abbr, ctx, token);
    else if (r.exact) _ppFillBack(d, r, ctx, token);
}

function _ppStale(d) {
    if (!d.stale) return '';
    const at = new Date(d.ts).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return `<p class="pp-stale" role="status">Live results aren't loading. This is the picture as of ${at} ET, and games since then aren't counted.</p>`;
}

function _ppFoot(d) {
    return `<p class="pp-quiet pp-foot">${d.season} regular season. Results, schedule and clinch marks from ESPN; paths and tiebreakers worked out by SportStrata from every game's result. Clinched and eliminated appear only when no result left, drawn games included, can change it, or when the league has already marked it. ${freshnessHtml(d.ts, 10 * 60 * 1000)}</p>`;
}

function _ppWire(grid, summary) {
    grid.querySelectorAll('[data-pp-team]').forEach(a => a.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        _ppPick(a.dataset.ppTeam);
    }));
    grid.querySelectorAll('[data-pp-game]').forEach(a => a.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigateTo(`nfl-game-${a.dataset.ppGame}`);
    }));
    const copy = grid.querySelector('[data-pp-copy]');
    if (copy) copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(summary); copy.textContent = 'Copied'; }
        catch (_) { window.prompt('Copy this summary:', summary); }
        setTimeout(() => { copy.textContent = 'Copy summary'; }, 1800);
    });
}

// Eliminated teams: when it happened, and what they did that week.
async function _ppFillOut(d, abbr, ctx, token) {
    const done = await NflPathSolver.eliminatedWhen({ teams: d.teams, games: d.games, abbr, cut: PlayoffPath.CUT, pause: _ppPause });
    const el = document.getElementById('ppOut');
    if (!el || token !== _pp.token) return;
    if (!done) { el.textContent = 'The league has marked them eliminated.'; return; }
    const g = d.games.find(x => x.week === done.week && (x.home === abbr || x.away === abbr));
    const them = g && PlayoffPath.other(abbr, g);
    const mine = g && (g.home === abbr ? g.homeScore : g.awayScore), theirs = g && (g.home === abbr ? g.awayScore : g.homeScore);
    const week = !g || g.res === null ? 'They did not play a finished game that week.'
        : `That week they ${mine > theirs ? 'beat' : mine < theirs ? 'lost to' : 'tied'} the ${ctx.names[them]}, ${Math.max(mine, theirs)}-${Math.min(mine, theirs)}.`;
    el.textContent = `${done.exact ? `Eliminated in Week ${done.week}` : `Out by the end of Week ${done.week}, if not sooner`}: from then on, no set of results could put them in the top seven. ${week}`;
}

// The latest week's finished games that moved this team's path.
async function _ppFillBack(d, r, ctx, token) {
    const played = d.games.filter(g => g.res !== null);
    if (!played.length || r.over) return;
    const week = Math.max(...played.map(g => g.week));
    const list = await NflPathSolver.lookBack({ teams: d.teams, games: d.games, abbr: r.abbr, cut: PlayoffPath.CUT, week, pause: _ppPause, bySeed: r.status === 'in' });
    const el = document.getElementById('ppBack');
    if (!el || token !== _pp.token || !list.length) return;
    const W = PlayoffPath.wording(ctx.names, r.abbr);
    el.innerHTML = `<section class="pp-card"><h2 class="pp-h2">Already settled in Week ${week}</h2><ul class="pp-list">${list.map(x => {
        const g = x.game, hi = Math.max(g.homeScore, g.awayScore), lo = Math.min(g.homeScore, g.awayScore);
        return `<li class="pp-item pp-item--${x.helped ? 'done' : 'dead'}"><span class="pp-item__mark">${_PP_MARK[x.helped ? 'done' : 'dead']}</span>
            <div class="pp-item__body"><span class="pp-item__text">${_escHtml(`${W.beat({ game: g, res: g.res })}, ${hi}-${lo}`)}</span></div>
            <span class="pp-item__state">${x.helped ? 'Went their way' : 'Went against them'}</span></li>`;
    }).join('')}</ul></section>`;
}

// While a game is on (or should have started), re-read the open weeks every minute.
function _ppSchedule(token) {
    clearTimeout(_pp.timer);
    const now = Date.now();
    const busy = _pp.data.stale || _pp.data.games.some(g => g.res === null && !/TBD/i.test(g.status) && now > Date.parse(g.date) - 60000);
    if (!busy) return;
    _pp.timer = setTimeout(async () => {
        if (token !== _pp.token || !_ppOnPage()) return;
        if (!document.hidden) {
            const before = JSON.stringify([_pp.data.games, _pp.data.stale]);
            try { _pp.data = await _ppLoad({ fresh: true }); } catch (_) { /* _ppLoad falls back to the last good copy */ }
            if (token !== _pp.token || !_ppOnPage()) return;
            if (JSON.stringify([_pp.data.games, _pp.data.stale]) !== before) await _ppRender(token);
        }
        _ppSchedule(token);
    }, 60000);
}

if (typeof window !== 'undefined') {
    window.PlayoffPath = PlayoffPath;
    window.loadNFLPlayoffPath = loadNFLPlayoffPath;
}
