// ============================================================
// The caption standard (D-NEXT, tools/videos/captions.cjs): hook line in
// plain English, one CTA, a `via` credit, 3-5 tied hashtags, and a
// pinned-comment line, for data videos and interview clips alike. The old
// clip layout (line 1 a search phrase) is rebuilt; unposted videos are
// recaptioned in place, posted ones never.
// Run: node --test tests/videoCaptionStandard.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../tools/videos/captions.cjs');
const R = require('../tools/videos/render-missing.cjs');
const Q = require('../tools/videos/post-queue.cjs');
const core = require('../tools/videos/video-core.cjs');

const plan = o => ({ id: 'nba-2026-12-02-x', sport: 'nba', title: 'Title.', teamName: 'Milwaukee Bucks', rivalName: '', hashtags: ['#MilwaukeeBucks', '#SanAntonioSpurs'], sources: ['ESPN'], caption: null, postCta: null, pinned: null, ...o });

test('data video: hook, CTA, via, tags, in that order, plus a pinned line', () => {
    const out = C.dataCaption(plan({ caption: 'The 4-18 Milwaukee Bucks scored 132 on the Spurs.', postCta: { type: 'side', text: 'Fluke or turning point? Pick a side.' } }));
    assert.equal(out.caption, 'The 4-18 Milwaukee Bucks scored 132 on the Spurs.\nFluke or turning point? Pick a side.\nvia ESPN\n#NBA #MilwaukeeBucks #SanAntonioSpurs');
    assert.equal(out.pinned, 'Every number here is from ESPN. The full story is at the link in bio.');
    assert.deepEqual(C.captionProblems(out.caption), []);
});

test('one CTA: a closing question becomes it; a script cta replaces the question', () => {
    const q = C.dataCaption(plan({ caption: 'The Bucks scored 132. Is it real?' }));
    assert.equal(q.caption.split('\n')[0], 'The Bucks scored 132.');
    assert.equal(q.caption.split('\n')[1], 'Is it real?');
    const s = C.dataCaption(plan({ caption: 'The Bucks scored 132. Is it real?', postCta: { type: 'save', text: 'Save this stat.' } }));
    assert.equal(s.caption.split('\n').slice(0, 2).join('|'), 'The Bucks scored 132.|Save this stat.', 'the question is dropped, not doubled');
});

test('no written CTA: a stable rotation, the same caption every run', () => {
    const a = C.dataCaption(plan({ rivalName: 'San Antonio Spurs' }));
    assert.deepEqual(C.dataCaption(plan({ rivalName: 'San Antonio Spurs' })), a, 'keyed by id, so pickRecaption never churns');
    const seen = new Set();
    for (let i = 0; i < 40; i++) seen.add(C.dataCaption(plan({ id: `nba-2026-12-02-x${i}`, rivalName: 'San Antonio Spurs' })).caption.split('\n')[1]);
    assert.deepEqual([...seen].sort(), ['Save this stat for the next argument.', 'Send this to a San Antonio Spurs fan.']);
});

test('tags: 3 at least, padded with the team, then the league stats tag; 5 at most', () => {
    const tags = o => C.dataCaption(plan(o)).caption.split('\n').pop().split(' ');
    assert.deepEqual(tags({ hashtags: null }), ['#NBA', '#MilwaukeeBucks', '#NBAStats']);
    assert.deepEqual(tags({ hashtags: null, teamName: '', sport: 'nfl' }), ['#NFL', '#NFLStats', '#SportsStats']);
    assert.equal(tags({ hashtags: ['#AaaA', '#BbbB', '#CccC', '#DddD'] }).length, 5);
});

test('decimals stay whole when the caption is split into sentences', () => {
    const out = C.dataCaption(plan({ caption: 'Curry made 48.1% of them. Who is next?' }));
    assert.equal(out.caption.split('\n')[0], 'Curry made 48.1% of them.');
});

test('planted fault: a search phrase on line 1 and a bare follow ask are refused', () => {
    assert.match(C.captionProblems('Sean Payton bison at every meal Broncos press conference\nWould you?\nvia @Broncos\n#NFL #Broncos #SeanPayton').join(), /not a search phrase/);
    assert.match(C.captionProblems('A hook.\nFollow for more!\nvia ESPN\n#NFL #Broncos #SeanPayton').join(), /payoff/);
    assert.equal(C.followProblem('Follow for the Week 18 result.'), null);
    assert.match(C.ctaProblems({ type: 'shout', text: 'x' }).join(), /side\/predict\/rank\/rival\/save/);
    assert.match(C.pinnedProblems('x'.repeat(151)).join(), /150/);
});

