// ============================================================
// College Football Playoff: the selection rules applied to the committee
// ranking, and ESPN's playoff games placed into bracket slots. Pure: no DOM,
// no fetch. js/ncaaf.js fetches and renders. Tests: tests/cfpBracket.test.js
// ============================================================
const CFP = (() => {
    // ESPN group ids (standings tree, checked 2026-12-06). `re` matches a
    // conference title game's headline ("Edward Jones Big 12 Championship").
    const CONFS = {
        '1':   { name: 'ACC',            re: /\bACC\b/ },
        '4':   { name: 'Big 12',         re: /\bBig 12\b/ },
        '5':   { name: 'Big Ten',        re: /\bBig Ten\b/ },
        '8':   { name: 'SEC',            re: /\bSEC\b/ },
        '151': { name: 'American',       re: /\bAmerican\b/ },
        '12':  { name: 'Conference USA', re: /Conference USA|\bC-?USA\b/ },
        '15':  { name: 'MAC',            re: /\bMAC\b|Mid-American/ },
        '17':  { name: 'Mountain West',  re: /Mountain West/ },
        '9':   { name: 'Pac-12',         re: /Pac-12/ },
        '37':  { name: 'Sun Belt',       re: /Sun Belt/ },
        '18':  { name: 'Independent',    re: null },
    };
    const NAME_TO_ID = {
        'ACC': '1', 'Big 12': '4', 'Big Ten': '5', 'SEC': '8', 'American': '151',
        'CUSA': '12', 'Conference USA': '12', 'MAC': '15', 'Mountain West': '17',
        'Pac-12': '9', 'Sun Belt': '37', 'FBS Indep.': '18',
    };

    // Fixed 12-team bracket, no reseeding. Quarterfinals listed in display
    // order; each semifinal joins two of them (1-side v 4-side, 2-side v 3-side).
    const BRACKET_12 = {
        qf: [{ bye: 1, from: [8, 9] }, { bye: 4, from: [5, 12] }, { bye: 2, from: [7, 10] }, { bye: 3, from: [6, 11] }],
        sf: [[0, 1], [2, 3]],
    };

    // 2025 had different bid rules (five highest-ranked champions); only its
    // bracket shape is kept, for placing that season's games.
    const FORMATS = {
        2025: { size: 12, byes: 4, bracket: BRACKET_12, rules: null },
        2026: {
            size: 12, byes: 4, bracket: BRACKET_12,
            rules: {
                power: ['8', '5', '4', '1'],
                g6: ['151', '12', '15', '17', '9', '37'],
                g6NeedsTitle: false,
                notreDame: { id: '87', maxRank: 12 },
            },
        },
    };

    const confName = (id) => (CONFS[id] && CONFS[id].name) || '';

    function parseRanking(raw) {
        const poll = ((raw && raw.rankings) || []).find(r => /committee/i.test(r.name || r.shortName || ''));
        if (!poll) return null;
        const teams = (poll.ranks || []).map(x => {
            const t = x.team || {};
            const confId = String((t.groups && t.groups.id) || NAME_TO_ID[x.conference] || '') || null;
            return {
                rank: x.current,
                id: String(t.id || ''),
                abbr: t.abbreviation || '',
                name: t.location || t.nickname || t.displayName || '',
                logo: t.logo || (t.logos && t.logos[0] && t.logos[0].href) || '',
                color: t.color || '',
                alt: t.alternateColor || '',
                previous: Number.isFinite(x.previous) ? x.previous : null,
                confId,
                conf: x.conference || confName(confId),
                record: x.recordSummary || '',
                bye: !!x.firstRoundBye,
            };
        }).sort((a, b) => a.rank - b.rank);
        return {
            name: poll.name || '',
            week: (poll.occurrence && poll.occurrence.displayValue) || '',
            date: poll.date || '',
            teams,
        };
    }

    function _round(headline) {
        if (!/College Football Playoff/i.test(headline)) return null;
        if (/First Round/i.test(headline)) return 'r1';
        if (/Quarterfinal/i.test(headline)) return 'qf';
        if (/Semifinal/i.test(headline)) return 'sf';
        if (/National Championship/i.test(headline)) return 'final';
        return null;
    }

    function parseGames(raw) {
        return ((raw && raw.events) || []).map(ev => {
            const comp = (ev.competitions && ev.competitions[0]) || {};
            const headline = (comp.notes && comp.notes[0] && comp.notes[0].headline) || '';
            const type = (comp.status && comp.status.type) || (ev.status && ev.status.type) || {};
            const state = type.state || 'pre';
            const round = _round(headline);
            const bowlMatch = headline.match(/ at the (.+)$/);
            const teams = (comp.competitors || []).map(c => {
                const t = c.team || {};
                const rank = c.curatedRank && c.curatedRank.current;
                return {
                    id: String(t.id || ''),
                    abbr: t.abbreviation || '',
                    name: t.location || t.displayName || '',
                    logo: t.logo || '',
                    color: t.color || '',
                    alt: t.alternateColor || '',
                    score: state === 'pre' || c.score == null || c.score === '' ? null : Number(c.score),
                    winner: !!c.winner,
                    seed: rank >= 1 && rank <= 25 ? rank : null,
                    homeAway: c.homeAway || '',
                    record: (c.records && c.records[0] && c.records[0].summary) || '',
                    tbd: !(Number(t.id) > 0),
                };
            });
            return {
                id: String(ev.id || ''),
                date: ev.date || comp.date || '',
                state,
                detail: type.shortDetail || '',
                headline,
                round,
                bowl: round === 'qf' || round === 'sf' ? (bowlMatch ? bowlMatch[1] : '') : '',
                venue: (comp.venue && comp.venue.fullName) || '',
                conferenceGame: !!comp.conferenceCompetition,
                teams,
            };
        });
    }

    const hasField = (games) => (games || []).some(g => g.round && g.teams.some(t => !t.tbd));

    // By headline only: ESPN sends conferenceCompetition:false on title games.
    const titleConf = (g) => (g && !g.round && /Championship/.test(g.headline))
        ? (Object.keys(CONFS).find(k => CONFS[k].re && CONFS[k].re.test(g.headline)) || null) : null;
    const isTitleGame = (g) => titleConf(g) != null;

    function champions(games) {
        const out = {};
        for (const g of games || []) {
            const id = titleConf(g);
            if (!id || g.state !== 'post') continue;
            const w = g.teams.find(t => t.winner);
            if (w) out[id] = { team: w, final: true, gameId: g.id };
        }
        return out;
    }

    function project(ranking, champs, format) {
        if (!ranking || !format || !format.rules) return null;
        const R = format.rules;
        const teams = ranking.teams;
        const used = new Set();
        const field = [];
        const pending = [];
        const add = (e) => { field.push(e); if (e.team) used.add(e.team.id); };
        const byId = (id) => teams.find(t => t.id === id);

        for (const conf of R.power) {
            const name = confName(conf);
            const ch = (champs || {})[conf];
            if (ch && ch.final && ch.team) {
                const t = byId(ch.team.id);
                add({ team: t || { ...ch.team, conf: name, confId: conf }, rank: t ? t.rank : null, kind: 'auto', reason: `Auto bid: ${name} champion` });
                continue;
            }
            const leader = teams.find(t => t.confId === conf && !used.has(t.id));
            if (leader) {
                add({ team: leader, rank: leader.rank, kind: 'projected', reason: `Projected: leads the ${name} in the committee ranking` });
            } else {
                add({ team: null, rank: null, kind: 'projected', reason: `${name} champion (not in the committee's Top 25)` });
                pending.push(`The ${name} champion is not in the committee's public Top 25.`);
            }
        }

        const g6 = teams.find(t => R.g6.includes(t.confId) && !used.has(t.id)
            && (!R.g6NeedsTitle || Object.values(champs || {}).some(c => c.team && c.team.id === t.id)));
        if (g6) {
            add({ team: g6, rank: g6.rank, kind: 'g6', reason: `Auto bid: highest-ranked Group of Six team (${confName(g6.confId) || g6.conf})` });
        } else {
            add({ team: null, rank: null, kind: 'g6', reason: "Highest-ranked Group of Six team (outside the committee's public Top 25)" });
            pending.push("No Group of Six team is in the committee's public Top 25, so the final ranking decides who takes that bid.");
        }

        const nd = byId(R.notreDame.id);
        if (nd && nd.rank <= R.notreDame.maxRank && !used.has(nd.id)) {
            add({ team: nd, rank: nd.rank, kind: 'notredame', reason: `Auto bid: Notre Dame ranked in the top ${R.notreDame.maxRank}` });
        }

        for (const t of teams) {
            if (field.length >= format.size) break;
            if (!used.has(t.id)) add({ team: t, rank: t.rank, kind: 'atlarge', reason: `At-large: committee No. ${t.rank}` });
        }

        const order = (e) => e.rank != null ? e.rank : (e.team ? 1000 : 2000);
        field.sort((a, b) => order(a) - order(b));
        field.forEach((e, i) => { e.seed = i + 1; e.bye = e.seed <= format.byes; });

        const out = teams.filter(t => !used.has(t.id));
        return {
            week: ranking.week,
            field,
            pending,
            firstOut: out.slice(0, 4).map(t => ({ team: t, rank: t.rank })),
            bumped: out.filter(t => t.rank <= format.size).map(t => ({ team: t, rank: t.rank })),
        };
    }

    function bracket(field, games, format) {
        const B = format.bracket;
        const fieldSeed = (id) => { const e = (field || []).find(x => x.team && x.team.id === id); return e ? e.seed : null; };
        const entry = (seed) => {
            const f = (field || []).find(e => e.seed === seed);
            return f && f.team ? { ...f.team, seed, tbd: false } : { tbd: true, seed, label: f ? f.reason : `Seed ${seed}` };
        };
        const tbd = (label) => ({ tbd: true, seed: null, label });
        const blank = () => ({ gameId: null, date: '', state: 'pre', detail: '', bowl: '', venue: '', winner: null });

        const r1 = B.qf.map(q => ({ ...blank(), seeds: q.from, teams: [entry(q.from[0]), entry(q.from[1])] }));
        const qf = B.qf.map(q => ({ ...blank(), bye: q.bye, teams: [entry(q.bye), tbd(`Winner of ${q.from.join('/')}`)] }));
        const sf = B.sf.map(([a, b]) => ({ ...blank(), from: [a, b], teams: [tbd(`Winner of the ${B.qf[a].bye}-seed quarterfinal`), tbd(`Winner of the ${B.qf[b].bye}-seed quarterfinal`)] }));
        const final = { ...blank(), teams: [tbd('Semifinal winner'), tbd('Semifinal winner')] };

        const group = (s) => B.qf.findIndex(q => q.bye === s || q.from.includes(s));
        const unplaced = [];
        const dates = {};

        for (const g of games || []) {
            if (!g.round) continue;
            const d = dates[g.round] || (dates[g.round] = { from: g.date, to: g.date });
            if (g.date < d.from) d.from = g.date;
            if (g.date > d.to) d.to = g.date;

            const known = g.teams.filter(t => !t.tbd).map(t => ({ ...t, seed: (t.seed >= 1 && t.seed <= format.size ? t.seed : null) || fieldSeed(t.id) }));
            const seeds = known.map(t => t.seed).filter(Boolean);
            let slot = null;
            if (g.round === 'final') slot = final;
            else if (!seeds.length) continue;
            else if (g.round === 'r1') slot = r1[B.qf.findIndex(q => seeds.some(s => q.from.includes(s)))];
            else if (g.round === 'qf') slot = qf[B.qf.findIndex(q => seeds.some(s => q.bye === s || q.from.includes(s)))];
            else if (g.round === 'sf') slot = sf[B.sf.findIndex(p => seeds.some(s => p.includes(group(s))))];
            if (!slot) { unplaced.push(g); continue; }

            Object.assign(slot, { gameId: g.id, date: g.date, state: g.state, detail: g.detail, bowl: g.bowl, venue: g.venue });
            if (known.length === 2) {
                slot.teams = known.sort((a, b) => (a.seed || 99) - (b.seed || 99));
            } else if (known.length === 1) {
                const k = known[0];
                const i = slot.teams.findIndex(t => t.seed === k.seed);
                slot.teams[i >= 0 ? i : slot.teams.findIndex(t => t.tbd)] = k;
            }
            slot.winner = g.state === 'post' ? (known.find(t => t.winner) || null) : null;
        }
        return { r1, qf, sf, final, unplaced, dates };
    }

    // Season stats per team from final games ({home, away, homeScore,
    // awayScore, homeRank, awayRank}, ranks at kickoff) and computeSRS
    // output. Scoring counts every game; schedule strength is the mean rating
    // of rated (FBS) opponents only. Ranks run 1 = best among rated teams.
    function teamStats(games, ratings) {
        const rated = (ratings || []).filter(r => r.gamesPlayed > 0);
        const out = { ranked: rated.length };
        if (!rated.length) return out;
        const rating = new Map(rated.map(r => [r.team, r.rating]));
        const acc = new Map(rated.map(r => [r.team, { gp: 0, pf: 0, pa: 0, opp: [], w: 0, l: 0, tw: 0, tl: 0 }]));
        const side = (team, pf, pa, oppTeam, oppRank) => {
            const a = acc.get(team);
            if (!a) return;
            a.gp++; a.pf += pf; a.pa += pa;
            if (pf !== pa) pf > pa ? a.tw++ : a.tl++;
            if (rating.has(oppTeam)) a.opp.push(rating.get(oppTeam));
            if (oppRank >= 1 && oppRank <= 25 && pf !== pa) pf > pa ? a.w++ : a.l++;
        };
        for (const g of games || []) {
            const hs = Number(g.homeScore), as = Number(g.awayScore);
            if (!Number.isFinite(hs) || !Number.isFinite(as)) continue;
            side(g.home, hs, as, g.away, g.awayRank);
            side(g.away, as, hs, g.home, g.homeRank);
        }
        const round = (x) => Math.round(x * 1000) / 1000;
        for (const [team, a] of acc) {
            out[team] = {
                gp: a.gp,
                record: `${a.tw}-${a.tl}`,
                ppg: a.gp ? a.pf / a.gp : null,
                oppg: a.gp ? a.pa / a.gp : null,
                margin: a.gp ? (a.pf - a.pa) / a.gp : null,
                rating: rating.get(team),
                sos: a.opp.length ? round(a.opp.reduce((s, x) => s + x, 0) / a.opp.length) : null,
                vsRanked: { w: a.w, l: a.l },
            };
        }
        const rankBy = (key, field) => {
            const list = [...acc.keys()].filter(t => out[t][key] != null).sort((x, y) => out[y][key] - out[x][key]);
            list.forEach((t, i) => { out[t][field] = i + 1; });
        };
        rankBy('rating', 'ratingRank');
        rankBy('sos', 'sosRank');
        return out;
    }

    return { FORMATS, CONFS, parseRanking, parseGames, hasField, isTitleGame, champions, project, bracket, teamStats };
})();
