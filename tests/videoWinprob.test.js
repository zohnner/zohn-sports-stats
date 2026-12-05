// Postgame win-probability video beat (tools/videos/winprob.cjs): the curve is
// ESPN's own series, joined on playId, and a script whose numbers disagree
// with it never renders. Fixture: KC at BUF, Thanksgiving night 2026 (13-10),
// ESPN event 401873082, trimmed to the fields the beat reads.
// Run: node --test tests/videoWinprob.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const w = require('../tools/videos/winprob.cjs');
const vp = require('../tools/videos/video-plan.cjs');
const sound = require('../tools/videos/sound.cjs');
const { samplePlan } = require('../tools/videos/render-story.cjs');

const DIR = path.join(__dirname, 'fixtures', 'videos', 'winprob-kcbuf');
const summary = JSON.parse(fs.readFileSync(path.join(DIR, 'summary.json'), 'utf8'));
const script = JSON.parse(fs.readFileSync(path.join(DIR, 'script.json'), 'utf8'));
const facts = JSON.parse(fs.readFileSync(path.join(DIR, 'facts.json'), 'utf8'));
const storyText = fs.readFileSync(path.join(DIR, 'story.md'), 'utf8');
const beat = () => JSON.parse(JSON.stringify(script.beats[1]));

test('elapsed counts game seconds from period and clock, overtime at 10 minutes', () => {
    assert.equal(w.elapsed(1, '15:00'), 0);
    assert.equal(w.elapsed(4, '0:26'), 3574);
    assert.equal(w.elapsed(5, '10:00'), 3600);
    assert.equal(w.elapsed(5, '8:00'), 3720);
    assert.equal(w.elapsed(null, '1:00'), null);
});

test('series joins nearly every win-probability point to its play, in time order', () => {
    const pts = w.series(summary);
    assert.ok(pts.length >= summary.winprobability.length - 3);
    for (let i = 1; i < pts.length; i++) assert.ok(pts[i].t >= pts[i - 1].t);
});

test('swings skip administrative plays; the walk-off kick is the biggest', () => {
    const top = w.swings(w.series(summary), { away: 'KC', home: 'BUF' });
    assert.equal(top[0].playId, '4018730823960');
    assert.deepEqual([top[0].team, top[0].from, top[0].to], ['BUF', 61, 100]);
    assert.ok(top.every(s => !/timeout|end period|two-minute/i.test(s.text)));
});

test('the fixture script verifies against the data', () => {
    assert.deepEqual(w.verify(beat(), summary), []);
});

test('planted fault: a wrong percent, clock, final, team or play id refuses to render', () => {
    const cases = [
        b => { b.moments[0].to = 70; },
        b => { b.moments[1].when = 'Q4 6:00'; },
        b => { b.final = '13-10'; },
        b => { b.home = 'KC'; b.away = 'BUF'; },
        b => { b.moments[2].play = '1'; },
        b => { b.moments[0].team = 'BUF'; },
    ];
    for (const edit of cases) {
        const b = beat();
        edit(b);
        assert.ok(w.verify(b, summary).length > 0, JSON.stringify(b.moments[0]));
    }
});

test('planted fault: hydrate throws on a disagreeing script and never draws', async () => {
    const plan = { id: 'x', sport: 'nfl', beats: [{ ...beat(), moments: [{ ...beat().moments[0], from: 10 }] }] };
    await assert.rejects(w.hydrate(plan, { fetchImpl: async () => ({ ok: true, json: async () => summary }) }), /winprob/);
    assert.equal(plan.beats[0].chart, undefined);
});

test('chart keeps every moment and the point before it, in order, thinned to 240', () => {
    const c = w.chartData(beat(), summary);
    assert.ok(c.curve.length <= 242);
    assert.deepEqual(c.moments.map(m => m.n), [1, 2, 3, 4]);
    for (const m of c.moments) assert.equal(m.cp, m.ci - 1);
    assert.equal(c.homeWon, true);
});

test('timeline: moments arrive in order, the final hold ends at the beat length', () => {
    const tl = w.chartData(beat(), summary).timeline;
    assert.equal(tl.total, w.beatSeconds(4));
    for (let i = 1; i < tl.arrive.length; i++) assert.ok(tl.arrive[i] > tl.arrive[i - 1]);
    assert.ok(tl.finalAt > tl.arrive[3] && tl.finalAt < tl.total);
    for (let i = 1; i < tl.keys.length; i++) assert.ok(tl.keys[i].l0 >= tl.keys[i - 1].l0);
});

test('script checks: the fixture passes; clock and percent numbers need facts', () => {
    assert.deepEqual(vp.checkScript(script, storyText, facts, 'nfl'), []);
    const thin = { facts: facts.facts.filter(f => !/_clock_/.test(f.key)) };
    assert.ok(vp.checkScript(script, storyText, thin, 'nfl').some(p => /^48:/.test(p)));
    const noPct = { facts: facts.facts.filter(f => f.key !== 'wp_4018730823848_to') };
    assert.ok(vp.checkScript(script, storyText, noPct, 'nfl').some(p => /^71%:/.test(p)));
});

test('script shape: moments, clock form, gain direction, sport', () => {
    const bad = b => vp.scriptShapeProblems({ beats: [script.beats[0], b] });
    assert.ok(bad({ ...beat(), moments: [] }).length);
    assert.ok(bad({ ...beat(), moments: [{ ...beat().moments[0], when: '5:48' }] }).length);
    assert.ok(bad({ ...beat(), moments: [{ ...beat().moments[0], from: 61, to: 44 }] }).length);
    assert.ok(bad({ ...beat(), final: '10 to 13' }).length);
    assert.ok(vp.checkScript(script, storyText, facts, 'nba').some(p => /nfl\/ncaaf only/.test(p)));
});

test('plan: teaser reads winner first; pair colors read apart', async () => {
    const plan = await samplePlan(DIR);
    assert.equal(plan.teaser.display.text, '13-10');
    assert.equal(plan.teaser.label, 'BUF over KC, final');
    const c = plan.beats[1].colors;
    assert.ok(vp.labDist(c.away.color, c.home.color) >= 0.16);
    assert.ok(plan.durationSec <= vp.LIMITS.maxSeconds);
    assert.ok(plan.beats[1].chart.curve.length > 100);
});

test('every NFL matchup gets two readable, distinct colors', () => {
    const abbrs = Object.keys(vp.teamColors('nfl'));
    for (const a of abbrs) for (const h of abbrs) {
        if (a === h) continue;
        const c = vp.matchupColors('nfl', a, h);
        assert.ok(vp.contrast(c.away.color, '#070b16') >= 4 && vp.contrast(c.home.color, '#070b16') >= 4, `${a}@${h}`);
        assert.ok(vp.labDist(c.away.color, c.home.color) >= 0.16 || c.away.color === '#c3cddc', `${a}@${h}`);
    }
});

test('sound: a riser into each swing, a hit on it, a chord on the final', async () => {
    const plan = await samplePlan(DIR);
    const ev = sound.soundEvents(plan);
    assert.equal(ev.filter(e => e.kind === 'riser').length, 4);
    assert.equal(ev.filter(e => e.kind === 'chord').length, 1);
    assert.ok(sound.soundWav(plan).length > 44);
});
