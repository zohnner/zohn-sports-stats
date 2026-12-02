#!/usr/bin/env node
// Cut a vertical footage clip from a source video you have on disk (D-225).
//
//   node tools/videos/cut-clip.cjs <source.mp4> --start 1:12 --end 1:40 --title "Rodgers on the Steelers' offense" \
//        [--caption "..."] [--sport nfl] [--source-url https://...] [--upload]
//
// Output: tools/videos/out/clip-<date>-<slug>/video.mp4 + poster.jpg + meta.json,
// 1080x1920: the source fitted in the middle over a blurred fill of itself,
// the title burned in at the top. Always kind "footage", visibility "private":
// the site never serves it, the owner downloads it from /admin/videos.
// --upload sends it to the studio (needs ADMIN_KEY).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const core = require('./video-core.cjs');

const FONT = path.join(__dirname, '..', '..', 'assets', 'fonts', 'Inter-Bold.ttf');

function seconds(ts) {
    const parts = String(ts).split(':').map(Number);
    if (!parts.length || parts.some(n => !Number.isFinite(n) || n < 0)) throw new Error(`bad time "${ts}" (use 75, 1:15 or 0:01:15)`);
    return parts.reduce((acc, n) => acc * 60 + n, 0);
}

// drawtext has no wrapping; break the title into lines of about `width` chars.
function wrap(text, width = 26, maxLines = 3) {
    const lines = [];
    let cur = '';
    for (const w of String(text).trim().split(/\s+/)) {
        if (cur && (cur + ' ' + w).length > width) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, '') + '…'; }
    return lines.join('\n');
}

function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'clip';
}

function filterGraph(titleFile) {
    const tf = titleFile.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    const ff = FONT.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    return [
        '[0:v]split=2[a][b]',
        '[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2,eq=brightness=-0.18[bg]',
        '[b]scale=1080:1920:force_original_aspect_ratio=decrease[fg]',
        `[bg][fg]overlay=(W-w)/2:(H-h)/2,drawtext=fontfile='${ff}':textfile='${tf}':fontsize=62:line_spacing=14:fontcolor=white:` +
        'box=1:boxcolor=0x070b16@0.86:boxborderw=28:x=(w-text_w)/2:y=200,format=yuv420p[v]',
    ].join(';');
}

function cut(source, opts) {
    const start = seconds(opts.start);
    const end = seconds(opts.end);
    if (end <= start) throw new Error('--end must be after --start');
    if (end - start > 180) throw new Error('clips are capped at 3 minutes');
    if (!opts.title) throw new Error('--title is required');
    const date = new Date().toISOString().slice(0, 10);
    const id = `clip-${date}-${slugify(opts.title)}`;
    const meta = {
        id, kind: 'footage', visibility: 'private', status: 'ready',
        title: opts.title, caption: opts.caption || opts.title, date,
        ...(opts.sport && { sport: opts.sport }),
        ...(opts.sourceUrl && { sourceUrl: opts.sourceUrl }),
        durationSec: +(end - start).toFixed(2), width: 1080, height: 1920,
    };
    const errs = core.validateMeta(meta);
    if (errs.length) throw new Error(errs.join('; '));
    const dir = path.join(opts.out || path.join(__dirname, 'out'), id);
    fs.mkdirSync(dir, { recursive: true });
    const titleFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-clip-')), 'title.txt');
    fs.writeFileSync(titleFile, wrap(opts.title));
    const run = args => {
        const r = spawnSync('ffmpeg', args, { stdio: 'inherit' });
        if (r.error) throw new Error(`ffmpeg not found: ${r.error.message}`);
        if (r.status !== 0) throw new Error(`ffmpeg exited ${r.status}`);
    };
    const video = path.join(dir, 'video.mp4');
    run(['-y', '-loglevel', 'error', '-ss', String(start), '-to', String(end), '-i', source,
        '-filter_complex', filterGraph(titleFile), '-map', '[v]', '-map', '0:a?',
        '-c:v', 'libx264', '-profile:v', 'high', '-crf', '19', '-preset', 'medium', '-r', '30',
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', video]);
    run(['-y', '-loglevel', 'error', '-ss', String(Math.min(1, (end - start) / 2)), '-i', video, '-frames:v', '1', '-q:v', '3', path.join(dir, 'poster.jpg')]);
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
    return { dir, meta };
}

function parseArgs(argv) {
    const o = {};
    const rest = [];
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--upload') o.upload = true;
        else if (a.startsWith('--')) o[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv[++i];
        else rest.push(a);
    }
    return { source: rest[0], opts: o };
}

if (require.main === module) {
    const { source, opts } = parseArgs(process.argv.slice(2));
    (async () => {
        if (!source || !fs.existsSync(source)) throw new Error('usage: cut-clip.cjs <source.mp4> --start T --end T --title "..." [--upload]');
        const { dir, meta } = cut(source, opts);
        console.log(`cut ${meta.id} -> ${dir}`);
        if (opts.upload) {
            if (!process.env.ADMIN_KEY) throw new Error('ADMIN_KEY is not set');
            const { client, uploadDir, DEFAULT_SITE } = require('./upload.cjs');
            await uploadDir(dir, client(opts.site || process.env.SITE_URL || DEFAULT_SITE, process.env.ADMIN_KEY));
        }
    })().catch(e => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { seconds, wrap, slugify, filterGraph, cut, parseArgs };
