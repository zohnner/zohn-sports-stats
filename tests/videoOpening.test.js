// D-241: the TikTok-facing parts of a data video. Frame 0 is a finished frame
// (hook and name on screen), the end card is a short loop-back, the poster is
// the cover, and the sound track is synthesized from the plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const videoPlan = require('../tools/videos/video-plan.cjs');
const sound = require('../tools/videos/sound.cjs');
const { coverTime } = require('../tools/videos/render-story.cjs');
const { publishedStories } = require('../tools/videos/render-missing.cjs');

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const lebron = 'nba/2026-11-26-lebron-first-triple-double-76ers';
const files = id => {
    const [sport, slug] = id.split('/');
    return { sport, slug, storyText: read(`content/${sport}/stories/${slug}.md`), factsDoc: JSON.parse(read(`content/${sport}/stories/${slug}.facts.json`)), script: JSON.parse(read(`content/videos/${sport}/${slug}.json`)) };
};

test('the end card is a loop-back under a second, and the CTA time goes to the last data beat', () => {
    const f = files(lebron);
    const plan = videoPlan.buildPlan(f);
    const outro = plan.beats[plan.beats.length - 1], last = plan.beats[plan.beats.length - 2];
    assert.equal(outro.type, 'outro');
    assert.ok(outro.end - outro.start < 1, `outro runs ${outro.end - outro.start}s`);
    const plain = videoPlan.beatLength(last);
    assert.ok(Math.abs(last.end - last.start - plain - videoPlan.CTA_SEC) < 0.02, 'the last data beat holds the CTA');
    assert.equal(plan.cta, 'Link in bio');
});

test('the hook teases the first data beat\'s number, whatever its type', () => {
    const dv = videoPlan.displayValue;
    assert.equal(videoPlan.teaserFor([{ type: 'hook' }, { type: 'stat', display: dv('25'), label: 'points' }]).display.text, '25');
    assert.deepEqual(videoPlan.teaserFor([{ type: 'rank', rank: 3, of: 30, label: 'x' }]), { display: dv('#3'), label: 'of 30' });
    assert.equal(videoPlan.teaserFor([{ type: 'bars', rows: [{ label: 'NFL', display: '1.52' }, { label: 'MLB', display: '1.95', hi: true }] }]).label, 'MLB');
    assert.equal(videoPlan.teaserFor([{ type: 'columns', points: [{ label: 'A', value: 1 }, { label: 'B', value: 9 }], hi: 1 }]).display.text, '9');
    assert.equal(videoPlan.teaserFor([{ type: 'hook' }, { type: 'text' }]), null);
    for (const s of publishedStories(ROOT)) {
        const plan = videoPlan.planForStory(s.sport, s.slug, ROOT);
        const shown = plan.beats.flatMap(b => [b.value, b.display && b.display.text, ...(b.rows || []).map(r => r.display), ...(b.points || []).map(p => String(p.value)), b.rank && `#${b.rank}`]);
        if (plan.teaser) assert.ok(shown.includes(plan.teaser.display.text), `${s.id}: teaser ${plan.teaser.display.text} is not a number the video shows`);
    }
});

test('a script may name its subject for the first frame; the name is length-capped and number-checked', () => {
    const f = files(lebron);
    assert.equal(videoPlan.buildPlan({ ...f, script: { ...f.script, name: 'LeBron James' } }).name, 'LeBron James');
    assert.equal(videoPlan.buildPlan(f).name, 'Philadelphia 76ers', 'falls back to the team name');
    assert.match(videoPlan.scriptShapeProblems({ ...f.script, name: 'x'.repeat(30) }).join(' '), /name must be/);
    assert.match(videoPlan.checkScript({ ...f.script, name: 'LeBron 99' }, f.storyText, f.factsDoc, f.sport).join(' '), /99/);
});

test('frame 0 is a finished frame and the progress bar TikTok covers is gone', () => {
    const tpl = read('tools/videos/template.html');
    assert.doesNotMatch(tpl, /id="progress"/);
    assert.match(tpl, /var inn = k === 0 \? 1 :/, 'the hook does not fade in');
    assert.doesNotMatch(tpl, /#brand'\)\.style\.opacity = ease/, 'the brand is on screen at frame 0');
    for (const [sel, top] of [...tpl.matchAll(/#(brand|eyebrow)\{[^}]*top:(\d+)px/g)].map(m => [m[1], +m[2]])) assert.ok(top >= 280, `#${sel} at ${top}px sits under TikTok's tabs`);
});

test('the cover is a hook frame after the teaser lands', () => {
    const plan = videoPlan.buildPlan(files(lebron));
    const t = coverTime(plan);
    assert.ok(t > 1.75 && t < plan.beats[0].end, `cover at ${t}s`);
});

test('the sound track: one whoosh per beat change, ticks while numbers count, a valid WAV the length of the video', () => {
    const plan = videoPlan.buildPlan(files(lebron));
    const ev = sound.soundEvents(plan);
    assert.equal(ev.filter(e => e.kind === 'whoosh').length, plan.beats.length - 1);
    assert.ok(ev.filter(e => e.kind === 'tick').length >= 20, 'teaser and stat both count up');
    assert.ok(ev.every(e => e.t >= 0 && e.t < plan.durationSec));
    const wav = sound.soundWav(plan);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), sound.RATE);
    assert.equal(wav.length, 44 + Math.round(plan.durationSec * sound.RATE) * 2);
    assert.ok(wav.equals(sound.soundWav(plan)), 'same plan, same sound');
    let peak = 0;
    for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
    assert.ok(peak > 3000 && peak < 32000, `peak ${peak}`);
});
