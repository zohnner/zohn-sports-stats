// ============================================================
// NCAAF live field: the game page mounts the shared FieldViewer with college
// hash marks, one instance per game, and one team per end zone at a neutral site.
// Run: node --test tests/ncaafField.test.js
// ============================================================
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function load() {
    const mounts = [];
    const slot = { isConnected: true };
    const ctx = {
        console, Math, JSON, Array, String, Number, Object, RegExp,
        _escHtml: (s) => String(s ?? ''),
        _matchupTeamColors: (away, home) => ({ home: home && home.primary, away: away && away.primary }),
        document: { querySelector: (sel) => (sel === '.nlg-field-slot' ? slot : null) },
    };
    ctx.globalThis = ctx; ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('js/fieldViewer.js'), ctx, { filename: 'fieldViewer.js' });
    ctx.FieldViewer.mount = (host, o) => {
        mounts.push(o);
        return { host, destroyed: false, update() {}, destroy() { this.destroyed = true; } };
    };
    vm.runInContext(read('js/ncaafLiveGame.js') + '\n;globalThis.__nclg = _nclg;', ctx, { filename: 'ncaafLiveGame.js' });
    return { ctx, mounts, slot };
}

const team = (o) => ({ team: { id: o.id, location: o.location, name: o.name, shortDisplayName: o.name, abbreviation: o.abbr, color: o.color, logos: [{ href: `https://a.espncdn.com/${o.abbr}.png` }] } });
const TEX = team({ id: '251', location: 'Texas', name: 'Longhorns', abbr: 'TEX', color: 'bf5700' });
const BSU = team({ id: '68', location: 'Boise State', name: 'Broncos', abbr: 'BSU', color: '0033a0' });

test('a campus game mounts the shared field with college hashes and the home team in both end zones', () => {
    const { ctx, mounts } = load();
    ctx.__nclg.situation = { venueIndoor: false };
    const fv = ctx._nclgEnsureField({ neutralSite: false }, TEX, BSU, '251');
    assert.ok(fv);
    assert.equal(mounts.length, 1);
    const o = mounts[0];
    assert.equal(o.hashes, 'college');
    assert.equal(o.homeTeamId, '251');
    assert.equal(o.profile.endzones.left.text, 'TEXAS');
    assert.equal(o.profile.endzones.right.text, 'LONGHORNS');
    assert.equal(o.profile.endzones.left.fill, '#bf5700');
    assert.equal(o.profile.midfield, 'primary-logo');
    assert.equal(o.home.color, '#bf5700');
    assert.equal(o.away.abbr, 'BSU');
    assert.equal(o.venueLabel, '');
});

test('the field is mounted once and kept across polls', () => {
    const { ctx, mounts } = load();
    const a = ctx._nclgEnsureField({ neutralSite: false }, TEX, BSU, '251');
    const b = ctx._nclgEnsureField({ neutralSite: false }, TEX, BSU, '251');
    assert.equal(a, b);
    assert.equal(mounts.length, 1);
});

test('a neutral site paints one team per end zone, no home midfield logo, and names the venue', () => {
    const { ctx, mounts } = load();
    ctx.__nclg.lastData = { gameInfo: { venue: { fullName: 'Rose Bowl' } } };
    ctx.__nclg.situation = { venueIndoor: false };
    ctx._nclgEnsureField({ neutralSite: true }, TEX, BSU, '251');
    const o = mounts[0];
    assert.equal(o.profile.endzones.left.text, 'BOISE STATE');
    assert.equal(o.profile.endzones.left.fill, '#0033a0');
    assert.equal(o.profile.endzones.right.text, 'TEXAS');
    assert.equal(o.profile.midfield, 'none');
    assert.equal(o.venueLabel, 'Rose Bowl');
});

test('a team with no ESPN color gets the renderer neutral in the end zone, never a CSS variable', () => {
    const { ctx, mounts } = load();
    const plain = team({ id: '1', location: 'Nowhere', name: 'Plains', abbr: 'NWH', color: '' });
    ctx._nclgEnsureField({ neutralSite: false }, plain, BSU, '1');
    assert.equal(mounts[0].profile.endzones.left.fill, '#3a3f47');
});

test('the old flat field is gone from the page and its stylesheet', () => {
    const src = read('js/ncaafLiveGame.js');
    assert.ok(!/_nclgFieldViewerHtml|_nclgPlayArrowHtml/.test(src));
    const css = read('css/nflLiveGame.css');
    for (const cls of ['.fv-field ', '.fv-track', '.fv-endzone', '.fv-yardnums', '.fv-centerlogo', '.fv-scrimmage', '.fv-redzone', '.fv-firstdown']) {
        assert.ok(!css.includes(cls), `${cls} still styled`);
    }
});

test('the NCAAF live situation reports whether the venue is indoors', () => {
    assert.match(read('js/ncaaf.js'), /venueIndoor: comp\.venue\?\.indoor === true/);
});
