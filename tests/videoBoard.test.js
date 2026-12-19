// Readable pacing and the board beat (Playoff Picture).
// Pacing: every line stays whole on screen for its words at 3 a second plus a
// 1 s hold. Board: rows in one order swap into a second (records into seeds),
// then a cut line splits them. Fixture: the NFC after Thu Dec 17 2026.
// Run: node --test tests/videoBoard.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const vp = require('../tools/videos/video-plan.cjs');
const sound = require('../tools/videos/sound.cjs');
const { samplePlan } = require('../tools/videos/render-story.cjs');

const DIR = path.join(__dirname, 'fixtures', 'videos', 'playoff-nfc');
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');
const script = () => JSON.parse(read('script.json'));
const facts = JSON.parse(read('facts.json'));
const words = s => String(s).replace(/\*/g, '').trim().split(/\s+/).length;

test('a text line holds for its words at 3 a second plus a second', () => {
    for (const n of [4, 8, 12, 16]) {
        const text = Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
        const len = vp.beatLength({ type: 'text', text });
        assert.ok(len >= n / 3 + 1, `${n} words get ${len}s`);
    }
});

test('the hook also leaves time to read the teaser under it', () => {
    const hook = { type: 'hook', text: 'Every NFL team has scored more points than this one.' };
    const bare = vp.beatLength(hook);
    const teased = vp.beatLength(hook, { label: 'points in 5 games' });
    assert.ok(teased - bare > 1.2, `teaser label adds ${teased - bare}s`);
});

test('every committed script still fits in the 30-second limit at the new pace', () => {
    const root = path.join(__dirname, '..');
    for (const sport of fs.readdirSync(path.join(root, 'content', 'videos'))) {
        for (const f of fs.readdirSync(path.join(root, 'content', 'videos', sport))) {
            const slug = f.replace(/\.json$/, '');
            if (!fs.existsSync(path.join(root, 'content', sport, 'stories', `${slug}.md`))) continue;
            const plan = vp.planForStory(sport, slug, root);
            assert.ok(plan.durationSec <= vp.LIMITS.maxSeconds, `${slug} runs ${plan.durationSec}s`);
        }
    }
});

test('the Playoff Picture fixture plans: board timing in order, every team colored', async () => {
    const plan = await samplePlan(DIR);
    const board = plan.beats.find(b => b.type === 'board');
    const T = board.timing;
    assert.ok(T.rowsIn < T.shuffleAt && T.shuffleAt < T.seedAt && T.seedAt < T.cutAt && T.cutAt < T.len);
    assert.ok(Math.abs(board.end - board.start - T.len) < 0.02);
    for (const r of board.rows) assert.match(board.colors[r.team], /^#[0-9a-f]{6}$/i, r.team);
    assert.ok(plan.durationSec <= vp.LIMITS.maxSeconds);
    assert.deepEqual(plan.teaser.display.text, '10-3');
    // The cut and its labels hold long enough to read.
    const after = T.len - T.cutAt - 0.4 - vp.READ.fadeOut;
    assert.ok(after >= (words(board.to) + words(board.cut.above) + words(board.cut.below)) / 3 + 1, `holds ${after}s after the cut`);
});

test('a board record or seed the facts file lacks is refused', () => {
    const s = script();
    s.beats[1].rows[0].record = '14-0';
    const p = vp.checkScript(s, read('story.md'), facts, 'nfl');
    assert.ok(p.some(x => x.startsWith('14')), p.join('; '));
    const s2 = script();
    s2.beats[1].title = 'NFC, if the season ended in Week 19';
    assert.ok(vp.checkScript(s2, read('story.md'), facts, 'nfl').some(x => x.startsWith('19')));
});

test('board shape problems are named', () => {
    const shape = mut => { const s = script(); mut(s.beats[1]); return vp.scriptShapeProblems(s).join('; '); };
    assert.equal(vp.scriptShapeProblems(script()).length, 0);
    assert.match(shape(b => { b.rows[1].seed = 1; }), /seed 1 is used twice/);
    assert.match(shape(b => { b.rows[1].team = 'SF'; }), /listed twice/);
    assert.match(shape(b => { b.rows[0].record = '13 and 1'; }), /record like/);
    assert.match(shape(b => { b.cut.after = 7; }), /cut.after/);
    assert.match(shape(b => { b.cut.below = 'Off to the road again'; }), /cut.below/);
    assert.match(shape(b => { b.rows = b.rows.slice(0, 2); }), /3-8 rows/);
    assert.match(shape(b => { b.rows.forEach(r => { r.hi = true; }); }), /three rows at most/);
    assert.match(shape(b => { delete b.to; }), /to required/);
});

test('the board sounds: a riffle at the swap and a thud on the cut', async () => {
    const plan = await samplePlan(DIR);
    const board = plan.beats.find(b => b.type === 'board');
    const ev = sound.soundEvents(plan);
    const at = kind => ev.filter(e => e.kind === kind).map(e => e.t);
    assert.deepEqual(at('shuffle'), [+(board.start + board.timing.shuffleAt).toFixed(3)]);
    assert.deepEqual(at('thud'), [+(board.start + board.timing.cutAt).toFixed(3)]);
    const wav = sound.soundWav(plan);
    assert.equal(wav.length, 44 + Math.round(plan.durationSec * sound.RATE) * 2);
});

test('the template draws and animates a board', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'tools', 'videos', 'template.html'), 'utf8');
    assert.match(html, /\n  board: function \(b, el\)/);
    assert.match(html, /\n  board: boardAnim,/);
    // Pure function of t: no timers or CSS animation in the board code either.
    const anim = html.slice(html.indexOf('function boardAnim'), html.indexOf('var ANIM'));
    assert.doesNotMatch(anim, /setTimeout|requestAnimationFrame|Date\.now|Math\.random/);
});
