// The caption standard for every video in the studio, data videos and
// interview clips alike (D-NEXT-a). A caption is four lines, in this order:
//
//   1. the hook: what happened, in plain English (never a search phrase:
//      search phrases go in keywords.md, for TikTok's Manage keywords)
//   2. one call to action, rotated across videos: pick a side, predict,
//      rank, send it to a rival fan, or save the stat. A follow ask only
//      with a payoff ("Follow for the Week 18 result")
//   3. the credit: `via <source>`
//   4. 3-5 hashtags tied to the video: league, teams, players, one topic
//
// Each video also carries a pinned-comment line (`pinned`), posted as the
// first comment and pinned. Pure: no I/O, so upload-clip.cjs, video-plan.cjs
// and the backlog recaption in render-missing.cjs all build the same text.

const CTA_TYPES = ['side', 'predict', 'rank', 'rival', 'save'];
const MIN_TAGS = 3;
const MAX_TAGS = 5;
const TAG_RE = /^#(?=[A-Za-z0-9]*[A-Za-z]{3})[A-Za-z0-9]{3,30}$/;
const MAX_CTA = 140;
const MAX_PINNED = 150;
const URL_RE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:cc|com|net|org|io|co|tv|app|ly|gg|me)\b/i;
const SPORT_TAG = { nfl: 'NFL', ncaaf: 'CollegeFootball', nba: 'NBA', ncaab: 'CollegeBasketball', mlb: 'MLB', wnba: 'WNBA' };
// The topic tag a data video falls back on when it names too few teams.
const TOPIC_TAG = { nfl: '#NFLStats', ncaaf: '#CFB', nba: '#NBAStats', ncaab: '#CollegeHoops', mlb: '#MLBStats', wnba: '#WNBAStats' };

// "Follow for more" promises nothing; "Follow for the Week 18 result" does.
const FOLLOW_RE = /\bfollow\b/i;
const FOLLOW_PAYOFF_RE = /\bfollow\b[^.?!]*?\b(?:for|to see|to get|to catch)\s+(?!(?:more|daily|content|updates|us|the page)\b)\w/i;
function followProblem(text) {
    if (!FOLLOW_RE.test(String(text || ''))) return null;
    return FOLLOW_PAYOFF_RE.test(text) ? null : 'a follow ask needs a payoff, like "Follow for the Week 18 result"; never "Follow for more"';
}

// Problems with a script's `cta` ({ type, text }) and `pinned`, as strings.
function ctaProblems(cta) {
    if (!cta || typeof cta !== 'object') return ['cta must be { "type": ..., "text": ... }'];
    const p = [];
    if (!CTA_TYPES.includes(cta.type)) p.push(`cta.type must be one of ${CTA_TYPES.join('/')}`);
    if (typeof cta.text !== 'string' || !cta.text.trim() || cta.text.length > MAX_CTA) p.push(`cta.text is required, ${MAX_CTA} chars max`);
    else {
        if (/\n/.test(cta.text)) p.push('cta.text is one line');
        const f = followProblem(cta.text);
        if (f) p.push(`cta.text: ${f}`);
    }
    return p;
}

function pinnedProblems(pinned) {
    if (typeof pinned !== 'string' || !pinned.trim() || pinned.length > MAX_PINNED || /\n/.test(pinned)) return [`pinned is one line of text, ${MAX_PINNED} chars max`];
    const f = followProblem(pinned);
    return f ? [`pinned: ${f}`] : [];
}

// Stable across runs (a caption that changed every run would be re-sent every
// run): the rotation is keyed by the video id.
function rotation(id, n) {
    let h = 0x811c9dc5;
    for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h % n;
}

