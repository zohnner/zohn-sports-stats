// Story -> video plan (D-227). A plan is a list of beats the template draws
// one after another. With a script (content/videos/<sport>/<slug>.json) the
// beats come from the script; without one they come from the story itself.
//
// Accuracy: a script's every number goes through the story number checker
// (story-core checkStory) against the story's own .facts.json, so a video can
// say it differently from the article but can't say anything the facts don't
// back. A story with no script only reuses text the checker already passed.
//
// Beat types: hook {text}, text {text}, stat {value, label?, kicker?},
// rank {rank, of, label}, bars {title, rows:[{label, value, display?, hi?}]},
// columns {title, points:[{label, value}], hi?}, winprob {event, away, home,
// final, title?, moments:[{play, when, team, from, to, label}]} (a football
// game's win-probability line, drawn from ESPN's own series at render time by
// tools/videos/winprob.cjs, which refuses to render when the script disagrees
// with the data), matchup {event, away, home, kicker?, records, splits?,
// form?, rows?, predictor?} (a pregame tale of the tape, checked against
// ESPN's pregame summary by tools/videos/matchup.cjs; skipped after kickoff).
// An outro (a short loop-back
// to the hook frame, D-241) is always added. Optional script `name` is the tag
// on the first frame and the cover; it falls back to the team name.
// Wrap words in *asterisks* to draw them in the team color.
const fs = require('node:fs');
const path = require('node:path');
const storyCore = require('../stories/story-core.cjs');
const core = require('./video-core.cjs');
const winprob = require('./winprob.cjs');
const matchup = require('./matchup.cjs');

const ROOT = path.join(__dirname, '..', '..');
const INK = '#070b16';
const ICE = '#4cc9f0';

