#!/usr/bin/env node
// Video post queue (D-234): one comment per render batch on the week's
// "🎬 Video post queue" issue, so posting a video to TikTok is: tap the
// download link, copy the caption, post, then mark it posted in /admin/videos.
// Same pattern as the stories share queue (D-179/D-200): nothing is posted for
// the owner. The repo is public, so a batch carries only what the site
// already shows publicly: the public video file, its poster, its caption and
// its story.
//
//   node tools/videos/post-queue.cjs <queue.json> > post.md
//
// queue.json is written by render-missing.cjs --queue: the metas it uploaded
// this run, each with `rerender: true` when it replaced an earlier cut.
const fs = require('node:fs');
const core = require('./video-core.cjs');

const SITE = 'https://sportstrata.cc';
const STORY_RE = /^(nfl|ncaaf|nba|ncaab|mlb|wnba)\/(\d{4}-\d{2}-\d{2}-[a-z0-9-]+)$/;
const SPORT = { nfl: 'NFL', ncaaf: 'NCAAF', nba: 'NBA', ncaab: 'NCAAB', mlb: 'MLB', wnba: 'WNBA' };

// Only a video the site serves publicly can be queued: the links below are
// public URLs, and a private or posted one has nothing to post.
const queueable = m => core.isPublic(m) && m.status === 'ready';

// A caption goes in a fenced block so GitHub shows a copy button; a run of
// backticks in it can't close the fence early.
function fence(text) {
    const longest = Math.max(2, ...(String(text).match(/`+/g) || []).map(s => s.length));
    const f = '`'.repeat(longest + 1);
    return `${f}text\n${text}\n${f}`;
}

function entry(m) {
    const [, sport, slug] = STORY_RE.exec(String(m.story || '')) || [];
    const secs = m.durationSec ? ` · ${Math.round(m.durationSec)}s` : '';
    const lines = [
        `### ${m.rerender ? '🔁 New cut: ' : m.recaption ? '✏️ New caption: ' : ''}${core.esc(m.title)}`,
        `${SPORT[m.sport] || ''}${secs}${m.rerender ? ' · replaces the earlier cut; skip it if you already posted that one' : ''}${m.recaption ? ' · same video, better caption: use this one' : ''}`,
        '',
        `<a href="${SITE}/media/${m.id}.mp4?download=1"><img src="${SITE}/media/${m.id}.jpg" alt="" width="135"></a>`,
        '',
        `**[⬇️ Download the video](${SITE}/media/${m.id}.mp4?download=1)**`,
        '',
        'Caption and hashtags (no link: TikTok holds back posts with links):',
        fence(m.caption || m.title),
    ];
    // The first comment, pinned once it's up (caption standard, D-NEXT-a).
    if (m.pinned) lines.push('Pinned comment (post it, then pin it):', fence(m.pinned));
    if (sport) lines.push(`Story: ${SITE}/${sport}/stories/${slug}`);
    return lines.join('\n');
}

function batch(metas) {
    const list = (metas || []).filter(queueable);
    if (!list.length) return '';
    return [
        `**${list.length} video${list.length === 1 ? '' : 's'} ready to post**`,
        '',
        list.map(entry).join('\n\n---\n\n'),
        '',
        `After posting: open [/admin/videos](${SITE}/admin/videos), **Mark posted**, and paste the TikTok link. React 👍 here once this batch is done.`,
    ].join('\n');
}

if (require.main === module) {
    const file = process.argv[2];
    let metas = [];
    try { metas = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* no queue file: nothing rendered */ }
    process.stdout.write(batch(metas));
}

module.exports = { batch, entry, fence, queueable };
