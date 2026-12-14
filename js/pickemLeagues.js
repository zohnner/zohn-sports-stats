// ============================================================
// Pick'em Leagues — private NFL leagues on the optional account system.
// Additive only (D-034): the signed-out Pick'em Confidence Helper keeps
// working exactly as before; this view is the multiplayer layer for people
// who choose to sign in. Entry fees never touch SportStrata — the league
// sheet and standings live here, any pot stays with the commissioner.
// ============================================================

const _pl = {
    leagues: [],
    league: null,
    members: [],
    week: null,
    order: [],
    selections: {},
    confidence: {},
    busy: false,
};

async function _plApi(path, options) {
    const response = await fetch(path, {
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        ...(options || {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.error || ('request failed (' + response.status + ')'));
        error.code = data.error;
        error.status = response.status;
        error.data = data;
        throw error;
    }
    if (typeof noteFetched === 'function') noteFetched('nfl/leagues', Date.now());
    return data;
}

function _plRoot() { return document.getElementById('playersGrid'); }

function _plShell(inner) {
    const grid = _plRoot();
    if (!grid) return;
    grid.className = '';
    grid.style.cssText = '';
    grid.innerHTML = '<div class="pk-wrap pl-wrap">' + inner + '</div>';
}

function _plErrorText(error) {
    const messages = {
        not_signed_in: 'Sign in to use leagues.',
        league_not_found: 'That league or invite code was not found.',
        league_full: 'That league is full.',
        invalid_invite_code: 'Enter the 8-character invite code from your commissioner.',
        league_name_required: 'Give the league a name.',
        pick_locked: 'One of those games has kicked off, so the sheet was not saved. Reload the week and try again.',
        invalid_confidence: 'Confidence values must be unique and inside this week\u2019s game count.',
        confidence_already_locked: 'A locked game already holds one of those confidence values. Reorder the unlocked games and save again.',
        confidence_reserved_for_missed: 'A game you missed has locked, so the lowest confidence value is spent on it. Reorder and save again.',
        confidence_conflict: 'That sheet conflicted with a save from another tab. Reload the week and try again.',
        display_name_required: 'Choose a display name — it is the only name other members see.',
        playoffs_only: 'This is a playoffs-only league, so regular-season picks are not accepted.',
        invalid_season: 'Leagues can only be created for the current season.',
        spread_not_frozen: 'Lines freeze Wednesday at noon ET. ATS picks open once the line is frozen.',
        commissioner_only: 'Only the commissioner can remove members.',
        commissioner_cannot_remove_self: 'The commissioner cannot remove themselves.',
        member_not_found: 'That member is no longer in the league.',
        display_name_taken: 'Someone in this league already uses that display name. Pick another.',
        invalid_tiebreaker: 'Tiebreaker must be a whole number from 0 to 200.',
        tiebreaker_locked: 'The Super Bowl has kicked off, so tiebreaker guesses are locked.',
    };
    return messages[error?.code] || ('Could not complete that: ' + (error?.message || 'unknown error'));
}

function _plSignedOut() {
    _plShell(`
        <div class="pl-panel pl-empty">
            <p class="eyebrow">Pick'em leagues</p>
            <h2>Your league sheet, with the receipts attached.</h2>
            <p>Create a private NFL league or join one with an invite code. Picks lock at each kickoff,
               standings grade against the frozen spread, and every change is audit-logged.</p>
            <p class="pl-muted">The signed-out Pick'em Confidence Helper stays free and unchanged.
               Leagues are the optional account layer. SportStrata never collects entry fees or holds a pot.</p>
            <button type="button" class="pl-primary" id="plSignIn">Sign in to continue</button>
        </div>`);
    document.getElementById('plSignIn')?.addEventListener('click', () => {
        if (typeof openAuthSheet === 'function') openAuthSheet();
    });
}

async function loadNFLLeagues() {
    if (window.setBreadcrumb) setBreadcrumb('nfl-leagues', null);
    _plShell('<div class="pk-status">Loading leagues…</div>');
    if (typeof AuthState !== 'undefined' && AuthState.status === 'loading' && AuthState.ready) {
        await AuthState.ready;
    }
    if (typeof AuthState === 'undefined' || AuthState.status !== 'signed-in') {
        _plSignedOut();
        return;
    }
    try {
        const data = await _plApi('/api/leagues');
        _pl.leagues = data.leagues || [];
        _plRenderHome();
    } catch (error) {
        if (error.status === 401) { _plSignedOut(); return; }
        _plShell('<div class="pk-status err">' + _escHtml(_plErrorText(error)) + '</div>');
        if (window.Logger) Logger.warn('leagues load failed', error, 'NFL');
    }
}

function _plLeagueCard(league) {
    const settings = league.settings || {};
    return '<button type="button" class="pl-league-card" data-league-id="' + _escHtml(league.id) + '">' +
        '<span class="pl-league-name">' + _escHtml(league.name) + '</span>' +
        '<span class="pl-muted">' + _escHtml(league.season) + ' NFL · ' +
            (settings.scope === 'playoffs' ? 'Playoffs only · ' : '') +
            (settings.mode === 'su' ? 'Straight-up' : 'Against the spread') +
            (settings.confidence ? ' · Confidence' : '') + '</span>' +
        '<span class="pl-muted">' + _escHtml(league.memberCount ?? 1) + ' member' +
            (Number(league.memberCount) === 1 ? '' : 's') + ' · ' + _escHtml(league.role || 'member') + '</span>' +
    '</button>';
}

function _plRenderHome(message) {
    const leagues = _pl.leagues.length
        ? '<div class="pl-league-grid">' + _pl.leagues.map(_plLeagueCard).join('') + '</div>'
        : '<div class="pl-panel pl-empty"><h3>No leagues yet</h3><p>Create one for your pool, or join with an invite code.</p></div>';
    _plShell(`
        <div class="pl-head">
            <div>
                <p class="eyebrow">Pick'em leagues</p>
                <h2>Private leagues</h2>
                <p class="pl-muted">Built for the January playoff pool: confidence points with round multipliers, locks at kickoff, standings graded against the frozen spread.</p>
            </div>
        </div>
        ${message ? '<div class="pl-notice" role="status">' + _escHtml(message) + '</div>' : ''}
        ${leagues}
        <div class="pl-two-col">
            <form class="pl-panel pl-form" id="plCreateForm">
                <h3>Create a league</h3>
                <label>League name <input name="name" maxlength="80" required autocomplete="off"></label>
                <label>Your display name <input name="displayName" maxlength="40" required autocomplete="nickname"></label>
                <label>Format
                    <select name="mode">
                        <option value="ats" selected>Against the spread</option>
                        <option value="su">Straight-up</option>
                    </select>
                </label>
                <label class="pl-check"><input type="checkbox" name="confidence" checked> Confidence points</label>
                <label class="pl-check"><input type="checkbox" name="playoffsOnly" checked> Playoffs only (January pool)</label>
                <button type="submit" class="pl-primary">Create league</button>
                <p class="pl-muted">Private by invite code. No entry fees or prizes are handled here.</p>
            </form>
            <form class="pl-panel pl-form" id="plJoinForm">
                <h3>Join a league</h3>
                <label>Invite code <input name="inviteCode" maxlength="8" required autocomplete="off" autocapitalize="characters"></label>
                <label>Your display name <input name="displayName" maxlength="40" required autocomplete="nickname"></label>
                <button type="submit" class="pl-primary">Join league</button>
                <p class="pl-muted">Ask your commissioner for the 8-character code.</p>
            </form>
        </div>
        <div class="pk-status err" id="plHomeError" hidden></div>`);

    document.querySelectorAll('[data-league-id]').forEach((el) => {
        el.addEventListener('click', () => _plOpenLeague(el.dataset.leagueId));
    });
    document.getElementById('plCreateForm')?.addEventListener('submit', _plCreateLeague);
    document.getElementById('plJoinForm')?.addEventListener('submit', _plJoinLeague);
}

function _plHomeError(error) {
    const el = document.getElementById('plHomeError');
    if (!el) return;
    el.textContent = _plErrorText(error);
    el.hidden = false;
    if (window.Logger) Logger.warn('league action failed', error, 'NFL');
}

async function _plCreateLeague(event) {
    event.preventDefault();
    if (_pl.busy) return;
    _pl.busy = true;
    const form = new FormData(event.currentTarget);
    try {
        const data = await _plApi('/api/leagues', {
            method: 'POST',
            body: JSON.stringify({
                name: form.get('name'),
                displayName: form.get('displayName'),
                settings: {
                    mode: form.get('mode'),
                    confidence: form.get('confidence') === 'on',
                    scope: form.get('playoffsOnly') === 'on' ? 'playoffs' : 'full',
                    visibility: 'private',
                },
            }),
        });
        await _plOpenLeague(data.league.id, 'League created. Share invite code ' + data.league.inviteCode + '.');
    } catch (error) {
        _plHomeError(error);
    } finally {
        _pl.busy = false;
    }
}

async function _plJoinLeague(event) {
    event.preventDefault();
    if (_pl.busy) return;
    _pl.busy = true;
    const form = new FormData(event.currentTarget);
    try {
        const data = await _plApi('/api/leagues/join', {
            method: 'POST',
            body: JSON.stringify({
                inviteCode: form.get('inviteCode'),
                displayName: form.get('displayName'),
            }),
        });
        await _plOpenLeague(data.league.id, data.alreadyMember ? 'You are already in that league.' : 'Joined ' + data.league.name + '.');
    } catch (error) {
        _plHomeError(error);
    } finally {
        _pl.busy = false;
    }
}

async function _plOpenLeague(id, message) {
    _plShell('<div class="pk-status">Loading league…</div>');
    try {
        const data = await _plApi('/api/leagues/' + encodeURIComponent(id));
        _pl.league = data.league;
        _pl.members = data.members || [];
        _plSetWeek(data.week);
        _plRenderLeague(message);
    } catch (error) {
        _plShell('<div class="pk-status err">' + _escHtml(_plErrorText(error)) + '</div>');
        if (window.Logger) Logger.warn('league open failed', error, 'NFL');
    }
}

// Confidence assignment (review item 3): locked picks keep their stored
// value, a locked game never picked costs the lowest available value, and
// open games take the remaining values. Deriving confidence from row
// position instead made a saved 1 reload as 16 and then block the rest of
// the week after kickoff. Pure function; tests/pickemClient.test.js pins it.
function _plAssignConfidence(games, myPicks) {
    const stored = {};
    (myPicks || []).forEach((pick) => { stored[pick.gameId] = pick.confidence; });
    const assigned = {};
    const used = new Set();
    (games || []).forEach((game) => {
        if (game.locked && stored[game.id] != null) {
            assigned[game.id] = stored[game.id];
            used.add(stored[game.id]);
        }
    });
    (games || [])
        .filter((game) => game.locked && stored[game.id] == null)
        .sort((a, b) => a.kickoffAt - b.kickoffAt)
        .forEach((game) => {
            let value = 1;
            while (used.has(value)) value += 1;
            assigned[game.id] = value;
            used.add(value);
        });
    // Open picks keep their stored value when it is still available; a
    // stored value spent by a missed locked game is reassigned from what
    // remains, ahead of never-picked games (kickoff order).
    const open = (games || []).filter((game) => !game.locked);
    const displaced = [];
    open.forEach((game) => {
        const value = stored[game.id];
        if (value != null && value >= 1 && value <= (games || []).length && !used.has(value)) {
            assigned[game.id] = value;
            used.add(value);
        } else if (value != null) {
            displaced.push(game);
        }
    });
    const remaining = [];
    for (let value = (games || []).length; value >= 1; value -= 1) {
        if (!used.has(value)) remaining.push(value);
    }
    const queue = [
        ...displaced.sort((a, b) => (stored[b.id] || 0) - (stored[a.id] || 0)),
        ...open.filter((game) => stored[game.id] == null)
            .sort((a, b) => a.kickoffAt - b.kickoffAt),
    ];
    queue.forEach((game, index) => { assigned[game.id] = remaining[index]; });
    return assigned;
}

function _plSetWeek(week) {
    _pl.week = week || { games: [], myPicks: [], visiblePicks: [] };
    _pl.selections = {};
    (_pl.week.myPicks || []).forEach((pick) => { _pl.selections[pick.gameId] = pick.selection; });
    _pl.confidence = _plAssignConfidence(_pl.week.games || [], _pl.week.myPicks || []);
    _pl.order = [...(_pl.week.games || [])]
        .sort((a, b) => (_pl.confidence[b.id] || 0) - (_pl.confidence[a.id] || 0) || a.kickoffAt - b.kickoffAt)
        .map((game) => game.id);
}

function _plWeekOptions(week) {
    const rounds = { WC: 'Wild Card', DIV: 'Divisional', CON: 'Conference Championships', SB: 'Super Bowl' };
    const options = (week.availableWeeks || []).map((entry) => {
        const label = entry.round && rounds[entry.round]
            ? rounds[entry.round]
            : 'Week ' + entry.week;
        const selected = entry.seasonType === week.seasonType && entry.week === week.week;
        return '<option value="' + entry.seasonType + ':' + entry.week + '"' +
            (selected ? ' selected' : '') + '>' + _escHtml(label) + '</option>';
    });
    return options.join('') || '<option value="">No weeks synced yet</option>';
}

function _plWeekLabel(week) {
    if (!week || week.week == null) return 'No week synced yet';
    const rounds = { WC: 'Wild Card', DIV: 'Divisional', CON: 'Conference Championships', SB: 'Super Bowl' };
    if (week.round && rounds[week.round]) return week.season + ' Playoffs · ' + rounds[week.round];
    const type = week.seasonType === 3 ? 'Postseason' : week.seasonType === 1 ? 'Preseason' : 'Regular season';
    return week.season + ' ' + type + ' · Week ' + week.week;
}

function _plFreezeText(game) {
    if (!game.freezeAt) return '';
    return new Date(game.freezeAt).toLocaleString([], {
        timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit',
    }) + ' ET';
}

function _plSpreadText(game) {
    if (game.spreadHome == null) {
        return 'No line yet' + (game.freezeAt ? ' · freezes ' + _plFreezeText(game) : '');
    }
    const line = game.spreadDetails || (game.spreadHome === 0 ? 'PK'
        : (game.spreadHome < 0 ? game.homeTeam : game.awayTeam) + ' -' + Math.abs(game.spreadHome));
    if (game.spreadFrozenAt) return line + ' (frozen)';
    return line + ' (provisional · freezes ' + _plFreezeText(game) + ')';
}

// Last successful sync check, with date (round-3 item 6): a bare time
// reads as fresh a day later. Stale past 3h — dispatches run every 10
// minutes and the timestamp write is throttled to hourly, so 3h means
// several checks in a row did not land.
function _plSyncText(syncedAt, now) {
    if (!syncedAt) return { text: 'not checked yet', stale: true };
    const when = new Date(syncedAt).toLocaleString([], {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });
    return { text: 'checked ' + when, stale: (now || Date.now()) - syncedAt > 3 * 3600e3 };
}

function _plKickoffText(game) {
    return new Date(game.kickoffAt).toLocaleString([], {
        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    });
}

function _plGameRow(game, index, total) {
    const settings = _pl.league.settings || {};
    const confidence = _pl.confidence[game.id];
    const gamesById = new Map((_pl.week.games || []).map((g) => [g.id, g]));
    const neighborLocked = (delta) => {
        const neighbor = gamesById.get(_pl.order[index + delta]);
        return !neighbor || neighbor.locked;
    };
    const picked = _pl.selections[game.id];
    const myPick = (_pl.week.myPicks || []).find((pick) => pick.gameId === game.id);
    const pill = game.status === 'final'
        ? '<span class="pk-pill pk-final">Final</span>'
        : game.status === 'live'
            ? '<span class="pk-pill pk-live">Live</span>'
            : game.locked
                ? '<span class="pk-pill pk-final">Locked</span>'
                : '<span class="pk-pill pk-pre">Open</span>';
    const score = game.homeScore == null || game.awayScore == null
        ? ''
        : ' · ' + _escHtml(game.awayTeam) + ' ' + _escHtml(game.awayScore) +
          ' @ ' + _escHtml(game.homeTeam) + ' ' + _escHtml(game.homeScore);
    const missed = game.locked && !myPick && settings.confidence
        ? '<div class="pl-muted">No pick · spent ' + _escHtml(confidence) + '</div>'
        : '';
    const result = myPick?.result
        ? '<div class="' + (myPick.result === 'win' ? 'pk-result-correct' : myPick.result === 'loss' ? 'pk-result-wrong' : '') + '">' +
            _escHtml(myPick.result) + ' · ' + _escHtml(myPick.points ?? 0) + ' pts</div>'
        : '';
    const atsUnfrozen = settings.mode === 'ats' && !game.spreadFrozenAt && !game.locked;
    const teamButton = (side, abbr, name) =>
        '<button type="button" class="pk-team' + (picked === side ? ' pk-picked' : '') + '"' +
            ' data-game-id="' + _escHtml(game.id) + '" data-side="' + side + '"' +
            (game.locked || atsUnfrozen ? ' disabled' : '') + ' aria-pressed="' + (picked === side) + '">' +
            _escHtml(abbr) + '<span class="pl-team-name">' + _escHtml(name || '') + '</span></button>';
    return '<li class="pk-row pl-game-row" data-row-game="' + _escHtml(game.id) + '">' +
        '<div class="pk-conf">' +
            (settings.confidence ? '<span>' + confidence + (game.multiplier > 1 ? ' \u00d7' + game.multiplier : '') + '</span>' +
                '<div class="pk-conf-arrows">' +
                    '<button type="button" data-move="-1" data-game-id="' + _escHtml(game.id) + '" ' + (game.locked || neighborLocked(-1) ? 'disabled' : '') + ' aria-label="More confident">&#9650;</button>' +
                    '<button type="button" data-move="1" data-game-id="' + _escHtml(game.id) + '" ' + (game.locked || neighborLocked(1) ? 'disabled' : '') + ' aria-label="Less confident">&#9660;</button>' +
                '</div>' : '<span>' + (game.multiplier || 1) + '</span>') +
        '</div>' +
        '<div>' + pill +
            '<div class="pk-matchup">' +
                teamButton('away', game.awayTeam, game.awayName) +
                '<span class="pk-at">@</span>' +
                teamButton('home', game.homeTeam, game.homeName) +
            '</div>' +
            '<div class="pk-line">' + _escHtml(_plKickoffText(game)) + ' · ' +
                _escHtml(settings.mode === 'su' ? 'Straight-up' : _plSpreadText(game)) + score + '</div>' +
        '</div>' +
        '<div class="pk-meta">' + result + missed + '</div>' +
    '</li>';
}

function _plStandingsTable(title, rows) {
    const body = (rows || []).map((row) =>
        '<tr><td class="num">' + _escHtml(row.rank) + '</td><td>' + _escHtml(row.displayName) + '</td>' +
        '<td class="num">' + _escHtml(row.points) + '</td>' +
        '<td class="num">' + _escHtml(row.wins) + '-' + _escHtml(row.losses) + '-' + _escHtml(row.pushes) + '</td>' +
        '<td class="num">' + _escHtml(row.picksMade) + '</td></tr>'
    ).join('');
    return '<section class="pl-panel"><h3>' + _escHtml(title) + '</h3>' +
        '<div class="pl-table-wrap"><table class="pk-season-table"><thead><tr>' +
        '<th>#</th><th>Member</th><th>Points</th><th>W-L-P</th><th>Picks</th>' +
        '</tr></thead><tbody>' + (body || '<tr><td colspan="5">No graded picks yet.</td></tr>') +
        '</tbody></table></div></section>';
}

function _plVisiblePicksHtml() {
    const picks = _pl.week.visiblePicks || [];
    if (!picks.length) return '';
    const games = new Map((_pl.week.games || []).map((game) => [game.id, game]));
    const byMember = new Map();
    picks.forEach((pick) => {
        if (!byMember.has(pick.userId)) byMember.set(pick.userId, []);
        byMember.get(pick.userId).push(pick);
    });
    const sections = [...byMember.values()].map((memberPicks) => {
        const name = memberPicks[0]?.displayName || 'Member';
        const lines = memberPicks.map((pick) => {
            const game = games.get(pick.gameId);
            if (!game) return '';
            const team = pick.selection === 'home' ? game.homeTeam : game.awayTeam;
            return '<li>' + _escHtml(team) +
                (pick.confidence != null ? ' · ' + _escHtml(pick.confidence) : '') +
                (pick.result ? ' · ' + _escHtml(pick.result) + ' (' + _escHtml(pick.points ?? 0) + ')' : '') +
            '</li>';
        }).join('');
        return '<div><h4>' + _escHtml(name) + '</h4><ul class="pl-pick-list">' + lines + '</ul></div>';
    }).join('');
    return '<section class="pl-panel"><h3>Locked picks</h3>' +
        '<p class="pl-muted">Other members\u2019 picks appear only after each game locks.</p>' +
        '<div class="pl-breakdown">' + sections + '</div></section>';
}

function _plRenderLeague(message, focusSelector) {
    const league = _pl.league;
    const week = _pl.week || { games: [] };
    const gamesById = new Map((week.games || []).map((game) => [game.id, game]));
    const orderedGames = _pl.order.map((id) => gamesById.get(id)).filter(Boolean);
    const settings = league.settings || {};
    _plShell(`
        <button type="button" class="pl-back" id="plBack">&larr; My leagues</button>
        <div class="pl-head">
            <div>
                <p class="eyebrow">Private league</p>
                <h2>${_escHtml(league.name)}</h2>
                <p class="pl-muted">${_escHtml(league.season)} NFL${settings.scope === 'playoffs' ? ' · Playoffs only' : ''} · ${settings.mode === 'su' ? 'Straight-up' : 'Against the spread'}${settings.confidence ? ' · Confidence points' : ''}</p>
            </div>
            ${league.inviteCode ? '<div class="pl-invite"><span>Invite code</span><strong>' + _escHtml(league.inviteCode) + '</strong></div>' : ''}
        </div>
        ${message ? '<div class="pl-notice" role="status">' + _escHtml(message) + '</div>' : ''}
        <form class="pk-controls pl-week-controls" id="plWeekForm">
            <label>Week
                <select id="plWeekSelect">${_plWeekOptions(week)}</select>
            </label>
            <button type="submit">Load</button>
        </form>
        <div class="pk-summary"><div class="pk-summary-top">
            <span><b>${_escHtml(_plWeekLabel(week))}</b></span>
            <span>${orderedGames.length} games</span>
            <span>${week.dataCredit ? '<a class="pl-credit" href="' + _escHtml(week.dataCredit.url) + '" target="_blank" rel="noopener">' + _escHtml(week.dataCredit.label) + '</a>' : ''} · ${_escHtml(_plSyncText(week.syncedAt).text)}</span>
        </div>${week.syncError ? '<p class="pl-muted">Sync failed (' + _escHtml(week.syncError) + '); showing the last synced sheet.</p>' : _plSyncText(week.syncedAt).stale ? '<p class="pl-muted">Sync data may be stale; lines and scores update when the next check lands.</p>' : ''}</div>
        ${orderedGames.length
            ? '<ol class="pk-list">' + orderedGames.map((game, index) => _plGameRow(game, index, orderedGames.length)).join('') + '</ol>' +
              '<div class="pl-save-row"><button type="button" class="pl-primary" id="plSavePicks">Save picks</button>' +
              '<span class="pl-muted" id="plSaveStatus">Picks lock server-side at each kickoff.</span></div>'
            : '<div class="pl-panel pl-empty"><h3>No games synced for this week</h3><p>Load a week with scheduled NFL games, or try again after the slate is posted.</p></div>'}
        ${_plTiebreakerHtml(week)}
        <div class="pl-two-col">
            ${_plStandingsTable('Weekly standings', week.weeklyStandings)}
            ${_plStandingsTable('Season standings', week.seasonStandings)}
        </div>
        ${_plVisiblePicksHtml()}
        <section class="pl-panel"><h3>Members</h3><ul class="pl-members">
            ${_pl.members.map((member) => '<li>' + _escHtml(member.displayName) +
                ' <span class="pl-muted">' + _escHtml(member.role) + '</span>' +
                (league.role === 'commissioner' && member.role !== 'commissioner'
                    ? ' <button type="button" class="pl-remove" data-remove-member="' +
                      _escHtml(member.userId) + '" data-remove-name="' + _escHtml(member.displayName) +
                      '">Remove</button>'
                    : '') +
                '</li>').join('')}
        </ul>
        ${league.role === 'commissioner' ? '<p class="pl-muted">Removing a member keeps their picks on record and generates a new invite code.</p>' : ''}
        </section>`);

    document.getElementById('plBack')?.addEventListener('click', loadNFLLeagues);
    document.getElementById('plWeekForm')?.addEventListener('submit', _plLoadWeek);
    document.querySelectorAll('.pl-game-row .pk-team').forEach((el) => {
        el.addEventListener('click', () => {
            _pl.selections[el.dataset.gameId] = el.dataset.side;
            _plRenderLeague(null,
                '.pl-game-row .pk-team[data-game-id="' + el.dataset.gameId +
                '"][data-side="' + el.dataset.side + '"]');
        });
    });
    document.querySelectorAll('[data-move]').forEach((el) => {
        el.addEventListener('click', () => _plMove(el.dataset.gameId, Number(el.dataset.move)));
    });
    document.getElementById('plSavePicks')?.addEventListener('click', _plSavePicks);
    document.getElementById('plSaveTiebreaker')?.addEventListener('click', _plSaveTiebreaker);
    document.querySelectorAll('[data-remove-member]').forEach((el) => {
        el.addEventListener('click', () => _plRemoveMember(el.dataset.removeMember, el.dataset.removeName));
    });
    // Re-rendering must not drop keyboard focus to <body> (review item 16).
    if (focusSelector) {
        const target = document.querySelector(focusSelector);
        if (target && !target.disabled) target.focus();
    }
}

function _plTiebreakerHtml(week) {
    if (week.seasonType !== 3 || !week.tiebreaker) return '';
    const tb = week.tiebreaker;
    const guesses = (tb.guesses || []).length
        ? '<ul class="pl-members">' + tb.guesses.map((g) =>
            '<li>' + _escHtml(g.displayName) + ' <span class="pl-muted">' +
            (g.guess == null ? 'no guess' : _escHtml(g.guess)) + '</span></li>').join('') + '</ul>'
        : '';
    return '<section class="pl-panel"><h3>Super Bowl tiebreaker</h3>' +
        '<p class="pl-muted">Guess the total points scored in the Super Bowl. Closest guess breaks ' +
        'a standings tie. Guesses stay hidden until kickoff.' +
        (tb.actualTotal != null ? ' Actual total: <b>' + _escHtml(tb.actualTotal) + '</b>.' : '') + '</p>' +
        (tb.locked
            ? '<p>Your guess: <b>' + (tb.myGuess == null ? 'none' : _escHtml(tb.myGuess)) + '</b> (locked)</p>'
            : '<label class="pl-tiebreaker-label">Total points <input class="pl-tiebreaker-input" id="plTiebreaker" type="number" min="0" max="200" step="1" value="' +
              _escHtml(tb.myGuess ?? '') + '"></label> ' +
              '<button type="button" class="pl-primary" id="plSaveTiebreaker">Save guess</button> ' +
              '<span class="pl-muted" id="plTiebreakerStatus"></span>') +
        guesses + '</section>';
}

function _plMove(gameId, delta) {
    const index = _pl.order.indexOf(gameId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= _pl.order.length) return;
    const games = new Map((_pl.week.games || []).map((game) => [game.id, game]));
    const otherId = _pl.order[target];
    if (games.get(gameId)?.locked || games.get(otherId)?.locked) return;
    [_pl.confidence[gameId], _pl.confidence[otherId]] =
        [_pl.confidence[otherId], _pl.confidence[gameId]];
    _pl.order = [..._pl.order].sort((a, b) =>
        (_pl.confidence[b] || 0) - (_pl.confidence[a] || 0) ||
        (games.get(a)?.kickoffAt || 0) - (games.get(b)?.kickoffAt || 0));
    // Moving to the top/bottom disables the clicked arrow; focus the other
    // one instead of dropping focus to <body> (round-3 item 8).
    const atEdge = delta < 0 ? _pl.order[0] === gameId : _pl.order[_pl.order.length - 1] === gameId;
    _plRenderLeague(null, '[data-move="' + (atEdge ? -delta : delta) + '"][data-game-id="' + gameId + '"]');
}

async function _plLoadWeek(event) {
    event.preventDefault();
    const [seasonType, week] = String(document.getElementById('plWeekSelect')?.value || '').split(':');
    const params = new URLSearchParams();
    if (seasonType) params.set('seasonType', seasonType);
    if (week) params.set('week', week);
    _plShell('<div class="pk-status">Loading week…</div>');
    try {
        const data = await _plApi('/api/leagues/' + encodeURIComponent(_pl.league.id) + '/week?' + params.toString());
        _pl.league = data.league;
        _plSetWeek(data.week);
        _plRenderLeague();
    } catch (error) {
        _plShell('<div class="pk-status err">' + _escHtml(_plErrorText(error)) + '</div>');
        if (window.Logger) Logger.warn('league week load failed', error, 'NFL');
    }
}

async function _plSavePicks() {
    if (_pl.busy) return;
    const settings = _pl.league.settings || {};
    const games = new Map((_pl.week.games || []).map((game) => [game.id, game]));
    const picks = _pl.order
        .map((gameId) => ({
            gameId,
            selection: _pl.selections[gameId],
            confidence: settings.confidence ? _pl.confidence[gameId] : null,
        }))
        .filter((pick) => pick.selection && !games.get(pick.gameId)?.locked);
    const status = document.getElementById('plSaveStatus');
    if (!picks.length) {
        if (status) status.textContent = 'Pick at least one unlocked game first.';
        return;
    }
    _pl.busy = true;
    if (status) status.textContent = 'Saving…';
    try {
        await _plApi('/api/leagues/' + encodeURIComponent(_pl.league.id) + '/picks', {
            method: 'PUT',
            body: JSON.stringify({ picks }),
        });
        await _plReloadWeek('Picks saved.');
    } catch (error) {
        if (status) status.textContent = _plErrorText(error);
        if (window.Logger) Logger.warn('league picks save failed', error, 'NFL');
    } finally {
        _pl.busy = false;
    }
}

async function _plSaveTiebreaker() {
    if (_pl.busy) return;
    const input = document.getElementById('plTiebreaker');
    const status = document.getElementById('plTiebreakerStatus');
    const value = input?.value === '' ? null : Number(input?.value);
    if (value == null || !Number.isInteger(value) || value < 0 || value > 200) {
        if (status) status.textContent = 'Enter a whole number from 0 to 200.';
        return;
    }
    _pl.busy = true;
    if (status) status.textContent = 'Saving…';
    try {
        await _plApi('/api/leagues/' + encodeURIComponent(_pl.league.id) + '/picks', {
            method: 'PUT',
            body: JSON.stringify({ picks: [], tiebreakerTotal: value }),
        });
        await _plReloadWeek('Tiebreaker guess saved.');
    } catch (error) {
        if (status) status.textContent = _plErrorText(error);
        if (window.Logger) Logger.warn('tiebreaker save failed', error, 'NFL');
    } finally {
        _pl.busy = false;
    }
}

async function _plRemoveMember(userId, displayName) {
    if (_pl.busy) return;
    if (!window.confirm('Remove ' + displayName + ' from the league? Their picks stay on record and a new invite code is generated.')) return;
    _pl.busy = true;
    try {
        const data = await _plApi(
            '/api/leagues/' + encodeURIComponent(_pl.league.id) +
            '/members/' + encodeURIComponent(userId),
            { method: 'DELETE' },
        );
        await _plOpenLeague(_pl.league.id,
            displayName + ' removed. New invite code: ' + data.inviteCode);
    } catch (error) {
        window.alert(_plErrorText(error));
        if (window.Logger) Logger.warn('member removal failed', error, 'NFL');
    } finally {
        _pl.busy = false;
    }
}

// Reload the week currently on screen (saving week 16 must not bounce the
// user back to the default week — review item 7).
async function _plReloadWeek(message) {
    const params = new URLSearchParams();
    if (_pl.week?.seasonType != null) params.set('seasonType', _pl.week.seasonType);
    if (_pl.week?.week != null) params.set('week', _pl.week.week);
    const data = await _plApi('/api/leagues/' + encodeURIComponent(_pl.league.id) +
        '/week?' + params.toString());
    _pl.league = data.league;
    _plSetWeek(data.week);
    _plRenderLeague(message);
}