// ---- team colors: read from the site's own fenced tables, one source of truth
const COLOR_FILES = { nfl: 'js/nfl.js', nba: 'js/config.js', mlb: 'js/mlb.js' };
const ENTRY_RE = /['"]?([A-Z]{2,4})['"]?\s*:\s*(?:\{\s*primary:\s*'(#[0-9A-Fa-f]{6})'(?:\s*,\s*secondary:\s*'(#[0-9A-Fa-f]{6})')?(?:[^}\n]*?name:\s*'([^']+)')?|'(#[0-9A-Fa-f]{6})')/g;
const colorCache = {};

function teamColors(sport, root = ROOT) {
    if (colorCache[sport]) return colorCache[sport];
    const out = {};
    const file = COLOR_FILES[sport];
    if (file) {
        let src = '';
        try { src = fs.readFileSync(path.join(root, file), 'utf8'); } catch (_) { /* no table */ }
        const m = /ss-team-colors:start[^\n]*\n([\s\S]*?)ss-team-colors:end/.exec(src);
        if (m) for (const e of m[1].matchAll(ENTRY_RE)) out[e[1]] = { primary: e[2] || e[5], secondary: e[3] || null, name: e[4] || null };
    }
    return (colorCache[sport] = out);
}

function luminance(hex) {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function mixWhite(hex, t) {
    const ch = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    return '#' + ch.map(v => Math.round(v + (255 - v) * t).toString(16).padStart(2, '0')).join('');
}

// A team color that reads on the ink background. Keep the primary's hue if a
// light tint will do (76ers blue stays blue), then the secondary, then a stronger tint.
function readableAccent(primary, secondary) {
    const hex = c => c && /^#[0-9a-fA-F]{6}$/.test(c);
    const ok = c => hex(c) && contrast(c, INK) >= 4;
    if (!hex(primary)) return ok(secondary) ? secondary : ICE;
    if (ok(primary)) return primary;
    for (const t of [0.1, 0.2, 0.3]) { const c = mixWhite(primary, t); if (ok(c)) return c; }
    if (ok(secondary) && luminance(secondary) < 0.85) return secondary;
    for (const t of [0.4, 0.5, 0.6, 0.7, 0.8]) { const c = mixWhite(primary, t); if (ok(c)) return c; }
    return ICE;
}
const onAccent = hex => (luminance(hex) > 0.4 ? INK : '#ffffff');

// Two team colors that each read on ink and read apart from each other (the
// site's _matchupTeamColors rule): away yields first, to its secondary, then
// a tint, then neutral.
function oklab(hex) {
    const lin = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const l = Math.cbrt(0.4122214708 * lin[0] + 0.5363325363 * lin[1] + 0.0514459929 * lin[2]);
    const m = Math.cbrt(0.2119034982 * lin[0] + 0.6806995451 * lin[1] + 0.1073969566 * lin[2]);
    const s = Math.cbrt(0.0883024619 * lin[0] + 0.2817188376 * lin[1] + 0.6299787005 * lin[2]);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const labDist = (a, b) => { const x = oklab(a), y = oklab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const PAIR_MIN = 0.16;
const NEUTRAL = '#c3cddc';
function matchupColors(sport, away, home, root = ROOT) {
    const tc = teamColors(sport, root);
    const a = tc[away] || {}, h = tc[home] || {};
    const homeC = readableAccent(h.primary, h.secondary);
    const tries = [readableAccent(a.primary, a.secondary), a.secondary && readableAccent(a.secondary, null), a.primary && mixWhite(readableAccent(a.primary, null), 0.55), NEUTRAL];
    const awayC = tries.find(c => c && contrast(c, INK) >= 4 && labDist(c, homeC) >= PAIR_MIN) || NEUTRAL;
    return { away: { abbr: away, color: awayC, name: a.name || away }, home: { abbr: home, color: homeC, name: h.name || home } };
}

// One readable chip color per team on a board, from the site's own tables.
function boardColors(sport, teams, root = ROOT) {
    const tc = teamColors(sport, root);
    const out = {};
    for (const t of teams) out[t] = tc[t] ? readableAccent(tc[t].primary, tc[t].secondary) : NEUTRAL;
    return out;
}

// ---- source line from the facts file's routes
const SOURCE_LABELS = [
    [/espn\.com/, 'ESPN'], [/statsapi\.mlb\.com/, 'MLB Stats API'], [/baseballsavant/, 'Baseball Savant'],
    [/nflverse/, 'nflverse'], [/sleeper/, 'Sleeper'], [/basketball-reference/, 'Basketball-Reference'],
    [/pro-football-reference/, 'Pro-Football-Reference'], [/sportstrata\.cc/, 'SportStrata'],
];
function sourceLine(factsDoc) {
    const names = [];
    for (const f of (factsDoc && factsDoc.facts) || []) {
        const hit = SOURCE_LABELS.find(([re]) => re.test(String(f.source || '')));
        const name = hit ? hit[1] : null;
        if (name && !names.includes(name)) names.push(name);
    }
    return names.length ? `Data: ${names.slice(0, 3).join(', ')} · every number sourced` : 'Every number sourced at sportstrata.cc';
}

// ---- values
const RECORD_RE = /^(\d{1,3}(?:-\d{1,3}){1,2})$/;
const NUM_VALUE_RE = /^([+\-−–]?)(\d[\d,]*(?:\.\d+)?)(%?)$/;

// "58" counts up; "7-1" or "26-13" shows as one unit; anything else is text.
function displayValue(raw) {
    const s = String(raw).trim();
    const m = NUM_VALUE_RE.exec(s);
    if (m) {
        const digits = m[2];
        return { text: s, count: Number(digits.replace(/,/g, '')) * (m[1] && m[1] !== '+' ? -1 : 1), decimals: (digits.split('.')[1] || '').length, grouped: digits.includes(','), plus: m[1] === '+', suffix: m[3] };
    }
    return { text: s, count: null };
}

// Lead stat out of a hero_stat line, keeping records and scores whole: the
// record form is tried first at each position, so "7-1" never splits into "7" and "-1".
// "No unbeaten team remains; best records are 7-1" -> kicker "...best records are", value "7-1".
const HERO_RE = /^(.*?)(?<![\w.])(\d{1,3}(?:-\d{1,3}){1,2}(?![\w.])|[+\-−–]?\d[\d,]*(?:\.\d+)?%?(?![\w.]))(.*)$/;
function heroBeat(heroStat, kicker) {
    const s = String(heroStat || '').trim();
    const m = HERO_RE.exec(s);
    if (!m) return { type: 'text', text: s };
    let label = m[3].replace(/^[\s,;:—–-]+/, '').split(';')[0].trim();
    if (words(label) > LIMITS.labelWords) label = label.split(',')[0].trim();
    const pre = m[1].replace(/[\s,;:—–-]+$/, '').trim();
    return { type: 'stat', value: m[2], label, kicker: pre || kicker || '' };
}

// ---- durations
// Reading pace (D-NEXT): every line stays whole on screen for its words at 3 a
// second plus a 1 s hold, the pace the owner found readable on a phone after
// two faster cuts of the NFC short (2026-12-18). Motion that runs while a line
// holds (a number counting, rows reshuffling) is what keeps it from feeling slow.
const READ = { wps: 3, hold: 1.0, fadeOut: 0.22 };
const readSec = n => n / READ.wps + READ.hold;
const words = s => String(s || '').replace(/\*/g, '').trim().split(/\s+/).filter(Boolean).length;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r2 = x => +x.toFixed(2);

// Board choreography in beat-local seconds, shared by template.html and
// sound.cjs: rows slide in, hold long enough to read the first order, swap
// into the second order, then the seeds and the cut line land and hold.
function boardTiming(b) {
    const n = b.rows.length;
    const rowsIn = 0.3 + (n - 1) * 0.1 + 0.35;
    const readA = (words(b.title) + words(b.from) + n * 0.5) / READ.wps;
    const shuffleAt = Math.max(rowsIn + 0.6, readA + 0.3);
    const seedAt = shuffleAt + 0.85;
    const cutAt = shuffleAt + 1.0;
    const cutWords = b.cut ? words(b.cut.above) + words(b.cut.below) : 0;
    const readB = (words(b.to) + cutWords + n * 0.5) / READ.wps + READ.hold;
    return { rowsIn: r2(rowsIn), shuffleAt: r2(shuffleAt), seedAt: r2(seedAt), cutAt: r2(cutAt), len: r2(cutAt + 0.4 + readB + READ.fadeOut) };
}

// Light Trails (D-NEXT): one streak per scoring play, each landing on a beat
// of a fixed tempo so a song at that tempo lines up with no editing. Streaks
// land in order of length, shortest first, so the longest lands last, on the
// drop. No streak lands sooner than TRAILS.minStep after the one before (the
// owner found faster motion hard to follow), and the finished field holds at
// least TRAILS.hold before the readout fades. Shared by template.html and sound.cjs.
const TRAILS = { bpm: 120, minStep: 0.5, draw: 0.45, intro: 1.0, settle: 0.6, hold: 2.0 };
const TRAILS_SIDES = ['left', 'middle', 'right'];
const TRAILS_KINDS = ['run', 'catch', 'pass'];
function trailsOrder(b) {
    return b.plays.map((pl, i) => i).sort((x, y) => b.plays[x].yards - b.plays[y].yards || x - y);
}
const trailsUnit = b => b.unit || 'touchdowns';
const trailsLongest = b => Math.max(...b.plays.map(pl => pl.yards));
const trailsReadout = b => `${b.plays.length} ${trailsUnit(b)}. Longest: ${trailsLongest(b)} yards`;
function trailsTiming(b) {
    const bpm = b.bpm || TRAILS.bpm, beat = 60 / bpm;
    const every = Math.ceil(TRAILS.minStep / beat - 1e-9), step = every * beat;
    const draw = Math.min(TRAILS.draw, step * 0.9);
    const intro = Math.max(TRAILS.intro, words(b.title) / READ.wps);
    const first = Math.ceil((intro + draw) / beat - 1e-9) * beat;
    const lands = b.plays.map((_, k) => r2(first + k * step));
    const last = lands[lands.length - 1];
    const readAt = last + TRAILS.settle;
    const len = readAt + Math.max(TRAILS.hold, readSec(words(trailsReadout(b)))) + READ.fadeOut;
    return { bpm, beat: +beat.toFixed(4), every, step: +step.toFixed(4), draw: r2(draw), lands, drop: last, readAt: r2(readAt), len: r2(len) };
}

// trails {title, plays:[{yards, side, kind}], bpm?, unit?}: every scoring play
// of one player, each drawn from its start spot (yards from the goal line,
// the side from play-by-play) into the end zone.
function trailsShapeProblems(b, at, str) {
    const p = [];
    if (!str(b.title, LIMITS.titleWords)) p.push(`${at}: title required, ${LIMITS.titleWords} words max`);
    if (b.unit !== undefined && (!str(b.unit, 2) || b.unit.length > 18)) p.push(`${at}: unit is 1-2 words, like "touchdowns"`);
    if (b.bpm !== undefined && (!Number.isInteger(b.bpm) || b.bpm < 80 || b.bpm > 160)) p.push(`${at}: bpm is a whole tempo 80-160`);
    if (!Array.isArray(b.plays) || b.plays.length < 3 || b.plays.length > 24) { p.push(`${at}: 3-24 plays`); return p; }
    b.plays.forEach((pl, j) => {
        const pt = `${at}.plays[${j}]`;
        if (!pl || !Number.isInteger(pl.yards) || pl.yards < 1 || pl.yards > 99) p.push(`${pt}: yards is the whole yards from the goal line, 1-99`);
        if (!pl || !TRAILS_SIDES.includes(pl.side)) p.push(`${pt}: side is ${TRAILS_SIDES.join('/')}`);
        if (!pl || !TRAILS_KINDS.includes(pl.kind)) p.push(`${pt}: kind is ${TRAILS_KINDS.join('/')}`);
    });
    return p;
}

// teaser: the hook's teaser ({label}) when b is the hook, since its label is read too.
function beatLength(b, teaser = null) {
    switch (b.type) {
        case 'hook': return Math.max(2.4, readSec(words(b.text) + (teaser && teaser.label ? words(teaser.label) : 0)) + READ.fadeOut);
        case 'text': return Math.max(2.4, 0.1 + readSec(words(b.text)) + READ.fadeOut);
        case 'stat': return Math.max(3.4 + (words(b.label) > 6 ? 0.6 : 0), 1.8 + readSec(words(b.label)) + READ.fadeOut);
        case 'rank': return Math.max(3.8, readSec(words(b.label)) + READ.fadeOut);
        case 'bars': return Math.max(clamp(2.6 + b.rows.length * 0.35, 3.2, 5.4), Math.max(words(b.title) / READ.wps, 1.1 + (b.rows.length - 1) * 0.22) + READ.hold + READ.fadeOut);
        case 'columns': return Math.max(clamp(2.8 + b.points.length * 0.16, 3.4, 5.6), Math.max(words(b.title) / READ.wps, 0.9 + b.points.length * 0.07) + READ.hold + READ.fadeOut);
        case 'board': return boardTiming(b).len;
        case 'trails': return trailsTiming(b).len;
        case 'winprob': return winprob.beatSeconds(b.moments.length);
        case 'matchup': return matchup.beatSeconds(b);
        case 'outro': return OUTRO_SEC;
        default: return 3;
    }
}

// The end card is gone (D-241): the CTA rides the last data beat, which gets
// CTA_SEC more, and the outro is a short loop-back to the hook frame.
const OUTRO_SEC = 0.8;
const CTA_SEC = 0.8;

// ---- script validation
const LIMITS = { hookWords: 14, textWords: 16, labelWords: 9, kickerWords: 7, titleWords: 9, rowLabel: 22, maxBeats: 6, maxSeconds: 32, nameChars: 24 };
const TYPES = ['hook', 'text', 'stat', 'rank', 'bars', 'columns', 'board', 'trails', 'winprob', 'matchup'];
const GAME_BEATS = ['winprob', 'matchup'];
const WP_SPORTS = ['nfl', 'ncaaf'];
const WHEN_RE = /^(?:Q[1-4]|OT|[2-9]OT) \d{1,2}:\d{2}$/;

function scriptShapeProblems(script) {
    const p = [];
    if (!script || typeof script !== 'object') return ['script must be an object'];
    // A caption-only script (D-236): just the caption and hashtags for a video
    // whose beats come from the story itself. Nothing on screen changes.
    if (script.beats === undefined) {
        const extra = Object.keys(script).filter(k => !['story', 'caption', 'hashtags'].includes(k));
        if (extra.length) p.push(`a script without beats holds only story, caption and hashtags (found ${extra.join(', ')})`);
        if (script.caption === undefined && script.hashtags === undefined) p.push('a script without beats needs a caption or hashtags');
        if (script.caption !== undefined && (typeof script.caption !== 'string' || script.caption.length > 300)) p.push('caption must be text, 300 chars max');
        if (script.hashtags !== undefined) p.push(...hashtagProblems(script.hashtags));
        return p;
    }
    if (!Array.isArray(script.beats) || !script.beats.length) return ['beats must be a non-empty list'];
    if (script.beats.length > LIMITS.maxBeats) p.push(`at most ${LIMITS.maxBeats} beats (the outro is added for you)`);
    if (script.beats[0].type !== 'hook') p.push('the first beat must be a hook');
    if (script.team !== undefined && !/^[A-Z0-9]{2,5}$/.test(script.team)) p.push('team must be an abbreviation like TEN');
    if (script.teamName !== undefined && (typeof script.teamName !== 'string' || script.teamName.length > 40)) p.push('teamName must be short text');
    if (script.name !== undefined && (typeof script.name !== 'string' || !script.name.trim() || script.name.length > LIMITS.nameChars)) p.push(`name must be text, ${LIMITS.nameChars} chars max (the player or team the video is about)`);
    if (script.caption !== undefined && (typeof script.caption !== 'string' || script.caption.length > 300)) p.push('caption must be text, 300 chars max');
    if (script.hashtags !== undefined) p.push(...hashtagProblems(script.hashtags));
    const str = (v, n) => typeof v === 'string' && v.trim() && words(v) <= n;
    script.beats.forEach((b, i) => {
        const at = `beats[${i}] (${b && b.type})`;
        if (!b || !TYPES.includes(b.type)) { p.push(`${at}: type must be one of ${TYPES.join('/')}`); return; }
        if (b.type === 'hook' && !str(b.text, LIMITS.hookWords)) p.push(`${at}: text required, ${LIMITS.hookWords} words max`);
        if (b.type === 'text' && !str(b.text, LIMITS.textWords)) p.push(`${at}: text required, ${LIMITS.textWords} words max`);
        if (b.type === 'stat') {
            if (typeof b.value !== 'string' || !b.value.trim() || b.value.length > 9) p.push(`${at}: value is a short string like "58" or "7-1"`);
            if (b.label !== undefined && !str(b.label, LIMITS.labelWords)) p.push(`${at}: label ${LIMITS.labelWords} words max`);
            if (b.kicker !== undefined && !str(b.kicker, LIMITS.kickerWords)) p.push(`${at}: kicker ${LIMITS.kickerWords} words max`);
        }
        if (b.type === 'rank') {
            if (!Number.isInteger(b.of) || b.of < 2 || b.of > 40) p.push(`${at}: of must be a whole number 2-40`);
            if (!Number.isInteger(b.rank) || b.rank < 1 || b.rank > b.of) p.push(`${at}: rank must be 1..of`);
            if (!str(b.label, LIMITS.labelWords)) p.push(`${at}: label required, ${LIMITS.labelWords} words max`);
        }
        if (b.type === 'bars') {
            if (!str(b.title, LIMITS.titleWords)) p.push(`${at}: title required`);
            if (!Array.isArray(b.rows) || b.rows.length < 2 || b.rows.length > 8) p.push(`${at}: 2-8 rows`);
            else b.rows.forEach((r, j) => {
                if (!r || typeof r.label !== 'string' || !r.label || r.label.length > LIMITS.rowLabel) p.push(`${at}.rows[${j}]: label required, ${LIMITS.rowLabel} chars max`);
                if (!r || typeof r.value !== 'number' || !Number.isFinite(r.value)) p.push(`${at}.rows[${j}]: value must be a number`);
            });
            if (Array.isArray(b.rows) && b.rows.filter(r => r && r.hi).length > 1) p.push(`${at}: highlight one row at most`);
        }
        if (b.type === 'columns') {
            if (!str(b.title, LIMITS.titleWords)) p.push(`${at}: title required`);
            if (!Array.isArray(b.points) || b.points.length < 3 || b.points.length > 17) p.push(`${at}: 3-17 points`);
            else b.points.forEach((r, j) => {
                if (!r || typeof r.label !== 'string' || r.label.length > 6) p.push(`${at}.points[${j}]: label required, 6 chars max`);
                if (!r || typeof r.value !== 'number' || !Number.isFinite(r.value)) p.push(`${at}.points[${j}]: value must be a number`);
            });
            if (b.hi !== undefined && (!Number.isInteger(b.hi) || !Array.isArray(b.points) || b.hi < 0 || b.hi >= b.points.length)) p.push(`${at}: hi must be a point index`);
        }
        if (b.type === 'board') p.push(...boardShapeProblems(b, at, str));
        if (b.type === 'trails') p.push(...trailsShapeProblems(b, at, str));
        if (b.type === 'winprob') p.push(...winprobShapeProblems(b, at, str));
        if (b.type === 'matchup') p.push(...matchupShapeProblems(b, at, str));
    });
    return p;
}

// board {title, from, to, rows:[{team, record, seed, hi?}], cut?:{after, above, below}}:
// teams in the first order (from), each with its place in the second (seed);
// the cut line falls after `after` rows of the second order (D-NEXT).
const BOARD_REC_RE = /^\d{1,2}-\d{1,2}(?:-\d{1,2})?$/;
function boardShapeProblems(b, at, str) {
    const p = [];
    if (!str(b.title, LIMITS.titleWords)) p.push(`${at}: title required, ${LIMITS.titleWords} words max`);
    for (const k of ['from', 'to']) if (!str(b[k], 4) || b[k].length > 26) p.push(`${at}: ${k} required, 4 words and 26 chars max (what orders the rows)`);
    if (!Array.isArray(b.rows) || b.rows.length < 3 || b.rows.length > 8) { p.push(`${at}: 3-8 rows`); return p; }
    const teams = new Set(), seeds = new Set();
    b.rows.forEach((r, j) => {
        const rt = `${at}.rows[${j}]`;
        if (!r || typeof r.team !== 'string' || !/^[A-Z0-9]{2,5}$/.test(r.team)) { p.push(`${rt}: team is an abbreviation like DET`); return; }
        if (teams.has(r.team)) p.push(`${rt}: ${r.team} is listed twice`);
        teams.add(r.team);
        if (typeof r.record !== 'string' || !BOARD_REC_RE.test(r.record)) p.push(`${rt}: record like "10-3" or "7-5-1"`);
        if (!Number.isInteger(r.seed) || r.seed < 1 || r.seed > b.rows.length) p.push(`${rt}: seed is its place in the second order, 1-${b.rows.length}`);
        else if (seeds.has(r.seed)) p.push(`${rt}: seed ${r.seed} is used twice`);
        seeds.add(r.seed);
        if (r.hi !== undefined && typeof r.hi !== 'boolean') p.push(`${rt}: hi is true or left out`);
    });
    if (b.rows.filter(r => r && r.hi).length > 3) p.push(`${at}: highlight three rows at most`);
    if (b.cut !== undefined) {
        const c = b.cut;
        if (!c || !Number.isInteger(c.after) || c.after < 1 || c.after >= b.rows.length) p.push(`${at}: cut.after is how many rows sit above the line, 1-${b.rows.length - 1}`);
        for (const k of ['above', 'below']) if (!c || !str(c[k], 3) || c[k].length > 16) p.push(`${at}: cut.${k} required, 3 words and 16 chars max`);
    }
    return p;
}

function winprobShapeProblems(b, at, str) {
    const p = [];
    const abbr = v => typeof v === 'string' && /^[A-Z0-9]{2,5}$/.test(v);
    if (typeof b.event !== 'string' || !/^\d{6,12}$/.test(b.event)) p.push(`${at}: event is the ESPN event id as a string`);
    if (!abbr(b.away) || !abbr(b.home) || b.away === b.home) p.push(`${at}: away and home are two team abbreviations`);
    if (typeof b.final !== 'string' || !/^\d{1,3}-\d{1,3}$/.test(b.final)) p.push(`${at}: final is "away-home", like "10-13"`);
    if (b.title !== undefined && !str(b.title, LIMITS.titleWords)) p.push(`${at}: title ${LIMITS.titleWords} words max`);
    if (!Array.isArray(b.moments) || b.moments.length < 1 || b.moments.length > 4) { p.push(`${at}: 1-4 moments`); return p; }
    const seen = new Set();
    b.moments.forEach((m, j) => {
        const mt = `${at}.moments[${j}]`;
        if (!m || typeof m.play !== 'string' || !/^\d+$/.test(m.play)) { p.push(`${mt}: play is the ESPN play id as a string`); return; }
        if (seen.has(m.play)) p.push(`${mt}: play ${m.play} is listed twice`);
        seen.add(m.play);
        if (typeof m.when !== 'string' || !WHEN_RE.test(m.when)) p.push(`${mt}: when is the quarter and clock, like "Q4 0:26"`);
        if (m.team !== b.away && m.team !== b.home) p.push(`${mt}: team must be ${b.away} or ${b.home}`);
        for (const k of ['from', 'to']) if (!Number.isInteger(m[k]) || m[k] < 0 || m[k] > 100) p.push(`${mt}: ${k} is a whole percent 0-100`);
        if (Number.isInteger(m.from) && Number.isInteger(m.to) && m.to <= m.from) p.push(`${mt}: to must be above from (the team that gained)`);
        if (!str(m.label, 6) || m.label.length > 28) p.push(`${mt}: label required, 6 words and 28 chars max`);
    });
    return p;
}

const REC_RE = /^\d{1,2}-\d{1,2}(?:-\d{1,2})?$/;
const STAT_VAL_RE = /^\d{1,3}(?:\.\d)?$/;
function matchupShapeProblems(b, at, str) {
    const p = [];
    const abbr = v => typeof v === 'string' && /^[A-Z0-9]{2,5}$/.test(v);
    const pair = (o, ok) => o && typeof o === 'object' && ok(o.away) && ok(o.home);
    if (typeof b.event !== 'string' || !/^\d{6,12}$/.test(b.event)) p.push(`${at}: event is the ESPN event id as a string`);
    if (!abbr(b.away) || !abbr(b.home) || b.away === b.home) p.push(`${at}: away and home are two team abbreviations`);
    if (b.kicker !== undefined && (!str(b.kicker, LIMITS.kickerWords) || b.kicker.length > 34)) p.push(`${at}: kicker ${LIMITS.kickerWords} words and 34 chars max`);
    const rec = v => typeof v === 'string' && REC_RE.test(v);
    if (!pair(b.records, rec)) p.push(`${at}: records is {away, home}, each like "7-4"`);
    if (b.splits !== undefined && !pair(b.splits, rec)) p.push(`${at}: splits is {away, home}: the away team's road record and the home team's home record`);
    if (b.form !== undefined && !pair(b.form, v => typeof v === 'string' && /^[WLT]{5}$/.test(v))) p.push(`${at}: form is {away, home}, each 5 letters W/L/T, oldest first`);
    if (b.rows !== undefined) {
        if (!Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > 4) p.push(`${at}: 1-4 rows`);
        else b.rows.forEach((r, j) => {
            if (!r || !matchup.STATS[r.stat]) p.push(`${at}.rows[${j}]: stat must be one of ${Object.keys(matchup.STATS).join('/')}`);
            else if (!pair(r, v => typeof v === 'string' && STAT_VAL_RE.test(v))) p.push(`${at}.rows[${j}]: away and home are values as ESPN shows them, like "21.9"`);
        });
    }
    if (b.predictor !== undefined && !pair(b.predictor, v => typeof v === 'string' && STAT_VAL_RE.test(v) && Number(v) <= 100)) p.push(`${at}: predictor is {away, home}, ESPN's win chances like "52.8"`);
    if (!b.form && !(b.rows && b.rows.length) && !b.predictor) p.push(`${at}: add at least one of form, rows, predictor`);
    return p;
}

// Hashtags (D-236). TikTok allows 5 a post (its "Maximum 5 hashtags" prompt,
// since August 2025); the league tag always takes one, so a script adds up to
// 4: the teams and players by full name, and a topic tag at most. Tags that
// say nothing about the video (#fyp, #viral) only spend a slot.
const MAX_TAGS = 5;
const TAG_RE = /^#(?=[A-Za-z0-9]*[A-Za-z]{3})[A-Za-z0-9]{3,30}$/;
const FILLER_TAGS = new Set(['fyp', 'foryou', 'foryoupage', 'fy', 'viral', 'viralvideo', 'trending', 'explore', 'xyzbca', 'tiktok', 'sportstrata']);

function hashtagProblems(tags) {
    if (!Array.isArray(tags) || tags.length > MAX_TAGS - 1) return [`hashtags must be a list of at most ${MAX_TAGS - 1} (the league tag is added for you)`];
    const p = [];
    for (const t of tags) {
        if (typeof t !== 'string' || !TAG_RE.test(t)) p.push(`hashtag ${JSON.stringify(t)} must be # then letters and digits, like #MilwaukeeBucks`);
        else if (FILLER_TAGS.has(t.slice(1).toLowerCase())) p.push(`hashtag ${t} says nothing about the video; name a team, player or topic`);
    }
    return p;
}

// The caption's tag line: the league, then the script's tags, or without them
// the team by name and #SportsStats. Case-insensitive duplicates go, 5 at most.
function captionTags(plan) {
    const extra = Array.isArray(plan.hashtags) && plan.hashtags.length ? plan.hashtags
        : [plan.teamName ? '#' + String(plan.teamName).replace(/[^A-Za-z0-9]/g, '') : null, '#SportsStats'];
    const seen = new Set();
    return ['#' + SPORT_TAG[plan.sport], ...extra].filter(t => {
        if (!t || !TAG_RE.test(t) || seen.has(t.toLowerCase())) return false;
        seen.add(t.toLowerCase());
        return true;
    }).slice(0, MAX_TAGS);
}

// Every number a script puts on screen, as text the story checker can read.
function scriptText(script) {
    const parts = [];
    const add = v => { if (v !== undefined && v !== null && v !== '') parts.push(String(v).replace(/\*/g, '')); };
    add(script.teamName);
    add(script.name);
    add(script.caption);
    for (const b of script.beats || []) {
        add(b.text); add(b.value); add(b.label); add(b.kicker); add(b.title);
        if (b.type === 'rank') { add(b.rank); add(b.of); }
        for (const r of b.rows || []) { add(r.label); add(r.display !== undefined ? r.display : r.value); }
        for (const r of b.points || []) add(r.value);
        if (b.type === 'trails') {
            add(trailsReadout(b));
            for (const pl of b.plays || []) add(`${pl.yards} yards`);
        }
        if (b.type === 'board') {
            add(b.from); add(b.to);
            for (const r of b.rows || []) { add(r.record); add(`seed ${r.seed}`); }
            if (b.cut) { add(b.cut.above); add(b.cut.below); }
        }
        if (b.type === 'winprob') {
            add(String(b.final || '').split('-').join(' and '));
            for (const m of b.moments || []) { add(m.when); add(m.label); add(`${m.from}%`); add(`${m.to}%`); }
        }
        if (b.type === 'matchup') {
            for (const o of [b.records, b.splits]) if (o) { add(o.away); add(o.home); }
            for (const r of b.rows || []) { add(r.away); add(r.home); }
            if (b.predictor) { add(`${b.predictor.away}%`); add(`${b.predictor.home}%`); }
        }
    }
    return parts.join('. ');
}

// Problems with a script, as strings. Empty means it may render.
// A web address or domain, anywhere in a script. TikTok holds back posts that
// carry links (D-233), so a script may not put one on screen or in the caption.
const URL_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:cc|com|net|org|io|co|tv|app|ly|gg|me)\b/i;

function checkScript(script, storyText, factsDoc, sport) {
    const shape = scriptShapeProblems(script);
    if (shape.length) return shape;
    const game = (script.beats || []).find(b => GAME_BEATS.includes(b.type));
    if (game && !WP_SPORTS.includes(sport)) return [`${game.type} beats are for ${WP_SPORTS.join('/')} only`];
    if (URL_RE.test(scriptText(script))) return ['no links or web addresses in a video script: TikTok holds back posts that carry them'];
    const story = storyCore.parseStory(storyText);
    const found = storyCore.checkStory({ meta: story.meta, body: scriptText(script) }, factsDoc, '', sport)
        .filter(p => p.where === 'body');
    return found.map(p => `${p.token}: ${p.message.replace(/ the facts file/, " the story's facts file")}`);
}

// ---- plans
function autoBeats(meta, body, teamName) {
    const beats = [{ type: 'hook', text: String(meta.title) }];
    beats.push(heroBeat(meta.hero_stat, teamName));
    for (const block of storyCore.chartBlocks(body)) {
        let c;
        try { c = storyCore.parseChart(block); } catch (_) { continue; }
        if (c.type !== 'bars') continue;
        let rows = c.rows.slice(0, 8);
        const hi = c.rows.find(r => r.hi);
        if (hi && !rows.includes(hi)) rows[rows.length - 1] = hi;
        rows = rows.map(r => ({ label: r.label.slice(0, LIMITS.rowLabel), value: r.values[0], display: r.raws[0], hi: r.hi }));
        beats.push({ type: 'bars', title: c.title, rows });
        break;
    }
    if (words(meta.dek) <= LIMITS.textWords) beats.push({ type: 'text', text: String(meta.dek) });
    return beats;
}

function withTimes(beats, teaser = null) {
    let t = 0;
    return beats.map((b, i) => {
        const len = beatLength(b, i === 0 ? teaser : null) + (i === beats.length - 2 ? CTA_SEC : 0);
        const out = { ...b, start: +t.toFixed(2), end: +(t + len).toFixed(2) };
        t += len;
        return out;
    });
}

function prepBeat(b) {
    if (b.type === 'stat') return { ...b, display: displayValue(b.value) };
    if (b.type === 'bars') return { ...b, rows: b.rows.map(r => ({ ...r, display: r.display !== undefined ? String(r.display) : String(r.value) })) };
    if (b.type === 'board') return { ...b, timing: boardTiming(b) };
    if (b.type === 'trails') return { ...b, timing: trailsTiming(b), order: trailsOrder(b), readout: { count: b.plays.length, unit: trailsUnit(b), longest: trailsLongest(b) } };
    return b;
}

// The number the hook teases while it is on screen: the first data beat's.
function teaserFor(beats) {
    const b = beats.find(x => ['stat', 'rank', 'bars', 'columns', 'board', 'trails', 'winprob', 'matchup'].includes(x.type));
    if (!b) return null;
    if (b.type === 'trails') return { display: displayValue(String(b.plays.length)), label: trailsUnit(b) };
    if (b.type === 'board') {
        const r = b.rows.find(x => x.hi) || b.rows[0];
        return { display: displayValue(r.record), label: `${r.team}, seed ${r.seed}` };
    }
    if (b.type === 'matchup') {
        if (b.predictor) return { display: displayValue(`${b.predictor.home}%`), label: `${b.home} win chance, ESPN` };
        return { display: displayValue(b.records.home), label: `${b.home} hosts ${b.away}` };
    }
    if (b.type === 'winprob') {
        const [as, hs] = b.final.split('-').map(Number);
        const [win, lose] = hs >= as ? [b.home, b.away] : [b.away, b.home];
        return { display: displayValue(`${Math.max(as, hs)}-${Math.min(as, hs)}`), label: `${win} over ${lose}, final` };
    }
    if (b.type === 'stat') return { display: b.display, label: b.display.count == null ? '' : (b.label || '') };
    if (b.type === 'rank') return { display: displayValue(`#${b.rank}`), label: `of ${b.of}` };
    if (b.type === 'bars') {
        const r = b.rows.find(x => x.hi) || b.rows[0];
        return { display: displayValue(r.display), label: r.label };
    }
    const pt = b.points[Number.isInteger(b.hi) ? b.hi : b.points.length - 1];
    return { display: displayValue(String(pt.value)), label: pt.label };
}

const SPORT_TAG = { nfl: 'NFL', ncaaf: 'CollegeFootball', nba: 'NBA', ncaab: 'CollegeBasketball', mlb: 'MLB', wnba: 'WNBA' };

// sport, slug, the story file's text, its facts doc, and the script (or null).
function buildPlan({ sport, slug, storyText, factsDoc, script = null, root = ROOT }) {
    const { meta, body } = storyCore.parseStory(storyText);
    const problems = storyCore.validateMeta(meta, sport);
    if (problems.length) throw new Error(`${sport}/${slug}: ${problems.join('; ')}`);
    if (script) {
        const sp = checkScript(script, storyText, factsDoc, sport);
        if (sp.length) throw new Error(`${sport}/${slug} script: ${sp.join('; ')}`);
    }
    const teams = Array.isArray(meta.teams) ? meta.teams.map(String) : [];
    const team = (script && script.team) || teams[0] || null;
    const tc = team ? teamColors(sport, root)[team] : null;
    const teamName = (script && script.teamName) || (tc && tc.name) || '';
    const accent = tc ? readableAccent(tc.primary, tc.secondary) : readableAccent(meta.accent || ICE, null);
    const raw = script && script.beats ? script.beats : autoBeats(meta, body, teamName);
    const prepped = raw.map(prepBeat);
    const beats = withTimes([...prepped, { type: 'outro' }], teaserFor(prepped));
    for (const b of beats) if (GAME_BEATS.includes(b.type)) b.colors = matchupColors(sport, b.away, b.home, root);
    for (const b of beats) if (b.type === 'board') b.colors = boardColors(sport, b.rows.map(r => r.team), root);
    const id = `${sport}-${slug}`.slice(0, 97);
    // No URL anywhere in a TikTok post (D-233): TikTok holds back posts that
    // carry links. The end card points to the bio; /follow does the rest.
    const cta = 'Link in bio';
    const plan = {
        id,
        sport, story: `${sport}/${slug}`, scripted: !!(script && script.beats),
        eyebrow: storyCore.storyEyebrow(meta, sport),
        title: String(meta.title), date: String(meta.date),
        team, teamName, teams, accent, onAccent: onAccent(accent),
        name: (script && script.name) || teamName || '',
        teaser: teaserFor(beats),
        source: sourceLine(factsDoc), cta, beats,
        durationSec: beats[beats.length - 1].end,
        caption: script && script.caption ? script.caption : null,
        hashtags: script && Array.isArray(script.hashtags) ? script.hashtags : null,
    };
    const tr = beats.find(b => b.type === 'trails');
    if (tr) plan.soundSheet = trailsSoundSheet(tr);
    if (plan.durationSec > LIMITS.maxSeconds) throw new Error(`${plan.id}: runs ${plan.durationSec}s, over ${LIMITS.maxSeconds}s; cut a beat`);
    return plan;
}

// The beat grid in video time, for the person who lays a song over the video:
// pick a sound near this tempo and start it so its drop lands at dropSec.
function trailsSoundSheet(b) {
    const T = b.timing;
    return { bpm: T.bpm, step: T.step, firstHitSec: r2(b.start + T.lands[0]), dropSec: r2(b.start + T.drop), hits: T.lands.length };
}
function soundSheetText(sheet) {
    if (!sheet) return '';
    return [
        'Light Trails sound sheet',
        `Tempo: ${sheet.bpm} BPM, one streak every ${sheet.step} s`,
        `First streak lands: ${sheet.firstHitSec.toFixed(2)} s`,
        `Drop (the longest play lands): ${sheet.dropSec.toFixed(2)} s`,
        `In TikTok: pick a sound near ${sheet.bpm} BPM, trim its start so the drop lands at ${sheet.dropSec.toFixed(1)} s, and turn the original sound down (not off).`,
        '',
    ].join('\n');
}

function planMeta(plan) {
    return {
        id: plan.id, kind: 'data', visibility: 'public', status: 'ready',
        title: plan.title,
        caption: `${plan.caption || plan.title}\n\n${captionTags(plan).join(' ')}`,
        sport: plan.sport, date: plan.date, story: plan.story,
        teams: plan.teams.filter(t => /^[A-Z0-9]{2,5}$/.test(t)),
        durationSec: plan.durationSec, width: 1080, height: 1920,
    };
}

// Files for one story: the .md, its .facts.json, and its script if one exists.
function storyFiles(sport, slug, root = ROOT) {
    const dir = path.join(root, 'content', sport, 'stories');
    const scriptFile = path.join(root, 'content', 'videos', sport, `${slug}.json`);
    return {
        storyText: fs.readFileSync(path.join(dir, `${slug}.md`), 'utf8'),
        factsDoc: JSON.parse(fs.readFileSync(path.join(dir, `${slug}.facts.json`), 'utf8')),
        script: fs.existsSync(scriptFile) ? JSON.parse(fs.readFileSync(scriptFile, 'utf8')) : null,
        scriptFile,
    };
}

function planForStory(sport, slug, root = ROOT) {
    const f = storyFiles(sport, slug, root);
    return buildPlan({ sport, slug, storyText: f.storyText, factsDoc: f.factsDoc, script: f.script, root });
}

module.exports = {
    LIMITS, teamColors, readableAccent, onAccent, contrast, sourceLine, displayValue, heroBeat,
    scriptShapeProblems, scriptText, checkScript, hashtagProblems, captionTags, MAX_TAGS, autoBeats, buildPlan, planMeta, storyFiles, planForStory, beatLength,
    RECORD_RE, core, teaserFor, OUTRO_SEC, CTA_SEC, matchupColors, labDist, READ, readSec, boardTiming,
    TRAILS, trailsTiming, trailsOrder, trailsReadout, trailsShapeProblems, trailsSoundSheet, soundSheetText,
};
