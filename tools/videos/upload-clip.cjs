#!/usr/bin/env node
// Upload a QA-passed interview clip from the sportstrata-clips packet loop to
// the video studio, dashboard-only (D-246).
//
//   ADMIN_KEY=... node tools/videos/upload-clip.cjs <packet dir> [--mark] [--dry-run] [--site URL]
//
// The packet folder (packets/<packet-id>/ in zohnner/sportstrata-clips) holds
// packet.md, final.mp4, caption.txt and optionally poster.jpg and pinned.txt
// (the pinned-comment line). The caption is stored on the caption standard
// (captions.cjs, D-NEXT-a): one in the old layout, search phrase first, is
// rebuilt on the way up, so the search phrase stays in keywords.md only. Nothing uploads
// until packet.md carries Muse's `QA: PASS` line. The clip is stored private
// and isPublic refuses it, so it shows in /admin/videos and nowhere on the site.
// --mark appends a `STUDIO:` receipt to packet.md, which tells Muse the clip
// is in the studio and the packet can be pruned.
const fs = require('node:fs');
const path = require('node:path');
const core = require('./video-core.cjs');
const captions = require('./captions.cjs');
const { client, siteArg, storeVerified } = require('./upload.cjs');

const PACKET_ID_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const QA_PASS_RE = /^QA:\s*PASS\b/m;
// The first H1. `# Packet: ` is the documented form; a bare `# <speaker> — "<quote>"`
// blocked two uploads on 2026-12-06, so it is accepted too.
const TITLE_RE = /^#(?!#)\s*(?:Packet:\s*)?(.+?)\s*$/m;
const SPORT_RE = /^SPORT:\s*([a-z]+)\s*$/m;

// Pure: the studio meta for a packet, or the reasons it can't go up yet.
function clipMeta({ packetId, packetMd, caption, pinned }) {
    const problems = [];
    if (!PACKET_ID_RE.test(packetId)) problems.push(`packet id "${packetId}" must be YYYY-MM-DD-<slug>`);
    if (!QA_PASS_RE.test(packetMd)) problems.push('packet.md has no `QA: PASS` line yet: clips upload only after Muse\'s QA passes');
    const title = (packetMd.match(TITLE_RE) || [])[1];
    if (!title) problems.push('packet.md has no `# Packet: <speaker> — "<quote>"` title line');
    const text = String(caption || '').trim();
    if (!text) problems.push('caption.txt is missing or empty');
    if (problems.length) return { problems };
    const sport = (packetMd.match(SPORT_RE) || [])[1];
    const post = captions.clipCaption({ title, caption: text, pinned, sport });
    const meta = {
        id: `clip-${packetId}`.slice(0, 97),
        kind: 'clip', visibility: 'private', status: 'ready',
        title: title.slice(0, 140), caption: post.caption.slice(0, 2200), pinned: post.pinned,
        date: packetId.slice(0, 10), notes: `sportstrata-clips packet ${packetId}`,
    };
    if (sport && core.SPORTS.includes(sport)) meta.sport = sport;
    const errs = core.validateMeta(meta);
    return errs.length ? { problems: errs } : { meta, problems: [] };
}

// A clip the owner already posted or archived is never replaced: TikTok has it,
// or he chose to drop it. A still-ready one is replaced (a re-QA'd final).
function existingBlocks(existing) {
    if (!existing) return null;
    if (existing.status === 'posted') return `${existing.id} is already posted; not replaced`;
    if (existing.status === 'archived') return `${existing.id} was archived; not replaced`;
    return null;
}

const receiptLine = (id, at) => `STUDIO: uploaded ${id} ${at} (dashboard only)`;

async function uploadClip(dir, api, { mark = false, dry = false, log = console.log, now = () => new Date().toISOString(), wait } = {}) {
    const packetId = path.basename(path.resolve(dir));
    const mdFile = path.join(dir, 'packet.md');
    const read = f => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : '');
    const packetMd = read('packet.md');
    const { meta, problems } = clipMeta({ packetId, packetMd, caption: read('caption.txt'), pinned: read('pinned.txt') });
    if (problems.length) throw new Error(`${packetId}: ${problems.join('; ')}`);
    const finalFile = path.join(dir, 'final.mp4');
    if (!fs.existsSync(finalFile)) throw new Error(`${packetId}: final.mp4 is missing`);
    const video = fs.readFileSync(finalFile);
    if (video.length > core.MAX_BYTES) throw new Error(`${packetId}: final.mp4 is ${(video.length / 1048576).toFixed(1)} MB, over the ${core.MAX_BYTES / 1048576} MB limit`);

    const existing = (await api.list()).find(v => v.id === meta.id) || null;
    const blocked = existingBlocks(existing);
    if (blocked) { log(blocked); return { meta: existing, skipped: true }; }
    if (existing && existing.notes) meta.notes = existing.notes;
    if (dry) { log(`would upload ${meta.id} (clip, private, ${(video.length / 1048576).toFixed(1)} MB)`); return { meta, dry: true }; }

    await api.putMeta(meta);
    const poster = path.join(dir, 'poster.jpg');
    await storeVerified(api, meta.id, { video, poster: fs.existsSync(poster) ? fs.readFileSync(poster) : null }, { log, ...(wait && { wait }) });
    log(`uploaded ${meta.id} (clip, private, ${(video.length / 1048576).toFixed(1)} MB)`);
    if (mark) fs.appendFileSync(mdFile, `${packetMd.endsWith('\n') ? '' : '\n'}\n${receiptLine(meta.id, now())}\n`);
    return { meta };
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const site = siteArg(args);
    const dir = args.find(a => !a.startsWith('--') && a !== site);
    const key = process.env.ADMIN_KEY;
    if (!dir || !key) { console.error('usage: ADMIN_KEY=... upload-clip.cjs <packet dir> [--mark] [--dry-run] [--site URL]'); process.exitCode = 2; }
    else uploadClip(dir, client(site, key), { mark: args.includes('--mark'), dry: args.includes('--dry-run') })
        .catch(e => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { clipMeta, existingBlocks, uploadClip, receiptLine, QA_PASS_RE };
