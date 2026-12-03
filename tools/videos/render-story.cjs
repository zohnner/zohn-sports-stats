#!/usr/bin/env node
// Render one published story into a vertical 1080x1920 data video (D-225).
//
//   node tools/videos/render-story.cjs content/nfl/stories/2026-10-13-titans-fewest-points-scored.md [--out dir]
//
// Writes <out>/<id>/video.mp4, poster.jpg and meta.json. Needs ffmpeg on PATH
// and Playwright's Chromium (npm i --no-save playwright && npx playwright install chromium).
// The beats come from content/videos/<sport>/<slug>.json when it exists, else
// from the story (tools/videos/video-plan.cjs). Either way every number on
// screen has passed the story number checker against the story's facts file.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const storyCore = require('../stories/story-core.cjs');
const videoPlan = require('./video-plan.cjs');
const sound = require('./sound.cjs');

const FPS = 30;
const TEMPLATE = path.join(__dirname, 'template.html');

function planFor(file) {
    const abs = path.resolve(file);
    const sport = storyCore.sportFromPath(abs);
    const slug = path.basename(abs, '.md');
    if (!sport || !storyCore.SLUG_RE.test(slug)) throw new Error(`not a story file: ${file}`);
    return videoPlan.planForStory(sport, slug);
}

// Screenshots arrive as full-range JPEG (yuvj420p). Converted to TV range and
// tagged BT.709, or some players show washed-out blacks.
function ffmpegEncoder(outFile, fps, audioFile) {
    const args = [
        '-y', '-loglevel', 'error',
        '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
        '-i', audioFile,
        '-map', '0:v', '-map', '1:a', '-shortest',
        '-vf', 'scale=in_range=pc:out_range=tv,format=yuv420p', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        '-c:v', 'libx264', '-profile:v', 'high', '-crf', '18', '-maxrate', '6M', '-bufsize', '12M', '-preset', 'medium', '-r', String(fps),
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
        '-movflags', '+faststart', outFile,
    ];
    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((resolve, reject) => {
        proc.on('error', reject);
        proc.on('close', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
    });
    return {
        write: buf => new Promise(res => (proc.stdin.write(buf) ? res() : proc.stdin.once('drain', res))),
        end: () => { proc.stdin.end(); return done; },
    };
}

// The poster doubles as the TikTok cover (D-241): the hook, the name, and the
// teaser number once it has landed. Same frame the video holds at that moment.
function coverTime(plan) {
    const hook = plan.beats[0];
    return +Math.min(hook.start + 1.9, hook.end - 0.2).toFixed(2);
}

async function render(file, outRoot, { log = console.log } = {}) {
    const plan = planFor(file);
    const dir = path.join(outRoot, plan.id);
    fs.mkdirSync(dir, { recursive: true });
    let chromium;
    try { ({ chromium } = require('playwright')); } catch (_) {
        throw new Error('playwright is not installed: npm i --no-save playwright && npx playwright install chromium');
    }
    const browser = await chromium.launch();
    try {
        const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
        await page.goto(pathToFileURL(TEMPLATE).href);
        await page.evaluate(p => window.setup(p), plan);
        await page.evaluate(() => document.fonts.ready);
        const frames = Math.round(plan.durationSec * FPS);
        const wav = path.join(dir, 'sound.wav');
        fs.writeFileSync(wav, sound.soundWav(plan));
        const enc = ffmpegEncoder(path.join(dir, 'video.mp4'), FPS, wav);
        for (let f = 0; f < frames; f++) {
            await page.evaluate(t => window.seek(t), f / FPS);
            await enc.write(await page.screenshot({ type: 'jpeg', quality: 95 }));
        }
        await enc.end();
        fs.rmSync(wav, { force: true });
        await page.evaluate(t => window.seek(t), coverTime(plan));
        fs.writeFileSync(path.join(dir, 'poster.jpg'), await page.screenshot({ type: 'jpeg', quality: 85 }));
        log(`rendered ${plan.id}${plan.scripted ? ' (scripted)' : ''}: ${frames} frames, ${plan.durationSec}s`);
    } finally {
        await browser.close();
    }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(videoPlan.planMeta(plan), null, 2) + '\n');
    return { dir, plan };
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const file = args.find(a => !a.startsWith('--'));
    const outIdx = args.indexOf('--out');
    const out = outIdx >= 0 ? args[outIdx + 1] : path.join(__dirname, 'out');
    if (!file) { console.error('usage: render-story.cjs <story.md> [--out dir]'); process.exitCode = 2; }
    else render(file, out).catch(e => { console.error(e.message); process.exitCode = 1; });
}

module.exports = { render, planFor, coverTime };