// A sentence ends at . ? or ! followed by a space: 48.1% stays whole.
const sentences = text => String(text || '').replace(/\s+/g, ' ').trim().split(/(?<=[.?!]["”’)]*)\s+/).filter(Boolean);
const finish = s => (/[.?!]["”’)]?$/.test(s) ? s : `${s}.`);

// Splits a written caption into the statement and a closing question, if it
// has one: that question was written for this video, so it becomes the CTA.
function splitQuestion(text) {
    const parts = sentences(text).map(s => s.trim()).filter(Boolean);
    if (parts.length > 1 && /\?["”’)]?$/.test(parts[parts.length - 1])) {
        return { hook: parts.slice(0, -1).join(' '), question: parts[parts.length - 1] };
    }
    return { hook: parts.join(' '), question: null };
}

function tagLine(tags, sport) {
    const seen = new Set();
    const out = [];
    const add = t => {
        if (!t || !TAG_RE.test(t) || seen.has(t.toLowerCase())) return;
        seen.add(t.toLowerCase());
        out.push(t);
    };
    if (sport && SPORT_TAG[sport]) add('#' + SPORT_TAG[sport]);
    (tags || []).forEach(add);
    return out;
}

function assemble({ hook, cta, via, tags }) {
    return [hook, cta, via, tags.join(' ')].map(s => String(s || '').trim()).filter(Boolean).join('\n');
}

const joinNames = names => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const tagOf = name => (name ? '#' + String(name).replace(/[^A-Za-z0-9]/g, '') : null);

// A data video's caption and pinned line, from its plan (video-plan.cjs):
// plan.caption (the script's), plan.title, plan.postCta (the script's cta), plan.pinned,
// plan.hashtags, plan.sources (names), plan.teamName, plan.rivalName, plan.sport.
function dataCaption(plan) {
    const written = splitQuestion(plan.caption || plan.title);
    const hook = finish(written.hook || String(plan.title));
    let cta;
    if (plan.postCta && plan.postCta.text) cta = plan.postCta.text.trim();
    else if (written.question) cta = written.question;
    else {
        // Without a written CTA, rotate between the two that fit any finding.
        const pool = plan.rivalName ? ['rival', 'save'] : ['save'];
        cta = pool[rotation(plan.id, pool.length)] === 'rival'
            ? `Send this to a ${plan.rivalName} fan.`
            : 'Save this stat for the next argument.';
    }
    const sources = (plan.sources || []).slice(0, 3);
    const via = sources.length ? `via ${joinNames(sources)}` : 'via SportStrata';
    const extra = Array.isArray(plan.hashtags) && plan.hashtags.length ? [...plan.hashtags] : [];
    let tags = tagLine(extra, plan.sport);
    // Fewer than 3 tied tags: add the subject team, the other team, the
    // league's stats tag, then #SportsStats.
    for (const t of [tagOf(plan.teamName), tagOf(plan.rivalName), TOPIC_TAG[plan.sport], '#SportsStats']) {
        if (tags.length >= MIN_TAGS) break;
        tags = tagLine([...tags.slice(1), t], plan.sport);
    }
    tags = tags.slice(0, MAX_TAGS);
    const pinned = plan.pinned ? plan.pinned.trim()
        : sources.length ? `Every number here is from ${joinNames(sources)}. The full story is at the link in bio.`
            : 'Every number here is sourced. The full story is at the link in bio.';
    return { caption: assemble({ hook, cta, via, tags }), pinned };
}

// A clip's hook from its packet title, `Speaker — "quote"`:
// `Speaker: "quote."`
function clipHook(title) {
    const t = String(title || '').trim();
    const m = t.match(/^(.+?)\s+[—–-]\s+["“](.+?)["”]\s*$/);
    if (!m) return finish(t);
    const quote = /[.?!]$/.test(m[2]) ? m[2] : `${m[2]}.`;
    return `${m[1]}: "${quote}"`;
}

// A search phrase has no sentence ending; a hook has one (or ends on a quote).
const isSentence = line => /[.?!]["”’)]?$/.test(line.trim()) || /["”]$/.test(line.trim());

// An interview clip's caption and pinned line, from what the packet (or the
// stored meta) has: its title, its caption.txt, and pinned.txt if present.
// A caption.txt in the old layout (line 1 the search phrase, then the
// question, `via @Source` and the hashtags) is rebuilt; one already on the
// standard comes back unchanged, so this is safe to run again and again.
function clipCaption({ id, title, caption, pinned, sport }) {
    const text = String(caption || '');
    const tags = (text.match(/#[A-Za-z0-9]+/g) || []);
    const viaMatch = text.match(/\bvia\s+@[A-Za-z0-9_.]+/i);
    const via = viaMatch ? viaMatch[0].replace(/^via/i, 'via') : null;
    const lines = text.split('\n')
        .map(l => l.replace(/#[A-Za-z0-9]+/g, '').replace(/\bvia\s+@[A-Za-z0-9_.]+/i, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .filter(l => !/^pinned( comment)?:/i.test(l));
    let hook, cta;
    if (lines.length && isSentence(lines[0])) { hook = lines[0]; cta = lines.slice(1).join(' '); }
    else { hook = clipHook(title); cta = lines.slice(1).join(' '); }
    if (!cta) cta = 'Agree or disagree? Pick a side in the comments.';
    const tagList = tagLine(tags, tags.some(t => /^#(NFL|NBA|MLB|WNBA|CollegeFootball|CollegeBasketball)$/i.test(t)) ? null : sport).slice(0, MAX_TAGS);
    const pinnedLine = String(pinned || '').trim()
        || ((text.match(/^pinned(?: comment)?:\s*(.+)$/im) || [])[1] || '').trim()
        || (via ? `Full video: ${via.replace(/^via\s+/i, '')}.` : 'Agree or disagree? Pick a side.');
    return { caption: assemble({ hook, cta, via, tags: tagList }), pinned: pinnedLine.slice(0, MAX_PINNED) };
}

// Problems with a finished caption, as strings: the checks every video,
// either kind, must pass before it is stored.
function captionProblems(caption) {
    const lines = String(caption || '').split('\n');
    const p = [];
    if (URL_RE.test(caption)) p.push('no links: TikTok holds back posts that carry them');
    if (!isSentence(lines[0] || '')) p.push('line 1 is the hook, a plain-English sentence, not a search phrase (search phrases go in keywords.md)');
    const tagsLine = lines[lines.length - 1] || '';
    const tags = tagsLine.split(/\s+/).filter(Boolean);
    if (!tags.every(t => TAG_RE.test(t)) || tags.length < MIN_TAGS || tags.length > MAX_TAGS) p.push(`the last line is ${MIN_TAGS}-${MAX_TAGS} hashtags`);
    if (!lines.some(l => /^via\s+\S/.test(l))) p.push('a `via` credit line is required');
    const f = followProblem(caption);
    if (f) p.push(f);
    return p;
}

module.exports = {
    CTA_TYPES, MIN_TAGS, MAX_TAGS, MAX_CTA, MAX_PINNED, SPORT_TAG, TOPIC_TAG,
    ctaProblems, pinnedProblems, followProblem, splitQuestion, rotation,
    dataCaption, clipCaption, clipHook, captionProblems, tagLine,
};