const LEGACY = 'Sean Payton bison at every meal Alex Singleton Broncos press conference\nWould you eat bison at every meal?\nvia @Broncos #Broncos #SeanPayton #NFL';
const TITLE = 'Sean Payton — "We have bison at every meal"';

test('clip: the old layout is rebuilt, the search phrase dropped, and it is stable', () => {
    const out = C.clipCaption({ title: TITLE, caption: LEGACY, sport: 'nfl' });
    assert.equal(out.caption, 'Sean Payton: "We have bison at every meal."\nWould you eat bison at every meal?\nvia @Broncos\n#Broncos #SeanPayton #NFL');
    assert.equal(out.pinned, 'Full video: @Broncos.');
    assert.deepEqual(C.clipCaption({ title: TITLE, caption: out.caption, pinned: out.pinned, sport: 'nfl' }), out, 'running it again changes nothing');
    assert.deepEqual(C.captionProblems(out.caption), []);
});

test('clip: a packet on the standard keeps its own hook and pinned line', () => {
    const own = 'Sean Payton says the Broncos serve bison at breakfast, lunch and dinner.\nPredict it: how long until the bison run out?\nvia @Broncos\n#Broncos #SeanPayton #NFL';
    const out = C.clipCaption({ title: TITLE, caption: own, pinned: 'Singleton made his first Pro Bowl at 33.\n', sport: 'nfl' });
    assert.equal(out.caption, own);
    assert.equal(out.pinned, 'Singleton made his first Pro Bowl at 33.');
    assert.equal(C.clipCaption({ title: TITLE, caption: own + '\nPinned comment: Whose diet is next?' }).pinned, 'Whose diet is next?');
});

test('pickClipRecaption: unposted clips only; posted, archived and data videos untouched', () => {
    const videos = [
        { id: 'clip-2026-12-20-a', kind: 'clip', status: 'ready', title: TITLE, caption: LEGACY },
        { id: 'clip-2026-12-20-b', kind: 'clip', status: 'posted', title: TITLE, caption: LEGACY },
        { id: 'clip-2026-12-20-c', kind: 'clip', status: 'archived', title: TITLE, caption: LEGACY },
        { id: 'nba-2026-12-02-x', kind: 'data', status: 'ready', title: 'T', caption: 'old' },
    ];
    const out = R.pickClipRecaption(videos, v => C.clipCaption(v));
    assert.deepEqual(out.map(r => r.video.id), ['clip-2026-12-20-a']);
    const done = { ...videos[0], caption: out[0].caption, pinned: out[0].pinned };
    assert.deepEqual(R.pickClipRecaption([done], v => C.clipCaption(v)), [], 'a recaptioned clip is not sent again');
});

test('pickRecaption: a new pinned line alone is a change; posted videos never', () => {
    const stories = [{ id: 'a' }, { id: 'b' }];
    const videos = [{ id: 'a', status: 'ready', caption: 'C', pinned: 'old' }, { id: 'b', status: 'posted', caption: 'old' }];
    const out = R.pickRecaption(stories, videos, () => ({ caption: 'C', pinned: 'new' }));
    assert.deepEqual(out.map(r => [r.video.id, r.caption, r.pinned]), [['a', 'C', 'new']]);
});

test('the dry run shows each caption before and after', () => {
    const line = R.recaptionPreview({ video: { id: 'clip-2026-12-20-a', kind: 'clip', date: '2026-12-20', caption: LEGACY }, caption: 'New.\nvia @Broncos', pinned: 'P' });
    assert.match(line, /would recaption clip-2026-12-20-a \(clip, 2026-12-20\)\n  before:\n    Sean Payton bison/);
    assert.match(line, /  after:\n    New\.\n    via @Broncos\n  pinned after: P/);
});

test('the studio stores one pinned line, and the post queue shows it', () => {
    const base = { id: 'nba-2026-12-02-x', kind: 'data', visibility: 'public', status: 'ready', title: 'T', sport: 'nba', date: '2026-12-02', story: 'nba/2026-12-02-x' };
    assert.deepEqual(core.validateMeta({ ...base, pinned: 'One line.' }), []);
    assert.match(core.validateMeta({ ...base, pinned: 'two\nlines' }).join(), /pinned/);
    assert.equal(core.pickEditable({ pinned: 'P' }).pinned, 'P');
    const body = Q.batch([{ ...base, caption: 'C', pinned: 'Pin me.' }]);
    assert.match(body, /Pinned comment \(post it, then pin it\):\n```text\nPin me\.\n```/);
});
