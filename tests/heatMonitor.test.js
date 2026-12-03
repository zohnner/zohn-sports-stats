// ============================================================
// Heat monitor (D-220): replays the 2026-11-25 Rodgers spike from synthetic
// fixture feeds in each source's real format (Google News RSS, CBS RSS, Google
// Trends RSS, a YouTube channel Atom feed, ESPN news JSON, Reddit JSON).
// Run: node --test tests/heatMonitor.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'tools', 'heat', 'heat-core.cjs'));
const FX = path.join(__dirname, 'fixtures', 'heat');
const read = f => fs.readFileSync(path.join(FX, f), 'utf8');

const WATCH = [
    { name: 'Aaron Rodgers', kind: 'qb', sport: 'nfl' },
    { name: 'Mike McCarthy', kind: 'coach', sport: 'nfl' },
    { name: 'Josh Allen', kind: 'qb', sport: 'nfl' },
];
const AT = Date.parse('2026-11-25T16:30:00Z');

function items() {
    return [
        ...core.parseRss(read('google-news-1.xml'), 'google_news'),
        ...core.parseRss(read('cbs-nfl.xml'), 'cbs'),
        ...core.parseRss(read('yahoo-nfl.xml'), 'yahoo'),
        ...core.parseTrends(read('trends-us.xml')),
        ...core.parseYouTube(read('show-the-pat-mcafee-show.xml'), 'The Pat McAfee Show'),
        ...core.parseEspnNews(JSON.parse(read('espn-nfl.json'))),
    ];
}

test('parsers read each real feed format', () => {
    const gn = core.parseRss(read('google-news-1.xml'), 'google_news');
    assert.equal(gn[1].title, "Steelers respond after Aaron Rodgers' comments - Example Daily");
    assert.equal(gn[0].publishedAt, Date.parse('2026-11-25T16:12:00Z'));
    const cbs = core.parseRss(read('cbs-nfl.xml'), 'cbs');
    assert.equal(cbs[0].url, 'https://www.example.com/nfl/news/aaron-rodgers-rips-mccarthy/', 'CBS pads every field with whitespace');
    const tr = core.parseTrends(read('trends-us.xml'));
    assert.equal(tr[0].title, 'aaron rodgers');
    assert.equal(tr[0].traffic, '200K+');
    assert.equal(tr[0].publishedAt, Date.parse('2026-11-25T16:21:00Z'));
    const yt = core.parseYouTube(read('show-the-pat-mcafee-show.xml'), 'The Pat McAfee Show');
    assert.deepEqual(yt.map(v => v.fullShow), [true, false]);
    const espn = core.parseEspnNews(JSON.parse(read('espn-nfl.json')));
    assert.equal(espn[0].url, 'https://example.com/espn/old');
    const reddit = core.parseReddit({ data: { children: [
        { data: { title: 'Aaron Rodgers benched', score: 4000, permalink: '/r/nfl/x', created_utc: 1764087000 } },
        { data: { title: 'Rodgers megathread', score: 9000, stickied: true, permalink: '/r/nfl/y' } },
        { data: { title: 'Rodgers low-score post', score: 12, permalink: '/r/nfl/z' } },
    ] } });
    assert.deepEqual(reddit.map(r => r.url), ['https://www.reddit.com/r/nfl/x']);
});

test('the Rodgers spike fires: name + event in 2+ families within 30 minutes', () => {
    const { candidates } = core.detect(items(), null, AT, { watchlist: WATCH });
    const rodgers = candidates.find(c => c.entity.name === 'Aaron Rodgers');
    assert.ok(rodgers, 'Rodgers must fire');
    assert.deepEqual(rodgers.sourceFamilies, ['cbs', 'google_news', 'shows', 'trends']);
    assert.equal(rodgers.event, 'remarks');
    assert.equal(rodgers.windowMinutes, 30);
    // The clip source: the segment upload ranks ahead of the three-hour VOD.
    assert.deepEqual(rodgers.showUploads.map(s => s.fullShow), [false]);
    assert.equal(rodgers.showUploads[0].url, 'https://www.youtube.com/watch?v=FIXTURESEG01');
    assert.ok(candidates.find(c => c.entity.name === 'Mike McCarthy'), 'McCarthy co-spikes in the same stories');
    assert.equal(candidates[0].entity.name, 'Aaron Rodgers', 'highest score first');
});

