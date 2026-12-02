// Heat monitor core (D-220): pure functions, no I/O. tools/heat/heat-monitor.cjs
// does the fetching and the files.
//
// Why: on 2026-11-25 the week's biggest NFL story (Aaron Rodgers on The Pat
// McAfee Show, then the Steelers' response) was invisible to the clip scan for
// about seven hours, because the scan only watched official team, league and
// school channels. This watches free, public news signals instead and fires
// when a watched name and an event co-spike in 2+ independent source families
// within 30 minutes. It never posts anything anywhere.

const WINDOW_MS = 30 * 60 * 1000;
const KEEP_MENTIONS_MS = 3 * 3600 * 1000;
const KEEP_SEEN_MS = 48 * 3600 * 1000;
const FUTURE_SLACK_MS = 5 * 60 * 1000;

// Families are independent outlets. Two Google News results are one family.
const FAMILIES = ['google_news', 'espn', 'yahoo', 'cbs', 'reddit', 'trends', 'shows'];
// These families are a spike by themselves: something trending, or a star on a
// show's fresh upload, needs no event word in the title.
const SELF_SPIKING = new Set(['trends', 'shows']);

// Order matters: the first match names the event.
const EVENTS = [
    ['fired', /\b(fired|firing|dismiss(ed|es|al)|parts? ways|relieved of (his )?duties|out as (head )?coach)\b/i],
    ['benched', /\b(bench(ed|es|ing)|demot(ed|ion)|to start\b|will start\b|named (the )?starter|starting (qb|quarterback)\b|qb change)/i],
    ['injury', /\b(injur(y|ies|ed)|torn|acl|achilles|carted off|out for (the )?season|concussion|surgery|ir\b|injured reserve)\b/i],
    ['released', /\b(releas(e|ed|es|ing)|waive(d|s)?|cut by|cuts)\b/i],
    ['suspended', /\b(suspend(ed|s|sion)|arrest(ed)?|charged|investigation)\b/i],
    ['trade', /\b(trade(d|s)?|deal (to|with)|acquire(d|s))\b/i],
    ['signed', /\b(sign(s|ed|ing)|extension|agree(s|d)? to terms|contract)\b/i],
    ['retire', /\b(retir(e|es|ed|ing|ement))\b/i],
    ['remarks', /\b(accus(e|es|ed|ation)|slam(s|med)?|rips?|blast(s|ed)?|fires back|rant|calls? out|responds?|response|reacts?|says|said|admits?|interview|presser|press conference|mcafee|statement|apolog(y|ize|izes|ized))\b/i],
];

function decodeEntities(s) {
    return String(s == null ? '' : s)
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ').trim();
}
const stripTags = s => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' '));

function tag(block, name) {
    const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
    return m ? decodeEntities(m[1]) : '';
}
function blocks(xml, name) {
    return String(xml || '').match(new RegExp(`<${name}[\\s>][\\s\\S]*?</${name}>`, 'gi')) || [];
}
function toTime(s) {
    const t = Date.parse(String(s || '').trim());
    return Number.isFinite(t) ? t : null;
}

// RSS 2.0 (Google News, Yahoo, CBS). Google News titles end " - Outlet".
function parseRss(xml, family) {
    return blocks(xml, 'item').map(b => ({
        family, title: tag(b, 'title'), url: tag(b, 'link').trim(),
        text: stripTags(tag(b, 'description')).slice(0, 400),
        publishedAt: toTime(tag(b, 'pubDate')),
    })).filter(i => i.title);
}

// Google Trends daily RSS: each trend's search term, approximate traffic and its news items.
function parseTrends(xml) {
    return blocks(xml, 'item').map(b => {
        const news = blocks(b, 'ht:news_item').map(n => tag(n, 'ht:news_item_title')).filter(Boolean);
        return {
            family: 'trends', title: tag(b, 'title'), url: tag(blocks(b, 'ht:news_item')[0] || '', 'ht:news_item_url'),
            text: news.join(' | ').slice(0, 400), traffic: tag(b, 'ht:approx_traffic'),
            publishedAt: toTime(tag(b, 'pubDate')),
        };
    }).filter(i => i.title);
}

