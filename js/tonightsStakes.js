// ============================================================
// Tonight's Stakes (D-216) — what is actually at stake in today's games,
// computed on the page from the scoreboards the home page already fetched.
// No new requests and no editorial staff: every card names the rule that
// produced it and where its numbers came from (DESIGN.md receipts).
//
// Rules, one card per game (the strongest rule wins), at most four cards:
//   coin-flip finish  live, final period, win probability 35-65%
//   unbeaten          no losses, at least 4 games played
//   ranked meeting    both teams in this week's AP Top 25
//   top records meet  both teams have won 70%+ of at least 6 games
//   winless           no wins, at least 4 games played
//
// data/tonights-stakes.json still works as an editorial override: items in
// it dated today (America/Chicago) lead, ahead of the computed ones.
// ============================================================
(function (global) {
    'use strict';

    var SECTION_ID = 'tonightsStakes';
    var DATA_URL = '/data/tonights-stakes.json';
    var SPORTS = ['nfl', 'ncaaf', 'nba', 'ncaab', 'wnba', 'mlb'];
    var LABEL = { mlb: 'MLB', nfl: 'NFL', ncaaf: 'NCAAF', ncaab: 'NCAAB', wnba: 'WNBA', nba: 'NBA' };
    var NORMALIZE = {
        mlb: 'normalizeMLBGame', nfl: 'normalizeNFLGame', ncaaf: 'normalizeNCAAFGame',
        nba: 'normalizeNBAGame', ncaab: 'normalizeNCAABGame', wnba: 'normalizeWNBAGame',
    };
    // The period a game must reach before a close one counts as a finish.
    var LATE = { nfl: 4, ncaaf: 4, nba: 4, wnba: 4, ncaab: 2, mlb: 7 };
    var MAX_CARDS = 4;

    function esc(s) {
        if (typeof _escHtml === 'function') return _escHtml(s == null ? '' : String(s));
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // "10-1", "7-3-1" → { w, l, t, gp }; anything else → null.
    function parseRecord(s) {
        var m = String(s || '').match(/^(\d+)-(\d+)(?:-(\d+))?$/);
        if (!m) return null;
        var w = +m[1], l = +m[2], t = +(m[3] || 0);
        return { w: w, l: l, t: t, gp: w + l + t, s: m[0] };
    }
    // Win percentage, ties as half a win (NFL convention).
    function winPct(r) { return r && r.gp ? (r.w + r.t / 2) / r.gp : 0; }
    // Rate stats drop the leading zero (DESIGN.md): .818, 1.000.
    function rate(v) { return v.toFixed(3).replace(/^0\./, '.'); }

    function recordOf(sport, g, side) {
        if (sport === 'mlb') {
            var lr = g.teams && g.teams[side] && g.teams[side].leagueRecord;
            return lr && lr.wins != null ? parseRecord(lr.wins + '-' + lr.losses) : null;
        }
        var t = side === 'home' ? g.homeTeam : g.awayTeam;
        return parseRecord(t && t.record);
    }
    function periodOf(sport, g) {
        if (sport === 'mlb') return (g.linescore && g.linescore.currentInning) || 0;
        return g.period || 0;
    }

    // The Eastern calendar day, the one US broadcasts and Scorebug use.
    function etDay(t) {
        try { return new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York' }); } catch (e) { return ''; }
    }
    function gameDate(sport, g) { return sport === 'mlb' ? g.gameDate : g.date; }

    // A game is at stake tonight when it is live, or starts today (Eastern).
    // Football boards hold the whole week, so a Friday game is not tonight's.
    function rowOf(sport, g, S, now) {
        var m;
        try { m = S[NORMALIZE[sport]](g); } catch (e) { return null; }
        if (!m || m.status === 'final') return null;
        if (m.status !== 'live' && etDay(gameDate(sport, g)) !== etDay(now)) return null;
        return { sport: sport, g: g, m: m,
            away: { abbr: m.away.abbr, name: m.away.name || m.away.abbr, rank: m.away.rank, rec: recordOf(sport, g, 'away') },
            home: { abbr: m.home.abbr, name: m.home.name || m.home.abbr, rank: m.home.rank, rec: recordOf(sport, g, 'home') },
            period: periodOf(sport, g) };
    }

    var pct = function (v) { var n = v * 100; return n > 99.5 ? '>99' : n < 0.5 ? '<1' : String(Math.round(n)); };

    // Each rule returns a card for the row or null.
    var RULES = [
        function coinFlip(r) {
            var m = r.m;
            if (m.status !== 'live' || !Number.isFinite(m.wp) || r.period < LATE[r.sport]) return null;
            if (m.wp < 0.35 || m.wp > 0.65) return null;
            var lead = m.wp >= 0.5 ? r.home : r.away, p = m.wp >= 0.5 ? m.wp : 1 - m.wp;
            return {
                weight: 100 + (15 - Math.abs(Math.round(p * 100) - 50)),
                entity: 'Coin-flip finish',
                stake: r.away.abbr + ' ' + (m.away.score || 0) + ', ' + r.home.abbr + ' ' + (m.home.score || 0) + ', ' + m.pillLabel + '.',
                needValue: pct(p) + '%', needLabel: lead.abbr + ' to win, by ' + (m.wpSrc === 'ESPN model' ? "ESPN's model" : 'win expectancy'),
                rule: 'Live, final period, win probability between 35% and 65%.',
                source: (m.wpSrc === 'ESPN model' ? 'ESPN win probability' : 'MLB win-expectancy table') + ' on the live scoreboard',
            };
        },
        function unbeaten(r) {
            var best = null;
            [[r.away, r.home], [r.home, r.away]].forEach(function (pair) {
                var t = pair[0], o = pair[1], rec = t.rec;
                if (!rec || rec.l !== 0 || rec.w < 4) return;
                if (best && best.w >= rec.w) return;
                best = { w: rec.w, card: {
                    weight: 80 + rec.w,
                    entity: t.name + ' unbeaten',
                    stake: rec.s + ' so far. Next: ' + o.name + (o.rec ? ' (' + o.rec.s + ')' : '') + '.',
                    needValue: '1 win', needLabel: 'to stay unbeaten',
                    rule: 'No losses, at least 4 games played.',
                    source: 'Records from the ESPN scoreboard',
                } };
            });
            return best && best.card;
        },
        function rankedMeeting(r) {
            var a = r.away.rank, h = r.home.rank;
            if (!a || !h) return null;
            var hi = Math.min(a, h);
            return {
                weight: 70 + Math.round((50 - a - h) / 2),
                entity: 'No. ' + a + ' at No. ' + h,
                stake: r.away.name + (r.away.rec ? ' (' + r.away.rec.s + ')' : '') + ' visits ' + r.home.name + (r.home.rec ? ' (' + r.home.rec.s + ')' : '') + '.',
                needValue: 'No. ' + hi, needLabel: 'the higher rank in the game',
                rule: "Both teams in this week's AP Top 25.",
                source: 'AP rank on the ESPN scoreboard',
            };
        },
        function topRecords(r) {
            var a = r.away.rec, h = r.home.rec;
            if (!a || !h || a.gp < 6 || h.gp < 6) return null;
            var pa = winPct(a), ph = winPct(h);
            if (pa < 0.7 || ph < 0.7) return null;
            return {
                weight: 60 + Math.round((pa + ph) * 5),
                entity: 'Winning records collide',
                stake: r.away.name + ' (' + a.s + ') at ' + r.home.name + ' (' + h.s + ').',
                needValue: rate(pa) + ' · ' + rate(ph), needLabel: 'win percentages, away · home',
                rule: 'Both teams have won at least 70% of at least 6 games.',
                source: 'Records from the ESPN scoreboard',
            };
        },
        function winless(r) {
            var best = null;
            [[r.away, r.home], [r.home, r.away]].forEach(function (pair) {
                var t = pair[0], o = pair[1], rec = t.rec;
                if (!rec || rec.w !== 0 || rec.t !== 0 || rec.l < 4) return;
                if (best && best.l >= rec.l) return;
                best = { l: rec.l, card: {
                    weight: 50 + rec.l,
                    entity: t.name + ' still winless',
                    stake: rec.s + ' so far. Next: ' + o.name + (o.rec ? ' (' + o.rec.s + ')' : '') + '.',
                    needValue: '1 win', needLabel: 'for its first of the season',
                    rule: 'No wins, at least 4 games played.',
                    source: 'Records from the ESPN scoreboard',
                } };
            });
            return best && best.card;
        },
    ];

    // gamesBySport: { nfl: [raw games], ... }; S: the Scorebug module.
    function compute(gamesBySport, S, now) {
        now = now == null ? Date.now() : now;
        var cards = [];
        SPORTS.forEach(function (sport) {
            (gamesBySport[sport] || []).forEach(function (g) {
                var r = rowOf(sport, g, S, now);
                if (!r) return;
                var best = null;
                RULES.forEach(function (rule) {
                    var c = rule(r);
                    if (c && (!best || c.weight > best.weight)) best = c;
                });
                if (!best) return;
                best.sport = sport;
                best.key = r.m.key;
                best.id = r.m.id;
                best.matchupShort = r.away.abbr + ' @ ' + r.home.abbr;
                best.start = r.m.status === 'live' ? r.m.pillLabel : (r.m.startShort || r.m.pillLabel || '');
                best.live = r.m.status === 'live';
                cards.push(best);
            });
        });
        return cards.sort(function (a, b) { return b.weight - a.weight; }).slice(0, MAX_CARDS);
    }

    // ── Rendering ──────────────────────────────────────────────
    var GAME_VIEW = { nfl: 'nfl-game-', ncaaf: 'ncaaf-game-', nba: 'nba-game-', ncaab: 'ncaab-game-', wnba: 'wnba-game-' };

    function goAttr(it) {
        if (it.sport === 'mlb') return ' onclick="if(typeof openMLBGame===\'function\')openMLBGame(' + Number(it.id) + ',' + (it.live ? 'true' : 'false') + ')"';
        if (!GAME_VIEW[it.sport] || it.id == null) return '';
        return ' onclick="navigateTo(\'' + esc(GAME_VIEW[it.sport] + it.id) + '\')"';
    }

    function cardHtml(it) {
        var color = /^#[0-9a-fA-F]{3,8}$/.test(it.teamColor || '') ? it.teamColor : '';
        var game = esc(it.matchupShort || '') + (it.start ? ' · ' + esc(it.start) : '');
        var click = goAttr(it);
        return '<article class="ts-card' + (click ? ' ts-card--go' : '') + '"' + (color ? ' style="--team-color:' + color + '"' : '')
            + (click ? ' role="link" tabindex="0"' + click + ' onkeydown="if(event.key===\'Enter\')this.click()"' : '') + '>'
            + '<div class="ts-card-top">'
            + (it.sport ? '<span class="hgc-pill hgc-pill--' + (it.live ? 'live' : 'sched') + '">' + esc(LABEL[it.sport] || it.sport) + '</span>' : '<span></span>')
            + '<span class="ts-game">' + game + '</span>'
            + '</div>'
            + '<div class="ts-entity">' + esc(it.entity || '') + '</div>'
            + (it.stake ? '<p class="ts-stake">' + esc(it.stake) + '</p>' : '')
            + (it.detail ? '<p class="ts-detail">' + esc(it.detail) + '</p>' : '')
            + '<div class="ts-need">'
            + '<span class="ts-need-value">' + esc(it.needValue || '') + '</span>'
            + '<span class="ts-need-label">' + esc(it.needLabel || '') + '</span>'
            + '</div>'
            + (it.rule ? '<div class="ts-rule">Rule: ' + esc(it.rule) + '</div>' : '')
            + (it.source ? '<div class="ts-source">Source: ' + esc(it.source) + '</div>' : '')
            + '</article>';
    }

    function skeletonHtml() {
        return '<div class="ts-grid">' + [0, 1].map(function () {
            return '<div class="ts-card ts-card--skel"><div class="skeleton-line" style="width:40%"></div>'
                + '<div class="skeleton-line" style="width:70%;height:22px"></div><div class="skeleton-line"></div>'
                + '<div class="skeleton-line" style="width:50%;height:26px"></div></div>';
        }).join('') + '</div>';
    }

    function bodyHtml(items) {
        if (!items) return skeletonHtml();
        if (!items.length) {
            return '<p class="ts-empty">Nothing on today\'s slate meets a stakes rule: no unbeaten or winless team plays, no two ranked teams meet, '
                + 'no two 70% teams meet, and no live game is a coin flip in its final period.</p>';
        }
        return '<div class="ts-grid">' + items.map(cardHtml).join('') + '</div>';
    }

    function sectionHtml(items) {
        return '<section class="home-zone ts-strip" id="' + SECTION_ID + '" aria-label="Tonight\'s stakes">'
            + '<div class="home-section-hdr">'
            + '<span class="home-section-title">Tonight\'s Stakes</span>'
            + '<span class="home-section-date">Computed from today\'s scoreboards · each card shows its rule</span>'
            + '</div>'
            + '<div class="ts-body">' + bodyHtml(items) + '</div>'
            + '</section>';
    }

    // ── Page wiring ────────────────────────────────────────────
    var _editorial = null, _editorialLoaded = false, _computed = null, _lastHtml = '';

    function todayStr() {
        try {
            var parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
            var p = {};
            for (var i = 0; i < parts.length; i++) p[parts[i].type] = parts[i].value;
            return p.year + '-' + p.month + '-' + p.day;
        } catch (e) { return ''; }
    }

    function loadEditorial() {
        if (_editorialLoaded || typeof fetch !== 'function') return;
        _editorialLoaded = true;
        fetch(DATA_URL).then(function (r) { return r.ok ? r.json() : null; }).then(function (data) {
            if (data && Array.isArray(data.items) && data.items.length && data.date === todayStr()) {
                _editorial = data.items;
                render();
            }
        }).catch(function () {});
    }

    function render() {
        var anchor = document.getElementById('homeTodayGames');
        if (!anchor || !anchor.parentNode) return;
        var items = _computed && (_editorial || []).concat(_computed).slice(0, MAX_CARDS);
        var html = bodyHtml(items);
        var host = document.getElementById(SECTION_ID);
        if (!host) {
            anchor.insertAdjacentHTML('beforebegin', sectionHtml(items));
            _lastHtml = html;
            return;
        }
        if (html === _lastHtml) return;
        host.querySelector('.ts-body').innerHTML = html;
        _lastHtml = html;
    }

    // Called by js/app.js whenever the home scoreboards change.
    function refresh() {
        if (typeof _homeLoadedGames !== 'function' || typeof Scorebug === 'undefined') return;
        var by = {};
        SPORTS.forEach(function (sp) { try { by[sp] = _homeLoadedGames(sp) || []; } catch (e) { by[sp] = []; } });
        _computed = compute(by, Scorebug);
        render();
    }

    function boot() {
        loadEditorial();
        var grid = document.getElementById('playersGrid');
        if (grid && typeof MutationObserver === 'function') {
            // loadHome() rebuilds #playersGrid on each home visit: re-insert.
            new MutationObserver(function () { if (!document.getElementById(SECTION_ID)) { _lastHtml = ''; render(); } })
                .observe(grid, { childList: true });
        }
        render();
    }

    global.TonightsStakes = { compute: compute, parseRecord: parseRecord, refresh: refresh, cardHtml: cardHtml };
    if (typeof document !== 'undefined' && document.addEventListener) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
        else boot();
    }
})(typeof window !== 'undefined' ? window : globalThis);
