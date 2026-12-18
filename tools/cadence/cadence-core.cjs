'use strict';
// NFL QB cadence ("At the line") — file schema, sourcing rules and the index
// the QB page reads. Every call shown on the site is built from dated
// sightings, each tied to a source a reader can check. Nothing here guesses a
// word or its meaning. Plan: Claude Doc "QB cadence pilot: plan for SportStrata".

const CALL_TYPES = ['snap-word', 'dummy-count', 'audible', 'protection-id', 'alert', 'fake-out'];
const SOURCE_KINDS = ['team-video', 'broadcast-clip', 'article', 'interview', 'fan-tip'];
const CONFIDENCE = ['high', 'medium', 'low'];
// Only these reach the page; low rows stay in the file as leads to check.
const SHOWN = ['high', 'medium'];
const HEARD_BY = ['muse', 'claude', 'zohn', 'publication'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Launch gate: the card stays hidden site-wide until this many QBs have an
// approved file with at least one high-confidence call from this season.
const LIVE_MIN_QBS = 8;

const NFL_TEAMS = ['ARI', 'ATL', 'BAL', 'BUF', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN', 'DET', 'GB',
    'HOU', 'IND', 'JAX', 'KC', 'LAC', 'LAR', 'LV', 'MIA', 'MIN', 'NE', 'NO', 'NYG',
    'NYJ', 'PHI', 'PIT', 'SEA', 'SF', 'TB', 'TEN', 'WSH'];

// Same key the trophy case uses (data/awards-nfl.json): lowercased full name.
const playerKey = (name) => String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
const slugOf = (name) => playerKey(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// One call however it was punctuated: "Here we go!" and "here we go" match.
const callKey = (call) => String(call || '').toLowerCase().replace(/[^a-z0-9 ]+/g, '').replace(/\s+/g, ' ').trim();
// NFL season a date belongs to: September onward is that year, Jan-Aug the year before.
function seasonOf(date) {
    const [y, m] = String(date).split('-').map(Number);
    return m >= 9 ? y : y - 1;
}
const isHttps = (u) => typeof u === 'string' && /^https:\/\/[^\s/]+\.[^\s]+$/.test(u);

function validateSighting(s, i) {
    const out = [];
    const at = `sightings[${i}]`;
    if (!s || typeof s !== 'object') return [`${at} is not an object`];
    if (typeof s.call !== 'string' || !s.call.trim() || s.call.length > 80) out.push(`${at}.call must be 1-80 characters, exactly as heard`);
    if (!CALL_TYPES.includes(s.callType)) out.push(`${at}.callType must be one of ${CALL_TYPES.join('|')}`);
    if (!DATE.test(s.date || '')) out.push(`${at}.date must be YYYY-MM-DD (the game or the day it was said)`);
    if (s.season != null && s.season !== seasonOf(s.date)) out.push(`${at}.season ${s.season} does not match date ${s.date}`);
    if (s.week != null && !(Number.isInteger(s.week) && s.week >= 1 && s.week <= 22)) out.push(`${at}.week must be 1-22`);
    if (s.gameId != null && !/^\d+$/.test(String(s.gameId))) out.push(`${at}.gameId must be an ESPN event id`);
    if (s.team != null && !NFL_TEAMS.includes(s.team)) out.push(`${at}.team "${s.team}" is not an ESPN NFL abbreviation`);
    if (s.opponent != null && !NFL_TEAMS.includes(s.opponent)) out.push(`${at}.opponent "${s.opponent}" is not an ESPN NFL abbreviation`);
    if (!isHttps(s.sourceUrl)) out.push(`${at}.sourceUrl must be an https URL a reader can open`);
    if (!SOURCE_KINDS.includes(s.sourceKind)) out.push(`${at}.sourceKind must be one of ${SOURCE_KINDS.join('|')}`);
    if (typeof s.sourceLabel !== 'string' || !s.sourceLabel.trim()) out.push(`${at}.sourceLabel is required (e.g. "SI, Oct 19, 2025")`);
    if (s.timestamp != null && !(typeof s.timestamp === 'number' && s.timestamp >= 0)) out.push(`${at}.timestamp must be seconds into the source`);
    if (!HEARD_BY.includes(s.heardBy)) out.push(`${at}.heardBy must be one of ${HEARD_BY.join('|')}`);
    if (!CONFIDENCE.includes(s.confidence)) out.push(`${at}.confidence must be one of ${CONFIDENCE.join('|')}`);
    // High means someone heard it: a publication's report alone tops out at medium.
    if (s.confidence === 'high' && s.heardBy === 'publication') out.push(`${at}: high confidence needs someone to have heard the clip (heardBy muse|claude|zohn)`);
    if (s.confidence === 'high' && s.sourceKind === 'fan-tip') out.push(`${at}: a fan tip is never high until it is re-sourced to the clip itself`);
    if (s.meaning != null && (typeof s.meaning !== 'string' || !s.meaning.trim())) out.push(`${at}.meaning, when present, must be text from the source`);
    if (s.meaning != null && !isHttps(s.meaningSource)) out.push(`${at}.meaning needs meaningSource (never guessed)`);
    if (!DATE.test(s.checked || '')) out.push(`${at}.checked must be YYYY-MM-DD`);
    return out;
}

function validateFile(f, filename) {
    const out = [];
    if (!f || typeof f !== 'object') return ['file is not an object'];
    if (typeof f.name !== 'string' || !f.name.trim()) out.push('name is required (full name as Sleeper spells it)');
    if (filename != null && `${slugOf(f.name)}.json` !== filename) out.push(`filename must be ${slugOf(f.name)}.json`);
    if (f.sleeperId != null && !/^\d+$/.test(String(f.sleeperId))) out.push('sleeperId must be numeric');
    if (f.approved != null && !(f.approved && DATE.test(f.approved.date || ''))) out.push('approved must be null or { date: YYYY-MM-DD }');
    if (!Array.isArray(f.sightings) || !f.sightings.length) out.push('sightings must be a non-empty array');
    else f.sightings.forEach((s, i) => out.push(...validateSighting(s, i)));
    if (f.retired != null) {
        if (!Array.isArray(f.retired)) out.push('retired must be an array');
        else f.retired.forEach((r, i) => {
            if (!r || typeof r.call !== 'string' || !r.call.trim()) out.push(`retired[${i}].call is required`);
            if (!r || !isHttps(r.sourceUrl)) out.push(`retired[${i}].sourceUrl must say where it was dropped`);
            if (!r || !DATE.test(r.date || '')) out.push(`retired[${i}].date must be YYYY-MM-DD`);
        });
    }
    return out;
}

const rank = (c) => CONFIDENCE.length - CONFIDENCE.indexOf(c);

// Summarize one QB's shown sightings into calls. Per-season counts let the
// page decide "current" against its own season, so the index never goes stale
// just because nobody rebuilt it.
function buildCalls(file) {
    const retired = new Set((file.retired || []).map(r => callKey(r.call)));
    const byKey = new Map();
    for (const s of file.sightings) {
        if (!SHOWN.includes(s.confidence)) continue;
        const k = `${callKey(s.call)}|${s.callType}`;
        let c = byKey.get(k);
        if (!c) { c = { call: s.call, callType: s.callType, seasons: {}, first: s.date, last: null, confidence: s.confidence }; byKey.set(k, c); }
        const season = seasonOf(s.date);
        c.seasons[season] = (c.seasons[season] || 0) + 1;
        if (s.date < c.first) c.first = s.date;
        if (rank(s.confidence) > rank(c.confidence)) c.confidence = s.confidence;
        if (!c.last || s.date > c.last.date) {
            c.last = { date: s.date, sourceUrl: s.sourceUrl, sourceLabel: s.sourceLabel,
                ...(s.timestamp != null ? { timestamp: s.timestamp } : {}),
                ...(s.week != null ? { week: s.week } : {}),
                ...(s.opponent ? { opponent: s.opponent } : {}), ...(s.team ? { team: s.team } : {}) };
            c.call = s.call;
        }
        if (s.meaning && !c.meaning) { c.meaning = s.meaning; c.meaningSource = s.meaningSource; }
    }
    return [...byKey.values()].map(c => ({ ...c, ...(retired.has(callKey(c.call)) ? { retired: true } : {}) }))
        .sort((a, b) => (b.last.date.localeCompare(a.last.date)) || a.call.localeCompare(b.call));
}

function hasCurrentHigh(file, season) {
    return file.sightings.some(s => s.confidence === 'high' && seasonOf(s.date) === season);
}

function buildIndex(files, season) {
    const approved = files.filter(f => f.approved && f.approved.date).sort((a, b) => playerKey(a.name).localeCompare(playerKey(b.name)));
    const players = {};
    for (const f of approved) {
        const calls = buildCalls(f);
        if (calls.length) players[playerKey(f.name)] = { name: f.name, ...(f.sleeperId ? { sleeperId: String(f.sleeperId) } : {}), calls };
    }
    const ready = approved.filter(f => hasCurrentHigh(f, season)).length;
    return { version: 1, season, live: ready >= LIVE_MIN_QBS, ready, liveMin: LIVE_MIN_QBS, players };
}

module.exports = { CALL_TYPES, SOURCE_KINDS, CONFIDENCE, HEARD_BY, LIVE_MIN_QBS, NFL_TEAMS,
    playerKey, slugOf, callKey, seasonOf, validateSighting, validateFile, buildCalls, buildIndex };