test('one family alone, or mentions outside the window, never fire', () => {
    // Josh Allen: a Google News fantasy item (no event word), an old CBS recap and a
    // day-old Yahoo injury note. Old, single-family or eventless: nothing.
    const { candidates } = core.detect(items(), null, AT, { watchlist: WATCH });
    assert.equal(candidates.find(c => c.entity.name === 'Josh Allen'), undefined);
    // Same Rodgers items, read four hours later: outside the window.
    const later = core.detect(items(), null, AT + 4 * 3600e3, { watchlist: WATCH });
    assert.equal(later.candidates.length, 0);
    // Google News only (several articles, one family).
    const gnOnly = core.detect(core.parseRss(read('google-news-1.xml'), 'google_news'), null, AT, { watchlist: WATCH });
    assert.equal(gnOnly.candidates.length, 0);
});

test('dedupe: a fired story does not fire again on the next run; escalation does', () => {
    const first = core.detect(items(), null, AT, { watchlist: WATCH });
    const again = core.detect(items(), first.state, AT + 10 * 60e3, { watchlist: WATCH });
    assert.equal(again.candidates.find(c => c.entity.name === 'Aaron Rodgers'), undefined);

    // McCarthy first fires on two families, then four more report it: one update.
    const two = core.parseRss(read('google-news-1.xml'), 'google_news').concat(core.parseRss(read('cbs-nfl.xml'), 'cbs'));
    const s1 = core.detect(two, null, AT, { watchlist: WATCH });
    assert.deepEqual(s1.candidates.find(c => c.entity.name === 'Mike McCarthy').sourceFamilies, ['cbs', 'google_news']);
    const more = [
        { family: 'espn', title: 'Mike McCarthy responds to Rodgers', url: 'https://e/1', publishedAt: AT + 60e3 },
        { family: 'yahoo', title: 'Mike McCarthy fires back at Rodgers', url: 'https://y/1', publishedAt: AT + 60e3 },
    ];
    const s2 = core.detect(more, s1.state, AT + 2 * 60e3, { watchlist: WATCH });
    const upd = s2.candidates.find(c => c.entity.name === 'Mike McCarthy');
    assert.ok(upd && upd.update, 'an escalation is re-emitted, marked update');
    const s3 = core.detect([], s2.state, AT + 4 * 60e3, { watchlist: WATCH });
    assert.equal(s3.candidates.length, 0);
});

test('state stays bounded: old seen ids, mentions and fired keys are pruned', () => {
    const { state } = core.detect(items(), null, AT, { watchlist: WATCH });
    assert.ok(Object.keys(state.seen).length > 0 && state.mentions.length > 0);
    const aged = core.detect([], state, AT + 3 * 86400e3, { watchlist: WATCH }).state;
    assert.deepEqual([Object.keys(aged.seen).length, aged.mentions.length, Object.keys(aged.fired).length], [0, 0, 0]);
});

test('whole-phrase matching: a name inside another word does not match', () => {
    const w = core.compileWatchlist([{ name: 'Bo Nix' }]);
    assert.ok(w[0].re.test('Bo Nix benched'));
    assert.ok(!w[0].re.test('Bo Nixon signs'));
    assert.equal(core.classifyEvent('Coach fired after loss'), 'fired');
    assert.equal(core.classifyEvent('QB carted off, out for season'), 'injury');
    assert.equal(core.classifyEvent('Weekly power rankings'), null);
});

test('primetime teams: Thursday, Sunday and Monday night kickoffs (Eastern) only', () => {
    const teams = core.primetimeTeams(JSON.parse(read('espn-nfl-scoreboard.json')));
    assert.deepEqual(teams.map(t => t.team), ['PIT', 'BAL', 'KC', 'BUF']);
    assert.deepEqual(teams[0].aliases, ['Steelers']);
});

test('CLI in fixture mode: dry-run writes nothing; a real run writes state and candidates', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'heat-'));
    const state = path.join(tmp, 'state.json'), out = path.join(tmp, 'cand.json');
    const cli = path.join(ROOT, 'tools', 'heat', 'heat-monitor.cjs');
    const common = ['--fixtures', FX, '--state', state, '--out', out, '--now', '2026-11-25T16:30:00Z'];
    const dry = JSON.parse(execFileSync(process.execPath, [cli, ...common, '--dry-run'], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }));
    assert.equal(dry.dryRun, true);
    assert.ok(dry.candidates.some(c => c.entity.name === 'Aaron Rodgers'));
    assert.ok(dry.health.some(h => h.id === 'reddit-nfl' && !h.ok), 'a missing source is reported, not fatal');
    assert.ok(!fs.existsSync(state) && !fs.existsSync(out));
    execFileSync(process.execPath, [cli, ...common], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(written.candidates.length >= 1);
    assert.equal(JSON.parse(fs.readFileSync(state, 'utf8')).version, 1);
    assert.equal(fs.readFileSync(out.replace(/\.json$/, '.jsonl'), 'utf8').trim().split('\n').length, written.candidates.length);
    // The fixture scoreboard's primetime teams joined the watch list.
    assert.ok(written.watching > JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'heat', 'watchlist.json'), 'utf8')).names.length);
});

