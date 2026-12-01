// Heat alerts (D-223): the comment the Heat Monitor workflow posts when a run
// fires, so the owner gets a phone push. Run: node --test tests/heatAlert.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { alertComment, clean, safeUrl } = require('../tools/heat/heat-alert.cjs');

const ROOT = path.join(__dirname, '..');

function cand(over = {}) {
    return {
        id: 'travis-kelce|retirement|2026-11-30',
        firedAt: '2026-12-01T02:10:40.000Z',
        update: false,
        entity: { name: 'Travis Kelce', kind: 'player', sport: 'nfl', team: 'KC' },
        event: 'retirement',
        headline: 'Travis Kelce tells teammates this is his final season',
        sourceFamilies: ['espn', 'google-news'],
        sourceCount: 2,
        mentionCount: 5,
        windowMinutes: 18,
        firstSeenAt: '2026-12-01T01:52:00.000Z',
        score: 27,
        showUploads: [{ show: 'McAfee', title: 'Kelce on his future', url: 'https://www.youtube.com/watch?v=abc', fullShow: false }],
        sources: [
            { family: 'espn', title: 'Kelce: final season', url: 'https://www.espn.com/nfl/story/_/id/1', at: '2026-12-01T01:52:00.000Z' },
            { family: 'google-news', title: 'Report: Kelce to retire', url: 'https://news.google.com/x', at: '2026-12-01T02:01:00.000Z' },
        ],
        searchHints: ['Travis Kelce press conference', 'Travis Kelce retirement', 'Travis Kelce locker room'],
        ...over,
    };
}
const report = (cands) => ({ ranAt: '2026-12-01T02:10:40.000Z', candidates: cands, health: [] });

test('no candidates: empty output, so the workflow posts nothing', () => {
    assert.equal(alertComment(report([])), '');
    assert.equal(alertComment({}), '');
});

test('one candidate: who, what, headline, sources, show segment, mention, ET time', () => {
    const md = alertComment(report([cand()]), { mention: 'zohnner' });
    assert.match(md, /^🔥 \*\*1 new story\*\* for @zohnner · 9:10 PM ET/);
    assert.match(md, /### Travis Kelce: retirement\n/);
    assert.match(md, /> Travis Kelce tells teammates this is his final season/);
    assert.match(md, /KC · NFL · 2 sources \(espn, google-news\) · 5 mentions in 18 min · first seen 8:52 PM ET · score 27/);
    assert.match(md, /- McAfee: \[Kelce on his future\]\(https:\/\/www\.youtube\.com\/watch\?v=abc\)/);
    assert.match(md, /- espn: \[Kelce: final season\]\(https:\/\/www\.espn\.com\/nfl\/story\/_\/id\/1\)/);
    assert.match(md, /Search: `Travis Kelce press conference`/);
});

test('several candidates: counted, separated, update marked', () => {
    const md = alertComment(report([cand(), cand({ entity: { name: 'Shedeur Sanders', sport: 'nfl', team: 'CLE' }, event: 'benched', update: true })]));
    assert.match(md, /^🔥 \*\*2 new stories\*\*/);
    assert.match(md, /### Shedeur Sanders: benched \(update\)/);
    assert.equal(md.split('\n---\n').length, 2);
});

test('planted fault: feed text cannot ping strangers, inject links or break lines', () => {
    const evil = cand({
        headline: 'Big news @someone [click](https://evil.example)\n### fake heading <img src=x>',
        sources: [{ family: 'reddit', title: 'x', url: 'javascript:alert(1)' }],
    });
    const md = alertComment(report([evil]), { mention: 'zohnner' });
    assert.equal((md.match(/@(?!​)\w/g) || []).length, 1, 'only the owner is mentioned');
    assert.doesNotMatch(md, /\[click\]\(/);
    assert.doesNotMatch(md, /\n### fake heading/);
    assert.doesNotMatch(md, /(?<!\\)</, 'every < from a feed is escaped');
    assert.doesNotMatch(md, /javascript:/);
    assert.match(md, /- reddit: x\n/);
});

test('helpers', () => {
    assert.equal(safeUrl('ftp://x'), null);
    assert.equal(safeUrl('not a url'), null);
    assert.equal(safeUrl('https://a.com/b(c)'), 'https://a.com/b%28c%29');
    assert.equal(clean('a\n\nb'), 'a b');
});

test('workflow posts the alert after publishing, never on a dry run, with only issues:write added', () => {
    const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'heat-monitor.yml'), 'utf8');
    assert.match(wf, /permissions:\s*\n\s*contents: write\n(\s*#.*\n)?\s*issues: write\n/);
    const step = wf.slice(wf.indexOf('- name: Alert the owner'));
    assert.ok(wf.indexOf('- name: Alert the owner') > wf.indexOf('- name: Publish candidates to heat-feed'));
    assert.match(step, /if: \$\{\{ !inputs\.dry_run \}\}/);
    assert.match(step, /tools\/heat\/heat-alert\.cjs \.heat\/report\.json --mention "\$OWNER"/);
    assert.match(step, /if \[ ! -s \.heat\/alert\.md \]/, 'no comment when nothing fired');
    assert.match(step, /gh issue comment "\$n" --body-file \.heat\/alert\.md/);
});
