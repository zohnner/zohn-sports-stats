// Out of the regular season the playoff-odds sim asked statsapi for games from
// today to MLB_SEASON-10-05, a backwards range: a 400 on every MLB page, and the
// /mlb landing's Pennant Races + Power Rankings module, which awaits the sim,
// was removed by its catch for the whole offseason.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'js', 'odds.js'), 'utf8');

function sandbox(phase) {
    const calls = [];
    const teams = Array.from({ length: 30 }, (_, i) => ({ teamId: i + 1, wins: 80, losses: 82, rs: '700', ra: '700' }));
    const divisions = [0, 1, 2, 3, 4, 5].map(d => ({ league: d < 3 ? 'AL' : 'NL', division: `D${d}`, teams: teams.slice(d * 5, d * 5 + 5) }));
    const ctx = {
        AppState: {}, MLB_SEASON: 2026, console,
        MLBSeason: { phase: () => phase },
        ApiCache: { TTL: { DAILY: 1 } },
        Logger: { info() {}, warn() {} },
        mlbFetch: async (p, params) => { calls.push(params); return { dates: [] }; },
    };
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    return { ctx, calls, divisions };
}

for (const phase of ['offseason', 'postseason', 'preseason']) {
    test(`no schedule fetch and no rejection in the ${phase}`, async () => {
        const { ctx, calls, divisions } = sandbox(phase);
        assert.equal(await ctx._mlbOddsEnsure(divisions), false);
        assert.equal(calls.length, 0);
        assert.equal(ctx.AppState.mlbOdds, undefined, 'no odds for a season with nothing left to play');
    });
}

test('the regular season still simulates the remaining schedule', async () => {
    const { ctx, calls, divisions } = sandbox('regular');
    assert.equal(await ctx._mlbOddsEnsure(divisions), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].gameTypes, 'R');
    assert.ok(ctx.AppState.mlbOdds.byTeam[1]);
});

test('the landing never draws a bar for odds it does not have, and names a finished season', () => {
    const app = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
    const start = app.indexOf('async function _loadMLBLandingSignature(');
    const body = app.slice(start, app.indexOf('\n}\n', start));
    assert.doesNotMatch(body, /: 50;/, 'no 50% fallback width');
    assert.match(body, /const bar = \(odds != null\)/);
    assert.match(body, /racing \? 'Pennant Races' : 'Final division margins'/);
});
