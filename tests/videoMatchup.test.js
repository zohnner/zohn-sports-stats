// Pregame matchup video beat (tools/videos/matchup.cjs): records, splits,
// last 5, per-game averages and ESPN's Matchup Predictor, every one checked
// against ESPN's pregame summary at render; a game that has started is
// skipped, never failed. Fixture: HOU at PIT, Sunday night Week 14 2026,
// ESPN event 401873107, trimmed to the fields the beat reads.
// Run: node --test tests/videoMatchup.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const m = require('../tools/videos/matchup.cjs');
const vp = require('../tools/videos/video-plan.cjs');
const sound = require('../tools/videos/sound.cjs');
const { samplePlan } = require('../tools/videos/render-story.cjs');

const DIR = path.join(__dirname, 'fixtures', 'videos', 'matchup-houpit');
const summary = JSON.parse(fs.readFileSync(path.join(DIR, 'summary.json'), 'utf8'));
const script = JSON.parse(fs.readFileSync(path.join(DIR, 'script.json'), 'utf8'));
const facts = JSON.parse(fs.readFileSync(path.join(DIR, 'facts.json'), 'utf8'));
const storyText = fs.readFileSync(path.join(DIR, 'story.md'), 'utf8');
const beat = () => JSON.parse(JSON.stringify(script.beats[1]));
const fetchOf = s => async () => ({ ok: true, json: async () => s });

test('data reads records, the right split per side, last 5 oldest first, and the predictor by team id', () => {
    const d = m.data(summary);
    assert.deepEqual([d.away.abbr, d.away.record, d.away.split, d.away.form], ['HOU', '5-6', '3-2', 'LWLWW']);
    assert.deepEqual([d.home.abbr, d.home.record, d.home.split, d.home.form], ['PIT', '7-4', '5-0', 'WWLLW']);
    assert.equal(d.home.stats.totalPointsPerGame, '21.9');
    assert.deepEqual(d.predictor, { away: '46.9', home: '52.8' });
});

test('the fixture script verifies against the data', () => {
    assert.deepEqual(m.verify(beat(), summary), []);
});

test('planted fault: a wrong record, split, form, stat or projection refuses to render', () => {
    const cases = [
        b => { b.records.home = '8-3'; },
        b => { b.splits.away = '2-3'; },
        b => { b.form.home = 'WWWLW'; },
        b => { b.rows[0].away = '24.9'; },
        b => { b.predictor.home = '60.1'; },
        b => { b.away = 'PIT'; b.home = 'HOU'; },
    ];
    for (const edit of cases) {
        const b = beat();
        edit(b);
        assert.ok(m.verify(b, summary).length > 0, JSON.stringify(b));
    }
});

test('the projection may drift by up to 2 points between writing and render', () => {
    const b = beat();
    b.predictor.home = '54.3';
    assert.deepEqual(m.verify(b, summary), []);
});

test('planted fault: after kickoff hydrate skips (SkipError), it never draws', async () => {
    const live = JSON.parse(JSON.stringify(summary));
    live.header.competitions[0].status.type.state = 'in';
    const plan = { id: 'x', sport: 'nfl', beats: [beat()] };
    await assert.rejects(m.hydrate(plan, { fetchImpl: fetchOf(live) }), e => e.skip === true && /started/.test(e.message));
    assert.equal(plan.beats[0].sections, undefined);
});

test('planted fault: the batch renderer treats a skip as a notice, not a failure', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'videos', 'render-missing.cjs'), 'utf8');
    assert.match(src, /if \(e && e\.skip\) \{ console\.log\(`::notice::/);
});

test('draft gives a beat that verifies and facts for every number in it', () => {
    const d = m.draft(summary, '401873107');
    assert.deepEqual(m.verify(d.beat, summary), []);
    const s = { ...script, beats: [script.beats[0], { ...d.beat, kicker: 'Sunday night in Pittsburgh' }] };
    assert.deepEqual(vp.checkScript(s, storyText, { facts: d.facts }, 'nfl'), []);
});

test('script checks: the fixture passes; records, stats and projections need facts', () => {
    assert.deepEqual(vp.checkScript(script, storyText, facts, 'nfl'), []);
    const drop = key => vp.checkScript(script, storyText, { facts: facts.facts.filter(f => f.key !== key) }, 'nfl');
    assert.ok(drop('pit_totalPointsPerGame').some(p => /^21\.9:/.test(p)));
    assert.ok(drop('hou_espn_projection').some(p => /^46\.9%:/.test(p)));
});

test('script shape: records, form letters, stat names, at least one panel, sport', () => {
    const bad = b => vp.scriptShapeProblems({ beats: [script.beats[0], b] });
    assert.ok(bad({ ...beat(), records: { away: '5 and 6', home: '7-4' } }).length);
    assert.ok(bad({ ...beat(), form: { away: 'LWLW', home: 'WWLLW' } }).length);
    assert.ok(bad({ ...beat(), rows: [{ stat: 'vibes', away: '1', home: '2' }] }).length);
    assert.ok(bad({ ...beat(), form: undefined, rows: undefined, predictor: undefined }).length);
    assert.ok(vp.checkScript(script, storyText, facts, 'nba').some(p => /matchup beats are for nfl\/ncaaf only/.test(p)));
});

test('timing: sections in order, beat length from the panels present', () => {
    const s = m.sections(beat());
    assert.deepEqual(s.map(x => x.kind), ['head', 'form', 'tape', 'pred']);
    for (let i = 1; i < s.length; i++) assert.equal(s[i].l0, s[i - 1].l1);
    assert.ok(m.beatSeconds({ ...beat(), form: undefined }) < m.beatSeconds(beat()));
});

test('plan: teaser is the home team projection; colors read apart; under 30s', async () => {
    const plan = await samplePlan(DIR);
    assert.equal(plan.teaser.display.text, '52.8%');
    assert.equal(plan.teaser.label, 'PIT win chance, ESPN');
    const c = plan.beats[1].colors;
    assert.ok(vp.labDist(c.away.color, c.home.color) >= 0.16);
    assert.ok(plan.durationSec <= vp.LIMITS.maxSeconds);
    assert.deepEqual(plan.beats[1].labels.map(l => l.better), ['high', 'low', 'high', 'high']);
});

test('sound: footsteps in, a helmet clack, a flip per form chip, a pluck per tape row', async () => {
    const plan = await samplePlan(DIR);
    const b = plan.beats[1], ev = sound.soundEvents(plan).filter(e => e.t >= b.start && e.t < b.end);
    assert.ok(ev.filter(e => e.kind === 'tick').length >= 10);
    assert.equal(ev.filter(e => e.kind === 'pluck').length, 4);
    assert.ok(ev.filter(e => e.kind === 'hit').length >= 2);
    assert.equal(ev.filter(e => e.kind === 'clack').length, 1);
    assert.equal(ev.filter(e => e.kind === 'step').length, 6);
});

test('the players are original drawings: no images, no external art, no jersey numbers', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'videos', 'character.js'), 'utf8');
    assert.doesNotMatch(src, /<image|createElementNS\([^)]*'image'|https?:\/\/(?!www\.w3\.org)/);
    assert.doesNotMatch(src, /el\('text'/);
    const tpl = fs.readFileSync(path.join(__dirname, '..', 'tools', 'videos', 'template.html'), 'utf8');
    assert.match(tpl, /<script src="character\.js"><\/script>/);
});
