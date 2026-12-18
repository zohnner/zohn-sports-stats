// js/scorebug.js — D-047 S2. One scorebug anatomy for every sport (the cohesion centerpiece).
//
// Sport-agnostic model (normalize once per sport, render everywhere):
//   { sport, key, id, status:'upcoming'|'live'|'final', pillCls, pillLabel,
//     hasScore, away:{abbr,name,score,logo,color,winner}, home:{...},
//     liveHtml, matchHtml, ariaExtra }
// Builders own brand invariants (D-047): state language (pill class + LIVE pulse),
// numeric voice (scores in the mono .*-score classes), team-color edge, logo slot.
// Sport-specific live payloads (MLB inning/outs/bases; football down-and-distance)
// bake into `liveHtml`/`matchHtml` by that sport's normalizer, so the builders stay
// identical across sports. Consumers migrate to these one at a time (S2).
// Basketball (NBA/NCAAB/WNBA) added 2026-09-14, D-161 follow-up -- no live
// spatial payload exists for any of the three (unlike MLB/football), so
// their normalizer leaves liveHtml/matchHtml empty rather than inventing one.

(function (global) {
    'use strict';
    const esc = s => (typeof _escHtml === 'function') ? _escHtml(s) : String(s == null ? '' : s);
    const lastName = n => n ? String(n).split(' ').slice(-1)[0] : 'TBD';

    // ── MLB live-state fragments (brand invariant: identical vocabulary everywhere) ──
    function mlbInningTag(ls) {
        if (!ls || !ls.currentInning) return null;
        const n = ls.currentInning, s = ls.inningState || '';
        if (/middle/i.test(s)) return `MID ${n}`;
        if (/end/i.test(s)) return `END ${n}`;
        return `${ls.isTopInning ? '▲' : '▼'}${n}`;
    }
    function baseDiamond(b) {
        const d = (cx, cy, on) =>
            `<polygon class="hgc-base${on ? ' hgc-base--on' : ''}" points="${cx},${cy - 4.2} ${cx + 4.2},${cy} ${cx},${cy + 4.2} ${cx - 4.2},${cy}"/>`;
        return `<svg class="hgc-diamond" width="30" height="20" viewBox="0 0 30 20" aria-hidden="true">`
            + d(15, 6, b.second) + d(8, 12, b.third) + d(22, 12, b.first) + `</svg>`;
    }
    function outsDots(o) {
        return `<span class="hgc-outs" aria-hidden="true">${[0, 1, 2].map(i => `<span class="hgc-out-dot${i < o ? ' hgc-out-dot--on' : ''}"></span>`).join('')}</span>`;
    }

    // Start time in Eastern, the convention US broadcasts use. The zone comes
    // from Intl, not a fixed UTC-4: that offset put every November-March start
    // an hour late ("8:00 PM ET" for a 7:00 PM EST tip). A game on another
    // Eastern day carries its weekday. short drops " ET" for the ticker.
    const ET = 'America/New_York';
    function startLabel(dateStr, now, short) {
        const d = new Date(dateStr || NaN);
        if (isNaN(d)) return short ? 'TBD' : 'Scheduled';
        const day = x => x.toLocaleDateString('en-US', { timeZone: ET });
        const time = d.toLocaleTimeString('en-US', { timeZone: ET, hour: 'numeric', minute: '2-digit' });
        const wd = day(d) === day(new Date(now == null ? Date.now() : now))
            ? '' : d.toLocaleDateString('en-US', { timeZone: ET, weekday: 'short' }) + ' ';
        return wd + time + (short ? '' : ' ET');
    }
    // A Scores page's games by Eastern day: live first, then today, what's
    // next, then what's done, latest day first. picked (a week chosen by hand)
    // runs straight through in date order instead.
    // → [{ label, live, games }]; label is '' when today is all there is.
    function daySections(games, now, picked) {
        const key = d => d.toLocaleDateString('en-CA', { timeZone: ET });
        const today = key(new Date(now)), near = n => key(new Date(now + n * 864e5));
        const days = new Map(), live = [];
        (games || []).forEach(g => {
            if (g.isLive) { live.push(g); return; }
            const d = new Date(g.date || NaN), k = picked === 'day' || isNaN(d) ? '' : key(d);
            if (!days.has(k)) days.set(k, []);
            days.get(k).push(g);
        });
        const name = k => !k ? (picked === 'day' ? 'Other games' : 'Date to be set') : k === today ? 'Today' : k === near(1) ? 'Tomorrow' : k === near(-1) ? 'Yesterday'
            : new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' });
        const dated = [...days.keys()].filter(Boolean).sort();
        const order = picked ? dated : [...dated.filter(k => k >= today), ...dated.filter(k => k < today).reverse()];
        if (days.has('')) order.push('');
        const out = order.map(k => ({ label: name(k), live: false, games: days.get(k).sort((a, b) => !!a.isFinal - !!b.isFinal) }));
        if (live.length) out.unshift({ label: `${live.length} game${live.length > 1 ? 's' : ''} in progress`, live: true, games: live });
        if (out.length === 1 && !out[0].live && (out[0].label === 'Today' || picked === 'day')) out[0].label = '';
        return out;
    }
    // The games a basketball ticker shows: under way, over, or starting today
    // (Eastern). Counting only live/final games left the NBA and WNBA tickers
    // as skeleton pills every day until the first tip.
    function tickerGames(games, now) {
        const day = x => new Date(x).toLocaleDateString('en-US', { timeZone: ET });
        const today = day(now == null ? Date.now() : now);
        return (games || []).filter(g => g && (g.isFinal || g.isLive
            || (g.homeTeam && g.homeTeam.score > 0) || (g.awayTeam && g.awayTeam.score > 0)
            || (g.date && !isNaN(new Date(g.date)) && day(g.date) === today)));
    }
    // statsapi files a postponed or canceled game under abstractGameState
    // "Final" (checked 2026-11-17: all 13 from April-May 2026), and NBA's
    // isFinal is ESPN state "post", which a postponement also has. It was
    // never played, so it is not a final.
    const NOT_PLAYED = /postpon|cancel/i;
    // A game that will not start at its listed time says so instead of a time.
    function offScheduleLabel(text) {
        const t = String(text || '');
        if (/postpon/i.test(t)) return 'Postponed';
        if (/cancel/i.test(t)) return 'Canceled';
        if (/suspend/i.test(t)) return 'Suspended';
        if (/delay/i.test(t)) return 'Delayed';
        if (/\bTBD\b|\bTBA\b/i.test(t)) return 'TBD';
        return '';
    }
    function upcomingLabels(dateStr, statusText, tbd) {
        const off = offScheduleLabel(statusText) || (tbd ? 'TBD' : '');
        return off ? { pillLabel: off, startShort: off } : { pillLabel: startLabel(dateStr), startShort: startLabel(dateStr, null, true) };
    }

    // What the home card adds per team: a short name, the record, and both team
    // colors. NFL has a hand-tuned primary (getNFLTeamColor); ESPN's own hex,
    // which arrives without a '#', covers everyone else.
    function strataSide(t, sport) {
        const hex = c => /^[0-9a-f]{6}$/i.test(c || '') ? '#' + c : null;
        const own = sport === 'nfl' && typeof getNFLTeamColor === 'function' ? getNFLTeamColor(t && t.abbr) : null;
        const primary = own || hex(t && t.color);
        return {
            short: (t && t.short) || '', record: (t && t.record) || '',
            // espn: a third choice when the tuned primary is too pale for the theme (Packers gold on white).
            colors: primary ? { primary, secondary: hex(t && t.altColor), espn: hex(t && t.color) } : null,
        };
    }

    // ── Normalizer: MLB schedule game → model ──
    function normalizeMLBGame(g) {
        const t = g.teams || {};
        const teamColor = ab => (typeof getMLBTeamColors === 'function' ? getMLBTeamColors(ab).primary : '#7c8df0');
        const teamName = (ab, full) => (typeof getMLBTeamColors === 'function' && getMLBTeamColors(ab).name) || full || ab;
        const logoById = id => (typeof getMLBTeamLogoUrl === 'function' && id) ? getMLBTeamLogoUrl(id) : '';
        const darkSafe = ab => !!(typeof getMLBTeamColors === 'function' && getMLBTeamColors(ab).darkSafe);
        const side = k => {
            const tm = t[k]?.team || {};
            const abbr = tm.abbreviation || '?';
            // A postseason leagueRecord counts only that round.
            const rec = g.gameType === 'R' ? t[k]?.leagueRecord : null;
            return { id: tm.id, record: rec ? `${rec.wins}-${rec.losses}` : '', hits: g.linescore?.teams?.[k]?.hits, abbr, name: teamName(abbr, tm.name), score: t[k]?.score, logo: logoById(tm.id), color: teamColor(abbr), darkSafe: darkSafe(abbr),
                short: tm.teamName || teamName(abbr), colors: typeof getMLBTeamColors === 'function' ? getMLBTeamColors(abbr) : null };
        };
        const away = side('away'), home = side('home');
        const status = g.status?.detailedState || '', abstract = g.status?.abstractGameState || '';
        const notPlayed = NOT_PLAYED.test(status);
        const isFinal = !notPlayed && (abstract === 'Final' || /final|game over|completed/i.test(status));
        const isLive = !isFinal && (abstract === 'Live' || /in progress/i.test(status));
        const st = isLive ? 'live' : isFinal ? 'final' : 'upcoming';
        home.winner = isFinal && (home.score ?? 0) > (away.score ?? 0);
        away.winner = isFinal && (away.score ?? 0) > (home.score ?? 0);
        const hasScore = isFinal || isLive;

        const ls = g.linescore || null;
        const inningTag = isLive ? mlbInningTag(ls) : null;
        let pillLabel, startShort = '';
        if (isFinal) pillLabel = 'Final';
        else if (isLive) pillLabel = inningTag || 'Live';
        else ({ pillLabel, startShort } = upcomingLabels(g.gameDate, status, g.status?.startTimeTBD));

        const inState = ls?.inningState || '';
        const activeHalf = isLive && /top|bottom/i.test(inState);
        const off = ls?.offense || {};
        const outs = Number.isFinite(ls?.outs) ? ls.outs : 0;
        const balls = Number.isFinite(ls?.balls) ? ls.balls : null;
        const strikes = Number.isFinite(ls?.strikes) ? ls.strikes : null;
        const countHtml = (balls != null && strikes != null) ? `<span class="hgc-count">${balls}-${strikes}</span>` : '';
        const liveHtml = activeHalf
            ? `<div class="hgc-live">${baseDiamond({ first: !!off.first, second: !!off.second, third: !!off.third })}${outsDots(outs)}${countHtml}</div>`
            : '';

        const awayPP = t.away?.probablePitcher?.fullName, homePP = t.home?.probablePitcher?.fullName;
        const pitcherNm = ls?.defense?.pitcher?.fullName, batterNm = ls?.offense?.batter?.fullName;
        const matchHtml = (activeHalf && (pitcherNm || batterNm))
            ? `<div class="hgc-pitchers hgc-pitchers--live">P ${esc(lastName(pitcherNm))} · AB ${esc(lastName(batterNm))}</div>`
            : (!isFinal && !isLive && (awayPP || homePP)
                ? `<div class="hgc-pitchers">${esc(lastName(awayPP))} vs ${esc(lastName(homePP))}</div>` : '');

        // Win expectancy from the MLB live game's own table (LG_WE_TABLE,
        // js/liveGame.js) on the linescore this card already has.
        const wp = (activeHalf && ls && typeof _lgWinProbFromRawState === 'function')
            ? _lgWinProbFromRawState(ls.isTopInning ? 0 : 1, ls.currentInning, outs,
                (off.first ? 1 : 0) + (off.second ? 2 : 0) + (off.third ? 4 : 0),
                (t.home?.score ?? 0) - (t.away?.score ?? 0))
            : null;

        return {
            sport: 'mlb', key: `mlb-${g.gamePk}`, id: g.gamePk, wp, wpSrc: 'WE table',
            status: st, pillCls: isFinal ? 'final' : isLive ? 'live' : 'sched', pillLabel, startShort,
            hasScore, away, home, liveHtml, matchHtml,
            periods: ls?.innings ? { away: ls.innings.map(i => i.away?.runs), home: ls.innings.map(i => i.home?.runs) } : null,
            outsGone: isLive && ls?.currentInning ? (ls.currentInning - 1) * 6 + (/end/i.test(inState) ? 6 : /middle/i.test(inState) ? 3 : (/bottom/i.test(inState) ? 3 : 0) + Math.min(3, outs)) : null,
            ariaExtra: activeHalf ? `, ${inningTag || 'live'}, ${outs} out${outs === 1 ? '' : 's'}` : '',
        };
    }

    // ESPN's displayClock sits at "0:00" through halftime and every quarter
    // break (live-observed 2026-10-04: seven games at once read "0:00" in the
    // ticker while the Scores cards correctly said "Halftime"). A stopped
    // clock defers to the status text; anything unrecognized says LIVE rather
    // than a 0:00 that reads like the game clock ran out mid-quarter.
    function _footballLivePill(g) {
        if (g.clock && g.clock !== '0:00') return g.clock;
        const st = String(g.statusText || '').trim();
        if (/^half/i.test(st)) return 'HALF';
        const end = st.match(/^end of (\w+)/i);
        if (end) return `END ${end[1].toUpperCase()}`;
        return 'LIVE';
    }

    // ── Normalizer: football (NFL / NCAAF share the same scoreboard shape) → model ──
    // g: { id, date, isFinal, isLive, clock?, statusText?, broadcast?, homeTeam:{abbr,name,score,logo,winner,rank?}, awayTeam:{...} }
    function _normalizeFootball(g, sport) {
        const mk = t => ({
            abbr: (t && t.abbr) || '?', name: (t && (t.name || t.abbr)) || '?',
            score: t ? t.score : 0, logo: (t && t.logo) || '', color: '', winner: !!(t && t.winner),
            rank: (t && t.rank) || null,
            ...strataSide(t, sport),
        });
        const isLive = !!g.isLive, isFinal = !g.isLive && !!g.isFinal && !NOT_PLAYED.test(g.statusText || '');
        // D-043 3a (Kael): broadcast network is a football-specific need next to
        // kickoff time — MLB's card doesn't carry the equivalent. Muted caption,
        // same slot MLB uses for probable-pitcher text (matchHtml), not a new one.
        const matchHtml = g.broadcast ? `<div class="hgc-pitchers">${esc(g.broadcast)}</div>` : '';
        const up = (isLive || isFinal) ? { startShort: '' } : upcomingLabels(g.date, g.statusText);
        return {
            sport, key: `${sport}-${g.id}`, id: g.id,
            wp: isLive && Number.isFinite(g.winProb) ? g.winProb : null, wpSrc: 'ESPN model',
            status: isLive ? 'live' : isFinal ? 'final' : 'upcoming',
            pillCls: isFinal ? 'final' : isLive ? 'live' : 'sched',
            pillLabel: isLive ? _footballLivePill(g) : isFinal ? 'Final' : up.pillLabel,
            startShort: up.startShort,
            hasScore: isLive || isFinal,
            home: mk(g.homeTeam), away: mk(g.awayTeam),
            liveHtml: '', matchHtml, ariaExtra: '', periods: g.linescores || null, clockText: g.statusText || '',
        };
    }
    function normalizeNFLGame(g) { return _normalizeFootball(g, 'nfl'); }
    function normalizeNCAAFGame(g) { return _normalizeFootball(g, 'ncaaf'); }

    // ── Normalizer: basketball (NBA / NCAAB / WNBA share the same scoreboard
    // shape — confirmed live 2026-09-14 by comparing fetchNBAScoreboard/
    // fetchNCAABScoreboard/fetchWNBAScoreboard's own mapping code directly,
    // not assumed from the football precedent) → model.
    // g: { id, date, isFinal, isLive, statusText, homeTeam:{abbr,name,score,logo,winner,rank?}, awayTeam:{...} }
    // Built to close a real, pre-existing gap: the home page's own merged
    // ticker (_updateHomeTicker, js/app.js) only ever normalized MLB/NFL/
    // NCAAF games because no basketball normalizer existed here — NCAAB and
    // WNBA games have never appeared in the home ticker banner, and NBA
    // inherited the same gap when it shipped. This one normalizer, wired
    // into _updateHomeTicker + setupTickerClicks, closes it for all three at
    // once rather than three separate near-duplicate fixes.
    function _normalizeBasketball(g, sport) {
        const mk = t => ({
            abbr: (t && t.abbr) || '?', name: (t && (t.name || t.abbr)) || '?',
            score: t ? t.score : 0, logo: (t && t.logo) || '', color: '', winner: !!(t && t.winner),
            rank: (t && t.rank) || null,
            ...strataSide(t, sport),
        });
        const isLive = !!g.isLive, isFinal = !g.isLive && !!g.isFinal && !NOT_PLAYED.test(g.statusText || '');
        const up = (isLive || isFinal) ? { startShort: '' } : upcomingLabels(g.date, g.statusText);
        return {
            sport, key: `${sport}-${g.id}`, id: g.id,
            wp: isLive && Number.isFinite(g.winProb) ? g.winProb : null, wpSrc: 'ESPN model',
            status: isLive ? 'live' : isFinal ? 'final' : 'upcoming',
            pillCls: isFinal ? 'final' : isLive ? 'live' : 'sched',
            // Live, g.statusText is ESPN's own clock/period text ("12:04 - 2nd").
            pillLabel: isLive ? (g.statusText || 'LIVE') : isFinal ? 'Final' : up.pillLabel,
            startShort: up.startShort,
            hasScore: isLive || isFinal,
            home: mk(g.homeTeam), away: mk(g.awayTeam),
            liveHtml: '', matchHtml: '', ariaExtra: '', periods: g.linescores || null, clockText: g.statusText || '',
        };
    }
    function normalizeNBAGame(g) { return _normalizeBasketball(g, 'nba'); }
    function normalizeNCAABGame(g) { return _normalizeBasketball(g, 'ncaab'); }
    function normalizeWNBAGame(g) { return _normalizeBasketball(g, 'wnba'); }

    // League glyph (D-043 3a, Vera) — a muted inline mark, not a colored badge
    // (border=identity/badge=state discipline stays); lets a mixed "All" tab
    // scan by sport at a glance. Shown on every card, not just the mixed tab —
    // one rendering path, no tab-aware branching in the builder itself.
    // Returns an _ICON key (js/config.js), not a raw emoji character, since
    // the 2026-09-07 emoji-removal pass -- both call sites below already
    // guard with `glyph ? ... : ''`, so returning '' for an unmapped sport
    // is unchanged behavior.
    function _leagueGlyph(sport) {
        if (sport === 'mlb') return 'baseball';
        if (sport === 'nfl' || sport === 'ncaaf') return 'football';
        if (sport === 'nba' || sport === 'ncaab' || sport === 'wnba') return 'basketball';
        return '';
    }

    // ── Live win probability (D-216) ──
    // Every reading a page sees, per game, for this session only: the trace
    // starts when the page opens (backfilling would cost a /summary request
    // per game). A reading is kept only when it changes.
    const _wpHist = new Map();
    function recordWP(key, v) {
        if (!Number.isFinite(v)) return [];
        const h = _wpHist.get(key) || [];
        if (h[h.length - 1] !== v) { h.push(v); if (h.length > 120) h.shift(); }
        _wpHist.set(key, h);
        return h;
    }
    const pct = v => Math.round(v * 100);
    // DESIGN.md: an estimate never claims certainty, so 0 and 100 read <1 and >99.
    const pctText = v => { const n = v * 100; return n > 99.5 ? '>99' : n < 0.5 ? '<1' : String(Math.round(n)); };
    // One row for every live card: away %, the home-side trace, home %, and
    // the home side's change since the previous reading. The source names
    // itself (receipts rule): ESPN's model, or the MLB win-expectancy table.
    function wpRow(m) {
        if (!m || m.status !== 'live' || !Number.isFinite(m.wp)) return '';
        const h = recordWP(m.key, m.wp);
        const d = h.length > 1 ? pct(h[h.length - 1]) - pct(h[h.length - 2]) : 0;
        const delta = d ? `<span class="hgc-wp-delta">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>` : '';
        const label = `Win probability: ${m.away.abbr} ${pctText(1 - m.wp)}%, ${m.home.abbr} ${pctText(m.wp)}%${d ? `, ${m.home.abbr} ${d > 0 ? 'up' : 'down'} ${Math.abs(d)} since the last update` : ''}. Source: ${m.wpSrc}.`;
        const spark = typeof _sparkSvg === 'function' ? _sparkSvg(h, { min: 0, max: 1, mid: 0.5, w: 88, h: 22 }) : '';
        return `<div class="hgc-wp" role="img" aria-label="${esc(label)}" title="${esc(label)}">`
            + `<span class="hgc-wp-side">${esc(m.away.abbr)} ${pctText(1 - m.wp)}</span>`
            + `<span class="hgc-wp-trace">${spark}</span>`
            + `<span class="hgc-wp-side">${pctText(m.wp)} ${esc(m.home.abbr)}${delta}</span>`
            + `<span class="hgc-wp-src">${esc(m.wpSrc === 'ESPN model' ? 'ESPN' : 'WE')}</span>`
            + `</div>`;
    }

    // ── Lead line (D-253) ──
    // Who was ahead and by how much, start to finish, drawn between the two
    // team rows: up toward the away row when they lead, down toward home.
    // Plain percentages, so one string works at any width and on the share card.
    function flowHtml(m, pts, pair) {
        const l = GameStrata.line(m, pts);
        const at = (x, y) => `left:${x}%;top:${y}%`;
        return `<div class="hgc-flow" aria-hidden="true"><i class="hgc-flow-mid"></i><div class="hgc-flow-plot">${l ? `
            ${l.ticks.map(x => `<i class="hgc-flow-tick" style="left:${x}%"></i>`).join('')}
            <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${l.away}" fill="${esc(pair.away.fill)}"/><path d="${l.home}" fill="${esc(pair.home.fill)}"/></svg>
            <i class="hgc-dot" style="${at(l.dot.x, l.dot.y)}${l.dot.side === 'tie' ? '' : `;background:${esc(pair[l.dot.side].fill)}`}"></i>
            ${l.peak ? `<span class="hgc-flow-peak hgc-flow-peak--${l.peak.side}" style="left:clamp(var(--space-1), ${l.peak.x}%, calc(100% - 26px))">+${l.peak.lead}</span>` : ''}` : ''}
        </div></div>`;
    }
    // The parts of a strata card that depend on the game's scoring points, so
    // GameDay can swap them in when the points arrive.
    function cardParts(m, opts) {
        const flows = GameStrata.has(m.sport) && m.status !== 'upcoming';
        const pts = flows && opts.pointsOf ? opts.pointsOf(m, opts) : null;
        const pair = GameStrata.colors(m);
        const head = GameStrata.headline(m, { slateHigh: opts.slateHigh, points: pts });
        return {
            pair, head, flow: flows ? flowHtml(m, pts, pair) : '',
            // A final holds the headline's height before its points load.
            headHtml: head ? `<div class="hgc-head"><button type="button" class="hgc-headline" aria-expanded="false" onclick="event.stopPropagation();Scorebug.toggleRule(this)" onkeydown="event.stopPropagation()">
                    ${esc(head.text).replace(/(\d)-(?=\d)/g, '$1\u2060-\u2060')}<span class="hgc-rule">${esc(head.rule)}</span>
                </button></div>` : flows && m.status === 'final' ? '<div class="hgc-head"></div>' : '',
            label: cardLabel(m, head),
        };
    }
    function cardLabel(m, head) {
        const side = s => `${s.rank ? `No. ${s.rank} ` : ''}${s.name}${m.hasScore ? ` ${s.score ?? 0}` : ''}`;
        return `${side(m.away)} at ${side(m.home)}, ${m.pillLabel}${m.ariaExtra}${head ? `. ${head.text}` : ''}`;
    }
    // Headline tap: show the rule that produced it, without opening the game.
    function toggleRule(btn) {
        btn.setAttribute('aria-expanded', String(btn.getAttribute('aria-expanded') !== 'true'));
    }

    // ── Builder: grid/landing score card (reproduces the .home-game-card anatomy) ──
    function renderScoreCard(m, opts) {
        opts = opts || {};
        // opts.strata (home grid): lead line and headline. opts.pointsOf(m, opts)
        // supplies the game's scoring points (GameDay.pointsOf). opts.extra: more
        // rows under the headline; opts.teamGo(side): a view the team name opens.
        const strata = !!opts.strata && typeof GameStrata !== 'undefined';
        const parts = strata ? cardParts(m, opts) : null;
        const star = typeof opts.favStar === 'function' ? opts.favStar : () => '';
        const fmt = n => m.hasScore ? (n ?? 0) : '';
        const glyph = _leagueGlyph(m.sport);
        // opts.go: a view to open on click, for grids that have no click wiring of their own.
        const go = opts.go ? esc(opts.go) : '';
        const goAttrs = go ? ` onclick="navigateWithTransition('${go}')" onkeydown="if(event.key==='Enter')navigateWithTransition('${go}')"` : '';
        // --sweep: the color GameDay.land sends across the row when this team scores.
        const rowStyle = s => strata ? ` style="--sweep:${esc(parts.pair[s === m.away ? 'away' : 'home'].fill)}"` : '';
        const nameHtml = s => {
            const to = opts.teamGo ? opts.teamGo(s) : '';
            return to ? `<a class="hgc-name" href="#${esc(to)}" onclick="event.stopPropagation();event.preventDefault();navigateTo('${esc(to)}')" onkeydown="event.stopPropagation()">${esc(s.short || s.abbr)}</a>`
                : `<span class="hgc-name">${esc(s.short || s.abbr)}</span>`;
        };
        const abbrHtml = s => strata
            ? `${nameHtml(s)}${s.record ? `<span class="hgc-record">${esc(s.record)}</span>` : ''}`
            : esc(s.abbr);
        const row = (s) => `
                <div class="hgc-row${strata && s.winner ? ' hgc-row--won' : ''}"${rowStyle(s)}>
                    ${s.logo ? `<img class="hgc-team-logo${s.darkSafe ? ' hgc-team-logo--chip' : ''}" src="${esc(s.logo)}" alt="${esc(s.abbr)}" data-hide-on-error>` : `<span class="hgc-logo-ph"></span>`}
                    <span class="hgc-abbr${s.winner ? ' hgc-abbr--win' : ''}" title="${esc(s.name)}">${s.rank ? `<span class="hgc-rank">${esc(s.rank)}</span>` : ''}${abbrHtml(s)}</span>
                    <span class="hgc-score${s.winner ? ' hgc-score--win' : ''}">${fmt(s.score)}</span>
                    ${star(s.abbr)}
                </div>`;
        // Opt-in weather slot (off by default -- every existing call site, Scores
        // page/cross-sport home/Dashboard included, is unaffected unless it
        // explicitly asks for this). NFL/NCAAF-only: those are the two sports
        // with a _fetch{NFL,NCAAF}StadiumWeather table to populate it; the caller
        // is expected to invoke that sport's _inject*GameWeather() against the
        // rendered grid afterward, same wiring the landing pages already use.
        const weatherHtml = (opts.showWeather && (m.sport === 'nfl' || m.sport === 'ncaaf') && m.home.abbr)
            ? `<span class="game-weather" data-${m.sport}-weather-team="${esc(m.home.abbr)}"></span>` : '';
        return `
            <div class="home-game-card${m.status === 'live' ? ' home-game-card--live' : ''}${strata ? ' home-game-card--strata' : ''}" data-game-key="${esc(m.key)}" data-game-status="${m.pillCls}" role="button" tabindex="0"${goAttrs}
                 aria-label="${esc(parts ? parts.label : cardLabel(m, null))}"
                 style="--hgc-team-color:${esc(m.home.color)}">
                ${row(m.away)}
                ${parts ? parts.flow : ''}
                ${row(m.home)}
                ${m.liveHtml}
                ${wpRow(m)}
                ${parts ? parts.headHtml : ''}
                ${opts.extra ? `<div class="hgc-extra">${opts.extra}</div>` : ''}
                ${m.matchHtml}
                <div class="hgc-card-footer">
                    ${glyph ? `<span class="hgc-glyph" aria-hidden="true">${_iconSvg(glyph)}</span>` : ''}
                    <span class="hgc-pill hgc-pill--${m.pillCls}">${esc(m.pillLabel)}</span>
                    ${opts.badge || ''}
                    ${weatherHtml}
                    ${strata ? '<span class="hgc-read" aria-hidden="true"></span>' : ''}
                </div>
            </div>`;
    }

    // ── Builder: ticker item (reproduces the .ticker__item anatomy) ──
    // League glyph (Home cross-sport ticker, ISSUES.md "Home — Cross-sport score
    // ticker"): renderScoreCard already had this via _leagueGlyph for the same
    // scan-by-league reason; the ticker needs it at least as much since items
    // carry less context. Shipped on every item, not just a mixed view — one
    // rendering path, no view-aware branching in the builder itself.
    //
    // Broadcast score-bug anatomy (owner feedback, 2026-08-29): AWAY team+score,
    // then the status/clock in the middle, then HOME team+score — not two teams
    // stacked next to each other with the state pill tacked on at the end. Team
    // abbreviation and score now share one font (`.ticker-team`/`.ticker-score`
    // both font-mono, see ticker.css) instead of sans-for-name/mono-for-score,
    // which is what made the strip read as two mismatched typefaces glued together.
    function renderTickerItem(m) {
        const itemCls = m.status === 'live' ? ' ticker__item--live' : m.status === 'final' ? ' ticker__item--final' : '';
        const pillLbl = m.status === 'final' ? 'F' : m.status === 'live' ? m.pillLabel : (m.startShort || 'SCH');
        const scoreCls = w => w && m.status === 'final' ? ' ticker-score--win' : '';
        const glyph = _leagueGlyph(m.sport);
        // MLB click wiring reads data-game-pk; the others read data-game-id (setupTickerClicks).
        const idName = m.sport === 'mlb' ? 'data-game-pk' : 'data-game-id';
        const idAttr = (m.id != null && m.id !== '') ? `${idName}="${esc(m.id)}" ` : '';
        const side = (s, align) => `
                <span class="ticker-side ticker-side--${align}">
                    ${s.logo ? `<img class="ticker-logo${s.darkSafe ? ' ticker-logo--chip' : ''}" src="${s.logo}" alt="" loading="lazy" data-hide-on-error>` : ''}
                    <span class="ticker-team">${esc(s.abbr)}</span>
                    ${m.hasScore ? `<span class="ticker-score${scoreCls(s.winner)}">${s.score ?? 0}</span>` : ''}
                </span>`;
        return `
            <div class="ticker__item${itemCls}" ${idAttr}data-sport="${m.sport}" style="cursor:pointer">
                ${glyph ? `<span class="ticker-glyph" aria-hidden="true">${_iconSvg(glyph)}</span>` : ''}
                ${side(m.away, 'away')}
                <span class="ticker-status-pill ticker-status-pill--${m.pillCls}">${esc(pillLbl)}</span>
                ${side(m.home, 'home')}
            </div>`;
    }

    // tickerScroll moves the track by -50% of its own width, so the track holds
    // two identical halves, and each half must be at least as wide as the
    // screen or the loop shows empty space before it wraps. A poll that
    // brings back the same items leaves the DOM alone, so the scroll and any
    // hover pause carry on undisturbed; the first-child check catches another
    // writer (skeleton, idle message) having replaced the items since.
    // sports: which scoreboards the items came from, for the ticker's freshness receipt.
    function fillTicker(ticker, itemsHtml, sports) {
        if (!ticker || !itemsHtml) return;
        if (sports && typeof global._markTickerFresh === 'function') global._markTickerFresh(sports);
        ticker.classList.remove('ticker--idle');
        if (ticker._ssItems === itemsHtml && ticker._ssFirst && ticker._ssFirst.parentNode === ticker) return;
        ticker.innerHTML = itemsHtml;
        const reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const oneW = ticker.scrollWidth;
        // A slate that fits on screen sits still: repeating one final to fill
        // the loop showed the same game six times across the bar.
        const room = (ticker.parentElement && ticker.parentElement.clientWidth) || global.innerWidth || 0;
        const fits = oneW > 0 && room > 0 && oneW <= room;
        ticker.classList.toggle('ticker--static', fits);
        if (!reduce && oneW > 0 && !fits) {
            const half = itemsHtml.repeat(Math.max(1, Math.ceil((global.innerWidth || 0) / oneW)));
            ticker.innerHTML = half + half;
            ticker.style.animationDuration = Math.max(15, Math.round(ticker.scrollWidth / 2 / 60)) + 's';
        }
        ticker._ssItems = itemsHtml;
        ticker._ssFirst = ticker.firstElementChild;
    }

    global.Scorebug = {
        normalizeMLBGame, normalizeNFLGame, normalizeNCAAFGame,
        normalizeNBAGame, normalizeNCAABGame, normalizeWNBAGame,
        renderScoreCard, renderTickerItem, fillTicker, startLabel, upcomingLabels, tickerGames, daySections, wpRow, toggleRule, flowHtml, cardParts,
    };
})(typeof window !== 'undefined' ? window : globalThis);