test('show-tier registry: four Tier-2 shows, off by default, real channel ids', () => {
    const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'scan-registry', 'shows.json'), 'utf8'));
    assert.deepEqual(reg.sources.map(s => s.name), ['The Pat McAfee Show', 'The Rich Eisen Show', 'The Herd with Colin Cowherd', 'The Dan Patrick Show']);
    for (const s of reg.sources) {
        assert.equal(s.tier, 2); assert.equal(s.kind, 'show'); assert.equal(s.enabled, false);
        assert.match(s.youtube.channelId, /^UC[A-Za-z0-9_-]{22}$/);
        assert.equal(s.youtube.rss, `https://www.youtube.com/feeds/videos.xml?channel_id=${s.youtube.channelId}`);
    }
    const re = new RegExp(reg.fullShowTitlePattern.replace('(?i)', ''), 'i');
    assert.ok(re.test('The Pat McAfee Show Live from Tampa Bay | Monday November 30th 2026'));
    assert.ok(!re.test('Rich Eisen: The Browns are Better Off with Shedeur Sanders'));
});

test('workflow: dispatch-only (the Worker starts it), keeps state, publishes only to heat-feed', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'heat-monitor.yml'), 'utf8');
    assert.doesNotMatch(wf, /^\s*schedule:/m, 'GitHub schedules run ~8h late here; worker/heat-trigger.js starts it (D-222)');
    assert.match(wf, /^\s*workflow_dispatch:/m);
    assert.match(wf, /concurrency:\s*\n\s*group: heat-monitor/, 'one run at a time, or two runs re-fire the same story');
    assert.match(wf, /actions\/cache\/restore@v4[\s\S]*path: \.heat\/state\.json/);
    assert.match(wf, /actions\/cache\/save@v4[\s\S]*path: \.heat\/state\.json/);
    assert.match(wf, /tools\/heat\/heat-monitor\.cjs[\s\S]*--state \.heat\/state\.json/);
    assert.match(wf, /git push origin HEAD:heat-feed/);
    const pushes = wf.split('\n').filter(l => /^\s*git push\b/.test(l));
    assert.ok(pushes.length && pushes.every(l => /git push origin HEAD:heat-feed\s*$/.test(l)), 'every push goes to heat-feed, never main');
    assert.match(wf, /if \[ "\$n" = "0" \]/, 'no commit when nothing fired');
});

// D-224: replays the first live alert (2026-11-30, Monday Night Football, TB):
// a McAfee alt-broadcast Short of a touchdown plus a Google Trends spike for a
// different Buccaneer co-spiked on the team name and fired mid-game.
const BUCS = { name: 'Tampa Bay Buccaneers', aliases: ['Buccaneers'], kind: 'team', sport: 'nfl', team: 'TB' };
const MNF = { events: [{ date: '2026-12-01T01:15Z', competitions: [{ competitors: [{ team: { abbreviation: 'TB' } }, { team: { abbreviation: 'LAR' } }] }] }] };
const NOW = Date.parse('2026-12-01T03:30:00Z');
function bucsItems(showTitle) {
    return [
        { family: 'shows', show: 'The Pat McAfee Show', title: showTitle, url: 'https://www.youtube.com/shorts/Obp8hbsjWKg', text: '', publishedAt: Date.parse('2026-12-01T03:07:00Z') },
        { family: 'trends', title: 'anzalone', text: 'Alex Anzalone maximizing role in Bucs 2026 defense | Tampa Bay Buccaneers', url: 'https://www.buccaneers.com/news/x', publishedAt: Date.parse('2026-12-01T03:20:00Z') },
    ];
}
const fired = (items, cfg) => core.detect(items, null, NOW, { watchlist: [BUCS], ...cfg }).candidates.map(c => c.entity.name);