// YouTube channel Atom feed (show uploads).
function parseYouTube(xml, show) {
    return blocks(xml, 'entry').map(b => {
        const link = /<link[^>]*rel="alternate"[^>]*href="([^"]+)"/.exec(b);
        const title = tag(b, 'title');
        return {
            family: 'shows', show, title, url: link ? link[1] : '',
            text: stripTags(tag(b, 'media:description')).slice(0, 400),
            publishedAt: toTime(tag(b, 'published')),
            fullShow: isFullShow(title),
        };
    }).filter(i => i.title);
}

// A show's in-game highlight from its alternate broadcast ("#PMSMNFonESPN2",
// ManningCast) is a play, not news: on 2026-11-30 a McAfee Short of a Bucky Irving
// touchdown fired a Buccaneers alert mid-game (D-224).
function isLiveBroadcast(title) {
    return /#\w*(mnf|snf|tnf)\w*|#\w*onespn2\b|manningcast|\bon espn ?2\b/i.test(String(title || ''));
}

// The clip pipeline wants a segment upload, not a three-hour VOD.
function isFullShow(title) {
    return /\b(live from|full (show|episode)|hour \d|(mon|tues|wednes|thurs|fri|satur|sun)day,? (january|february|march|april|may|june|july|august|september|october|november|december) \d)/i.test(String(title || ''));
}

// ESPN site API news JSON (the RSS endpoints serve a bot challenge).
function parseEspnNews(json) {
    const arts = (json && Array.isArray(json.articles)) ? json.articles : [];
    return arts.map(a => ({
        family: 'espn', title: decodeEntities(a.headline || ''),
        url: (a.links && a.links.web && a.links.web.href) || '',
        text: decodeEntities(a.description || '').slice(0, 400),
        publishedAt: toTime(a.published),
    })).filter(i => i.title);
}

