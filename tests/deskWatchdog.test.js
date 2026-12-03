// ============================================================
// Automation watchdog for the desk brief (D-232): tools/desk/watchdog.cjs.
// Run: node --test tests/deskWatchdog.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const w = require('../tools/desk/watchdog.cjs');

const NOW = Date.parse('2026-12-03T14:30:00Z'); // 09:30 ET
const TODAY = '2026-12-03';
const story = (sport, slug, date) => ({ sport, slug, date, id: `${sport}-${slug}` });
const hoursAgo = h => new Date(NOW - h * 3600000).toISOString();

test('ET date, not UTC: 01:00 UTC on Dec 3 is still Dec 2 in New York', () => {
    assert.equal(w.etDate(new Date('2026-12-03T01:00:00Z')), '2026-12-02');
    assert.equal(w.addDays('2026-12-01', -1), '2026-11-30');
    assert.equal(w.runLogTitle('2026-12-02'), '[story-desk] Run log — 2026-12');
});

test('story desk: a run-log entry signed for yesterday counts as a run', () => {
    const r = w.deskRun('2026-12-02', { comments: [{ body: '**Story desk** · 2026-12-02\nNBA: nothing to draft', html_url: 'u' }] });
    assert.equal(r.ok, true);
});

test('story desk: a PR it signed that day also counts', () => {
    const r = w.deskRun('2026-12-02', { prs: [{ number: 9, body: '**Story desk** · 2026-12-02\n...', html_url: 'u' }] });
    assert.equal(r.ok, true);
    assert.match(r.line, /#9/);
});

test('planted fault: no heartbeat and no signed PR for yesterday is reported as a missed run', () => {
    const r = w.deskRun('2026-12-02', {
        comments: [{ body: '**Story desk** · 2026-12-01\nran' }],
        prs: [{ number: 3, body: '**Muse** · 2026-12-02' }, { number: 4, body: 'quoting **Story desk** · 2026-12-02 mid-body' }],
    });
    assert.equal(r.ok, false);
    assert.match(r.line, /did not run 2026-12-02/);
});

test('story desk: before any run log exists, silence is unknown, never a pass', () => {
    assert.equal(w.deskRun('2026-12-02', { logExists: false }).ok, null);
});

test('videos: every recent story with a public video passes', () => {
    const s = [story('nba', 'a', '2026-12-02')];
    const r = w.videoGaps(s, ['nba-a'], { now: NOW, today: TODAY, mergedAt: () => hoursAgo(20) });
    assert.deepEqual([r.checked, r.missing.length], [1, 0]);
    assert.equal(w.videoLine(r).ok, true);
});

test('planted fault: a story merged 20h ago with no public video is reported by name', () => {
    const s = [story('nba', 'a', '2026-12-02'), story('nfl', 'b', '2026-12-02')];
    const r = w.videoGaps(s, ['nba-a'], { now: NOW, today: TODAY, mergedAt: () => hoursAgo(20) });
    const line = w.videoLine(r);
    assert.equal(line.ok, false);
    assert.match(line.line, /1 of 2 .*nfl\/b/);
});

test('videos: a story merged under 3h ago is still rendering, not a gap', () => {
    const r = w.videoGaps([story('nba', 'a', TODAY)], [], { now: NOW, today: TODAY, mergedAt: () => hoursAgo(1) });
    assert.deepEqual([r.missing.length, r.pending.length], [0, 1]);
    assert.equal(w.videoLine(r).ok, true);
});

test('videos: older than 48h is out of the window; no git history falls back to the date', () => {
    const old = w.videoGaps([story('nba', 'a', '2026-11-30')], [], { now: NOW, today: TODAY, mergedAt: () => hoursAgo(60) });
    assert.equal(old.checked, 0);
    const shallow = w.videoGaps([story('nba', 'a', '2026-12-02'), story('nba', 'b', '2026-11-30')], [], { now: NOW, today: TODAY });
    assert.deepEqual(shallow.missing.map(s => s.slug), ['a']);
});

const pr = (o = {}) => ({ number: 7, html_url: 'u', draft: false, head: { ref: 'stories/2026-12-02-nba-desk' },
    ci: { conclusion: 'success', updated_at: hoursAgo(3) }, refusedAt: null, ...o });

test('planted fault: a green stories PR the gate never answered is stuck', () => {
    const r = w.stuckPRs([pr()], { now: NOW });
    assert.equal(r.stuck.length, 1);
    assert.equal(w.stuckLines(r)[0].ok, false);
});

test('stuck PRs: a gate refusal after the green run means waiting for the owner, not stuck', () => {
    const r = w.stuckPRs([pr({ refusedAt: hoursAgo(2.9) })], { now: NOW });
    assert.deepEqual([r.stuck.length, r.refused.length], [0, 1]);
    assert.equal(w.stuckLines(r)[0].ok, null);
});

test('stuck PRs: a refusal from before the latest green run does not excuse it', () => {
    const r = w.stuckPRs([pr({ refusedAt: hoursAgo(5) })], { now: NOW });
    assert.equal(r.stuck.length, 1);
});

test('stuck PRs: red or running CI, drafts, non-story branches and fresh greens are skipped', () => {
    const r = w.stuckPRs([
        pr({ ci: { conclusion: 'failure', updated_at: hoursAgo(3) } }),
        pr({ ci: null }),
        pr({ draft: true }),
        pr({ head: { ref: 'feat/x' } }),
        pr({ ci: { conclusion: 'success', updated_at: hoursAgo(0.5) } }),
    ], { now: NOW });
    assert.deepEqual([r.stuck.length, r.refused.length], [0, 0]);
    assert.equal(w.stuckLines(r)[0].ok, true);
});

test('render marks unknowns with a warning, never a pass', () => {
    assert.equal(w.render([{ ok: null, line: 'Videos: could not check (x)' }]), '- ⚠️ Videos: could not check (x)');
});

test('the desk run book runs the watchdog and puts it first; the story desk writes the heartbeat', () => {
    const desk = fs.readFileSync(path.join(__dirname, '..', 'tools', 'desk', 'RUNBOOK.md'), 'utf8');
    assert.match(desk, /node tools\/desk\/watchdog\.cjs/);
    const fmt = desk.slice(desk.indexOf('## Brief format'));
    assert.ok(fmt.indexOf('### Watchdog') > 0 && fmt.indexOf('### Watchdog') < fmt.indexOf('### Needs you'));
    const story = fs.readFileSync(path.join(__dirname, '..', 'tools', 'stories', 'DESK.md'), 'utf8');
    assert.ok(story.includes('[story-desk] Run log — YYYY-MM'));
    assert.ok(story.includes('`story-desk`'));
});

test('post queue: a recent public video whose download link is on a queue passes', () => {
    const v = [{ id: 'nba-a', date: '2026-12-02' }];
    const r = w.queueGaps(v, 'see https://sportstrata.cc/media/nba-a.mp4?download=1', { today: TODAY });
    assert.deepEqual(w.queueLine(r).ok, true);
});

test('planted fault: a public video never queued and not on TikTok is flagged; old or posted ones are not', () => {
    const v = [
        { id: 'nba-blazers', date: '2026-11-26' },
        { id: 'nba-posted', date: '2026-12-01', tiktokUrl: 'https://www.tiktok.com/@sportstrata/video/1234567890' },
        { id: 'nba-old', date: '2026-11-20' },
        { id: 'nba-queued', date: '2026-12-02' },
    ];
    const l = w.queueLine(w.queueGaps(v, '/media/nba-queued.mp4?download=1', { today: TODAY }));
    assert.equal(l.ok, false);
    assert.match(l.line, /^1 public video .*nba-blazers\./);
    assert.doesNotMatch(l.line, /nba-posted|nba-old|nba-queued/);
});