test('planted fault: without the D-224 rules, the Buccaneers replay fires (the test can see the bug)', () => {
    assert.deepEqual(fired(bucsItems('Bucky Irving breaks free for the Buccaneers'), {}), ['Tampa Bay Buccaneers']);
});

test('D-224: the real alert no longer fires', () => {
    const title = 'BUCKY IRVING TO THE CRIB. WHAT A START TO THE 2ND HALF FOR THE BUCCANEERS #PMSMNFonESPN2';
    assert.deepEqual(fired(bucsItems(title), { liveWindows: core.liveWindows(MNF) }), []);
});

test('D-224 rule 1: an alt-broadcast highlight is not a show segment, even with no scoreboard', () => {
    assert.deepEqual(fired(bucsItems('WHAT A START FOR THE BUCCANEERS #PMSMNFonESPN2'), {}), []);
    for (const t of ['Huge catch #ManningCast', 'Buccaneers score on ESPN2', 'TD! #MNF', 'Pick six #SNFonNBC']) assert.ok(core.isLiveBroadcast(t), t);
    for (const t of ['Rich Eisen: the Bucs defense is real', 'Tom Brady joins the show', 'MNF preview: what to watch']) assert.ok(!core.isLiveBroadcast(t), t);
});

test('D-224 rule 2: team mentions inside the team\'s game window are ignored; outside it they count', () => {
    const plain = bucsItems('Bucky Irving breaks free for the Buccaneers');
    assert.deepEqual(fired(plain, { liveWindows: core.liveWindows(MNF) }), [], 'mid-game: ignored');
    const otherGame = core.liveWindows({ events: [{ date: '2026-12-01T01:15Z', competitions: [{ competitors: [{ team: { abbreviation: 'KC' } }] }] }] });
    assert.deepEqual(fired(plain, { liveWindows: otherGame }), ['Tampa Bay Buccaneers'], 'another team\'s game does not mute TB');
    const nextDay = core.liveWindows({ events: [{ date: '2026-11-29T18:00Z', competitions: [{ competitors: [{ team: { abbreviation: 'TB' } }] }] }] });
    assert.deepEqual(fired(plain, { liveWindows: nextDay }), ['Tampa Bay Buccaneers'], 'a finished game\'s window has closed');
});

test('D-224: a player story during his own game still fires (only team-level matches are muted)', () => {
    const irving = { name: 'Bucky Irving', kind: 'person', sport: 'nfl', team: 'TB' };
    const items = [
        { family: 'espn', title: 'Bucky Irving carted off with knee injury', url: 'https://espn.com/1', text: '', publishedAt: Date.parse('2026-12-01T03:12:00Z') },
        { family: 'google_news', title: 'Bucky Irving injury update: carted off vs Rams', url: 'https://news.google.com/1', text: '', publishedAt: Date.parse('2026-12-01T03:18:00Z') },
    ];
    const out = core.detect(items, null, NOW, { watchlist: [irving], liveWindows: core.liveWindows(MNF) }).candidates;
    assert.equal(out.length, 1);
    assert.equal(out[0].event, 'injury');
});

test('liveWindows: one window per team, 15 min before kickoff to 4 h after', () => {
    const w = core.liveWindows(MNF);
    assert.deepEqual(w.map(x => x.team), ['TB', 'LAR']);
    assert.equal(w[0].until - w[0].from, 4.25 * 3600 * 1000);
    assert.deepEqual(core.liveWindows({}), []);
});

test('a show clip says whether its title names the person (the clip brief links only those)', () => {
    const now = AT;
    const clip = (title, text) => ({ family: 'shows', show: 'The Rich Eisen Show', title, text, url: `https://www.youtube.com/watch?v=${title.length}`, publishedAt: now - 60e3 });
    const feed = [
        clip('Cam Heyward on the Rodgers release', 'Heyward also talks about Mike McCarthy and the locker room'),
        clip('Mike McCarthy explains the decision', ''),
        { family: 'google_news', title: 'Mike McCarthy says the decision was his', url: 'https://example.com/m', publishedAt: now - 120e3 },
    ];
    const { candidates } = core.detect(feed, null, now, { watchlist: WATCH });
    const m = candidates.find(c => c.entity.name === 'Mike McCarthy');
    assert.ok(m, 'McCarthy fires');
    const byTitle = Object.fromEntries(m.showUploads.map(u => [u.title, u.namesEntity]));
    assert.equal(byTitle['Cam Heyward on the Rodgers release'], false);
    assert.equal(byTitle['Mike McCarthy explains the decision'], true);
});