// Reddit listing JSON (hot). Low-score posts are noise.
function parseReddit(json, minScore = 300) {
    const kids = (json && json.data && Array.isArray(json.data.children)) ? json.data.children : [];
    return kids.map(k => k && k.data).filter(d => d && !d.stickied && (d.score || 0) >= minScore).map(d => ({
        family: 'reddit', title: decodeEntities(d.title || ''),
        url: d.permalink ? `https://www.reddit.com${d.permalink}` : (d.url || ''),
        text: decodeEntities(d.selftext || '').slice(0, 400), score: d.score,
        publishedAt: Number.isFinite(d.created_utc) ? d.created_utc * 1000 : null,
    })).filter(i => i.title);
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Compiles a watch list: every name and alias as a whole-phrase, case-insensitive pattern.
function compileWatchlist(list) {
    return (list || []).filter(e => e && e.name).map(e => {
        const terms = [e.name, ...(e.aliases || [])].filter(Boolean);
        return { ...e, re: new RegExp(`(^|[^\\w])(${terms.map(escapeRe).join('|')})(?=$|[^\\w])`, 'i') };
    });
}

function classifyEvent(text) {
    for (const [ev, re] of EVENTS) if (re.test(text)) return ev;
    return null;
}

function itemId(it) {
    return `${it.family}|${(it.url || it.title).toLowerCase()}`;
}

// Every (entity, item) mention in this batch, with the time it counts at:
// the item's own publish time when it has a sane one, else first seen.
// liveWindows: [{ team, from, until }] from liveWindows(scoreboard). A team's
// own game makes every big play a search spike and a show clip, so team-level
// mentions inside its game window don't count (D-224). Player names still do.
function mentions(items, watch, now, seen, liveWindows = []) {
    const out = [];
    const inGame = (team, at) => liveWindows.some(w => w.team === team && at >= w.from && at <= w.until);
    for (const it of items) {
        if (!FAMILIES.includes(it.family)) continue;
        if (it.family === 'shows' && isLiveBroadcast(it.title)) continue;
        const id = itemId(it);
        const first = seen[id] != null ? seen[id] : now;
        const at = it.publishedAt != null && it.publishedAt <= now + FUTURE_SLACK_MS ? it.publishedAt : first;
        const hay = `${it.title} ${it.text || ''}`;
        for (const e of watch) {
            if (!e.re.test(it.title) && !(it.family !== 'reddit' && e.re.test(it.text || ''))) continue;
            if (e.kind === 'team' && e.team && inGame(e.team, at)) continue;
            const event = classifyEvent(hay);
            if (!event && !SELF_SPIKING.has(it.family)) continue;
            out.push({
                entity: e.name, kind: e.kind || 'person', sport: e.sport || null, team: e.team || null, teamId: e.teamId || null,
                family: it.family, event: event || (it.family === 'shows' ? 'appearance' : 'trending'),
                at, id, title: it.title, url: it.url, show: it.show || null, fullShow: !!it.fullShow,
                // A clip found only through its description may be about something else.
                inTitle: e.re.test(it.title),
            });
        }
    }
    return out;
}

function etDay(ms) {
    return new Date(ms - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

// The real event word wins over the families' placeholders.
function dominantEvent(ms) {
    const counts = {};
    for (const m of ms) if (m.event !== 'trending' && m.event !== 'appearance') counts[m.event] = (counts[m.event] || 0) + 1;
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1] || EVENT_ORDER[a[0]] - EVENT_ORDER[b[0]])[0];
    if (best) return best[0];
    return ms.some(m => m.event === 'appearance') ? 'appearance' : 'trending';
}
const EVENT_ORDER = Object.fromEntries(EVENTS.map(([e], i) => [e, i]));

function emptyState() {
    return { version: 1, seen: {}, mentions: [], fired: {} };
}

// One run: fold this batch into state, return new or escalated candidates.
// cfg: { watchlist, minFamilies = 2, windowMs = WINDOW_MS, liveWindows = [] }
function detect(items, prevState, now, cfg) {
    const state = prevState && prevState.version === 1 ? JSON.parse(JSON.stringify(prevState)) : emptyState();
    const minFamilies = cfg.minFamilies || 2;
    const windowMs = cfg.windowMs || WINDOW_MS;
    const watch = compileWatchlist(cfg.watchlist);

    const fresh = mentions(items, watch, now, state.seen, cfg.liveWindows || []);
    for (const it of items) if (state.seen[itemId(it)] == null) state.seen[itemId(it)] = now;

    const known = new Set(state.mentions.map(m => `${m.entity}|${m.id}`));
    for (const m of fresh) if (!known.has(`${m.entity}|${m.id}`)) { state.mentions.push(m); known.add(`${m.entity}|${m.id}`); }

    const candidates = [];
    const byEntity = {};
    for (const m of state.mentions) if (m.at >= now - windowMs && m.at <= now + FUTURE_SLACK_MS) (byEntity[m.entity] = byEntity[m.entity] || []).push(m);

    for (const [entity, ms] of Object.entries(byEntity)) {
        const families = [...new Set(ms.map(m => m.family))].sort();
        if (families.length < minFamilies) continue;
        const event = dominantEvent(ms);
        const key = `${entity}|${event}|${etDay(now)}`;
        const prev = state.fired[key];
        const escalated = prev && families.length >= prev.families.length + 2;
        if (prev && !escalated) continue;
        state.fired[key] = { firedAt: now, families };
        candidates.push(candidate(entity, event, ms, families, now, windowMs, !!escalated));
    }

    for (const [id, t] of Object.entries(state.seen)) if (t < now - KEEP_SEEN_MS) delete state.seen[id];
    state.mentions = state.mentions.filter(m => m.at >= now - KEEP_MENTIONS_MS);
    for (const [k, f] of Object.entries(state.fired)) if (f.firedAt < now - KEEP_SEEN_MS) delete state.fired[k];

    candidates.sort((a, b) => b.score - a.score);
    return { candidates, state };
}

function candidate(entity, event, ms, families, now, windowMs, update) {
    const first = ms.slice().sort((a, b) => a.at - b.at);
    const head = first.find(m => m.event === event) || first[0];
    const showClips = ms.filter(m => m.family === 'shows').sort((a, b) => a.fullShow - b.fullShow || b.at - a.at);
    const score = families.length * 10 + (families.includes('trends') ? 8 : 0) + (families.includes('shows') ? 6 : 0)
        + Math.min(ms.length, 10) + (first[0].kind === 'team' ? -5 : 0);
    return {
        id: `${entity}|${event}|${etDay(now)}`.toLowerCase().replace(/[^a-z0-9|-]+/g, '-'),
        firedAt: new Date(now).toISOString(),
        update,
        entity: { name: entity, kind: first[0].kind, sport: first[0].sport, team: first[0].team, teamId: first[0].teamId || null },
        event,
        headline: head.title,
        sourceFamilies: families,
        sourceCount: families.length,
        mentionCount: ms.length,
        windowMinutes: Math.round(windowMs / 60000),
        firstSeenAt: new Date(first[0].at).toISOString(),
        score,
        // Segment uploads before full-show VODs, newest first.
        showUploads: showClips.map(m => ({ show: m.show, title: m.title, url: m.url, fullShow: m.fullShow, namesEntity: m.inTitle !== false })),
        sources: first.map(m => ({ family: m.family, title: m.title, url: m.url, at: new Date(m.at).toISOString() })),
        searchHints: [`${entity} press conference`, `${entity} ${event === 'appearance' ? 'interview' : event}`, `${entity} locker room`],
    };
}

// The week's primetime NFL teams from ESPN's scoreboard: national windows
// (Thursday, Sunday night, Monday) by kickoff time in Eastern.
function primetimeTeams(scoreboard) {
    const out = [];
    for (const ev of (scoreboard && scoreboard.events) || []) {
        const t = Date.parse(ev.date);
        if (!Number.isFinite(t)) continue;
        const et = new Date(t - 5 * 3600 * 1000);
        const day = et.getUTCDay(), hour = et.getUTCHours();
        const prime = hour >= 19 && (day === 4 || day === 0 || day === 1);
        if (!prime) continue;
        const comps = (ev.competitions && ev.competitions[0] && ev.competitions[0].competitors) || [];
        for (const c of comps) {
            const team = c.team || {};
            if (!team.displayName) continue;
            out.push({ name: team.displayName, aliases: team.shortDisplayName && team.shortDisplayName !== team.displayName ? [team.shortDisplayName] : [], kind: 'team', sport: 'nfl', team: team.abbreviation || null });
        }
    }
    return out;
}

// Every game on an ESPN scoreboard as one window per team: 15 minutes before
// kickoff to 4 hours after, long enough for overtime and the postgame clips.
const GAME_BEFORE_MS = 15 * 60 * 1000;
const GAME_AFTER_MS = 4 * 3600 * 1000;
function liveWindows(scoreboard) {
    const out = [];
    for (const ev of (scoreboard && scoreboard.events) || []) {
        const t = Date.parse(ev.date);
        if (!Number.isFinite(t)) continue;
        const comps = (ev.competitions && ev.competitions[0] && ev.competitions[0].competitors) || [];
        for (const c of comps) {
            const abbr = c.team && c.team.abbreviation;
            if (abbr) out.push({ team: abbr, from: t - GAME_BEFORE_MS, until: t + GAME_AFTER_MS });
        }
    }
    return out;
}

module.exports = {
    WINDOW_MS, FAMILIES, EVENTS, parseRss, parseTrends, parseYouTube, parseEspnNews, parseReddit,
    isFullShow, isLiveBroadcast, liveWindows, compileWatchlist, classifyEvent, mentions, detect, emptyState, primetimeTeams, decodeEntities,
};
