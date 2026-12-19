// Light Trails: every scoring play of one player drawn as a streak on one
// field, each landing on a beat of a fixed tempo, shortest first and the
// longest last, on the drop. Fixture: Jahmyr Gibbs's 19 touchdowns from
// scrimmage, 2026 regular season through Week 15 (nflverse play-by-play).
// Run: node --test tests/videoTrails.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const vp = require('../tools/videos/video-plan.cjs');
const sound = require('../tools/videos/sound.cjs');
const { samplePlan } = require('../tools/videos/render-story.cjs');

const DIR = path.join(__dirname, 'fixtures', 'videos', 'trails-gibbs');
const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');
const script = () => JSON.parse(read('script.json'));
const facts = JSON.parse(read('facts.json'));
const trailsOf = s => s.beats.find(b => b.type === 'trails');

test('the Gibbs fixture plans inside the length limit', async () => {
    const plan = await samplePlan(DIR);
    const b = plan.beats.find(x => x.type === 'trails');
    assert.equal(b.plays.length, 19);
    assert.ok(plan.durationSec <= vp.LIMITS.maxSeconds, `runs ${plan.durationSec}s`);
    assert.ok(Math.abs(b.end - b.start - b.timing.len) < 0.02);
    assert.equal(plan.teaser.display.text, '19');
    assert.equal(plan.teaser.label, 'touchdowns');
});

test('streaks land on the beat grid, no faster than one every half second', () => {
    for (const bpm of [80, 100, 120, 128, 150, 160]) {
        const b = { ...trailsOf(script()), bpm };
        const T = vp.trailsTiming(b);
        const beat = 60 / bpm;
        assert.ok(T.step >= vp.TRAILS.minStep - 1e-9, `${bpm} BPM steps ${T.step}s`);
        for (const at of T.lands) {
            const k = at / beat;
            assert.ok(Math.abs(k - Math.round(k)) < 0.02, `${bpm} BPM: ${at}s is off the grid`);
        }
        assert.ok(T.lands[0] - T.draw >= vp.TRAILS.intro - 1e-9, 'the first streak starts after the field is in');
        assert.equal(T.drop, T.lands[T.lands.length - 1]);
        assert.ok(T.len - T.readAt - vp.READ.fadeOut >= vp.TRAILS.hold - 1e-9, 'the finished field holds');
    }
});

test('the longest play lands last, on the drop', () => {
    const b = trailsOf(script());
    const order = vp.trailsOrder(b);
    const yards = order.map(i => b.plays[i].yards);
    assert.deepEqual(yards, [...yards].sort((x, y) => x - y));
    assert.equal(yards[yards.length - 1], 70);
    assert.equal(new Set(order).size, b.plays.length);
});

test('the sound sheet puts the drop where the longest lands, in video time', async () => {
    const plan = await samplePlan(DIR);
    const b = plan.beats.find(x => x.type === 'trails');
    assert.equal(plan.soundSheet.bpm, 120);
    assert.equal(plan.soundSheet.hits, 19);
    assert.ok(Math.abs(plan.soundSheet.dropSec - (b.start + b.timing.drop)) < 0.01);
    const text = vp.soundSheetText(plan.soundSheet);
    assert.match(text, /120 BPM/);
    assert.match(text, new RegExp(plan.soundSheet.dropSec.toFixed(2)));
    // The studio's own track hits on the drop too, so the two agree.
    const drop = sound.soundEvents(plan).filter(e => e.kind === 'chord').map(e => e.t);
    assert.ok(drop.some(t => Math.abs(t - plan.soundSheet.dropSec) < 0.01));
});

test('every number the beat shows, each play\'s yards included, must be in the facts file', () => {
    const story = read('story.md');
    assert.deepEqual(vp.checkScript(script(), story, facts, 'nfl'), []);
    const bad = script();
    trailsOf(bad).plays[0].yards = 42;
    const problems = vp.checkScript(bad, story, facts, 'nfl');
    assert.ok(problems.some(p => p.startsWith('42')), problems.join('; '));
});

test('a malformed trails beat is refused with a reason', () => {
    const cases = [
        [b => { b.plays = b.plays.slice(0, 2); }, /3-24 plays/],
        [b => { b.plays[0].side = 'center'; }, /side is left\/middle\/right/],
        [b => { b.plays[0].kind = 'fumble'; }, /kind is run\/catch\/pass/],
        [b => { b.plays[0].yards = 0; }, /yards is the whole yards/],
        [b => { b.bpm = 200; }, /bpm is a whole tempo/],
        [b => { b.title = ''; }, /title required/],
    ];
    for (const [edit, re] of cases) {
        const s = script();
        edit(trailsOf(s));
        const p = vp.scriptShapeProblems(s);
        assert.ok(p.some(x => re.test(x)), `${re}: ${p.join('; ')}`);
    }
});

test('the template draws a trails beat and the renderer writes the sound sheet', () => {
    const tpl = fs.readFileSync(path.join(__dirname, '..', 'tools', 'videos', 'template.html'), 'utf8');
    assert.match(tpl, /trails: function \(b, el\)/);
    assert.match(tpl, /trails: trailsAnim/);
    assert.match(tpl, /Paths drawn\./);
    const render = fs.readFileSync(path.join(__dirname, '..', 'tools', 'videos', 'render-story.cjs'), 'utf8');
    assert.match(render, /sound\.txt/);
});
