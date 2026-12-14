// Pure pick'em rules shared by Pages Functions, the grading Worker, and tests.
// No database or network access belongs in this file.

export function normalizeLeagueSettings(input) {
	const raw = input && typeof input === 'object' ? input : {};
	const mode = raw.mode === 'su' ? 'su' : 'ats';
	const maxMembers = Number(raw.maxMembers);
	return {
		mode,
		confidence: raw.confidence !== false,
		// Playoff-only is the default scope (Zohn, 2026-12-13): the January
		// playoff pool is the launch use case, and mixing regular-season weeks
		// into season standings would bury the postseason (one 16-game week is
		// worth up to 136 confidence points vs 61 for the whole playoffs).
		// Full-season leagues opt in with scope: 'full'.
		scope: raw.scope === 'full' ? 'full' : 'playoffs',
		visibility: raw.visibility === 'public' ? 'public' : 'private',
		maxMembers: Number.isInteger(maxMembers) && maxMembers >= 2 && maxMembers <= 500 ? maxMembers : 100,
	};
}

export function parseLeagueSettings(value) {
	if (!value) return normalizeLeagueSettings({});
	if (typeof value === 'object') return normalizeLeagueSettings(value);
	try { return normalizeLeagueSettings(JSON.parse(value)); }
	catch { return normalizeLeagueSettings({}); }
}

// --- nflverse games.csv (the sync source; ESPN refuses Cloudflare, D-176) ---
//
// Sign convention, verified 2026-12-13 against the live file: nflverse
// `spread_line` is POSITIVE when the HOME team is favored (it always agrees
// with home_moneyline < 0; e.g. PIT at JAX spread_line +6.5 = JAX -6.5, and
// BUF at GB spread_line -2.5 = BUF -2.5). Our stored convention is the
// opposite: spreadHome < 0 means the home team is favored, and the home team
// covers when homeScore + spreadHome > awayScore. So spreadHome is the
// negation of spread_line. tests/pickemLeagues.test.js pins both directions.
export function spreadHomeFromNflverse(spreadLine) {
	if (spreadLine == null || spreadLine === '') return null;
	const line = Number(spreadLine);
	return Number.isFinite(line) ? -line : null;
}

// nflverse abbreviations -> the ESPN abbreviations the rest of the site uses
// (same map as functions/_nflverse.js).
const TO_ESPN_ABBR = { LA: 'LAR', WAS: 'WSH' };
export const espnAbbr = (abbr) => TO_ESPN_ABBR[abbr] || abbr;

const TEAM_NAMES = {
	ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BAL: 'Baltimore Ravens',
	BUF: 'Buffalo Bills', CAR: 'Carolina Panthers', CHI: 'Chicago Bears',
	CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns', DAL: 'Dallas Cowboys',
	DEN: 'Denver Broncos', DET: 'Detroit Lions', GB: 'Green Bay Packers',
	HOU: 'Houston Texans', IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars',
	KC: 'Kansas City Chiefs', LAC: 'Los Angeles Chargers', LAR: 'Los Angeles Rams',
	LV: 'Las Vegas Raiders', MIA: 'Miami Dolphins', MIN: 'Minnesota Vikings',
	NE: 'New England Patriots', NO: 'New Orleans Saints', NYG: 'New York Giants',
	NYJ: 'New York Jets', PHI: 'Philadelphia Eagles', PIT: 'Pittsburgh Steelers',
	SEA: 'Seattle Seahawks', SF: 'San Francisco 49ers', TB: 'Tampa Bay Buccaneers',
	TEN: 'Tennessee Titans', WSH: 'Washington Commanders',
};
export const teamName = (abbr) => TEAM_NAMES[abbr] || abbr;
export const isKnownTeam = (abbr) => Object.hasOwn(TEAM_NAMES, abbr);

// gameday/gametime in games.csv are US Eastern wall-clock. Kickoff locks are
// stored as UTC epoch ms, so convert with the America/New_York offset in
// force on that date (EST -5 in January, EDT -4 in September). Intl carries
// the DST rules in both workerd and Node; no hardcoded offset.
const ET_FORMAT = new Intl.DateTimeFormat('en-US', {
	timeZone: 'America/New_York', hourCycle: 'h23',
	year: 'numeric', month: '2-digit', day: '2-digit',
	hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function easternKickoffMs(gameday, gametime) {
	const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(gameday || ''));
	const time = /^(\d{1,2}):(\d{2})/.exec(String(gametime || ''));
	if (!day || !time) return null;
	const wallAsUtc = Date.UTC(+day[1], +day[2] - 1, +day[3], +time[1], +time[2]);
	// Offset of New York at the guessed instant, then correct once; the
	// correction cannot cross a DST boundary for NFL kickoff times (never
	// 02:00-03:00 local), so one iteration is exact.
	const parts = Object.fromEntries(
		ET_FORMAT.formatToParts(new Date(wallAsUtc)).map((part) => [part.type, part.value]),
	);
	const localAsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
	return wallAsUtc - (localAsUtc - wallAsUtc);
}

// Fixed weekly spread freeze (Zohn, 2026-12-13): Wednesday noon Eastern in
// the week of the game, playoffs included. One constant so the time is easy
// to change. Before the freeze the stored line is provisional and moves
// with the market; the first successful sync at/after the freeze locks it.
// A kickoff less than 24h after that Wednesday noon (e.g. a Wednesday
// Christmas game) freezes 24h before kickoff instead.
export const SPREAD_FREEZE = { weekday: 3, hourET: 12 }; // 3 = Wednesday

const ET_DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
	timeZone: 'America/New_York', weekday: 'short',
	year: 'numeric', month: '2-digit', day: '2-digit',
});
const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function freezeAtMs(kickoffAt) {
	const parts = Object.fromEntries(
		ET_DATE_FORMAT.formatToParts(new Date(kickoffAt)).map((part) => [part.type, part.value]),
	);
	const kickoffDateUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day);
	const daysBack = (WEEKDAY_INDEX[parts.weekday] - SPREAD_FREEZE.weekday + 7) % 7;
	let freezeDateUtc = kickoffDateUtc - daysBack * 86400e3;
	const toMs = (dateUtc) => {
		const d = new Date(dateUtc);
		const gameday = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
		return easternKickoffMs(gameday, `${SPREAD_FREEZE.hourET}:00`);
	};
	let freezeAt = toMs(freezeDateUtc);
	if (freezeAt >= kickoffAt) {
		freezeDateUtc -= 7 * 86400e3;
		freezeAt = toMs(freezeDateUtc);
	}
	if (kickoffAt - freezeAt < 24 * 3600e3) freezeAt = kickoffAt - 24 * 3600e3;
	return freezeAt;
}

export function spreadDetailsFor(spreadHome, homeTeam, awayTeam) {
	if (spreadHome == null) return null;
	if (spreadHome === 0) return 'PK';
	return `${spreadHome < 0 ? homeTeam : awayTeam} -${Math.abs(spreadHome)}`;
}

// games.csv has no status column, and an in-progress game can carry blank
// scores, so "scores present" alone is not proof of final. A game counts as
// final only with both scores AND at least FINAL_AFTER_MS since kickoff
// (a regulation game runs ~3h15; 4h covers overtime and delays). Grading
// re-derives from the stored scores on every run, so if nflverse later
// corrects a score, the next grade run self-corrects picks and standings.
export const FINAL_AFTER_MS = 4 * 60 * 60 * 1000;

export function nflverseGameStatus(row, kickoffAt, now = Date.now()) {
	const hasScores = row.home_score !== '' && row.home_score != null
		&& row.away_score !== '' && row.away_score != null;
	if (hasScores && now >= kickoffAt + FINAL_AFTER_MS) return 'final';
	if (hasScores || now >= kickoffAt) return 'live';
	return 'scheduled';
}

// Preseason is not synced (review item 6): no league picks it, and the
// file may not even carry it. season_type 1 stays reserved in the schema.
const SEASON_TYPE_BY_GAME_TYPE = { REG: 2, WC: 3, DIV: 3, CON: 3, SB: 3 };
export const PLAYOFF_ROUNDS = ['WC', 'DIV', 'CON', 'SB'];

// Playoff confidence multipliers (Zohn, 2026-12-13): confidence values stay
// 1..gameCount within a round, but each round's points scale up so late
// rounds stay live. Max points per round: WC 21 (6 games, x1), DIV 20
// (4 games, x2), CON 12 (2 games, x4), SB 8 (1 game, x8) — 61 total, with
// 20 still available after the divisional round. Without multipliers the
// rounds are worth 21/10/3/1 and a lead over 4 after DIV is uncatchable.
export const ROUND_MULTIPLIERS = { WC: 1, DIV: 2, CON: 4, SB: 8 };
export function roundMultiplier(round) {
	return ROUND_MULTIPLIERS[round] || 1;
}

// Pure: nflverse games.csv rows (objects) -> canonical pickem game rows.
// id is the stable nflverse game_id; the ESPN id is carried as espnId for
// cross-reference (it can be blank until a playoff matchup is set, so it
// cannot be the primary key without rekeying picks later).
export function parseNflverseGames(rows, now = Date.now()) {
	const games = [];
	for (const row of rows || []) {
		const seasonType = SEASON_TYPE_BY_GAME_TYPE[row.game_type];
		const season = Number(row.season);
		const week = Number(row.week);
		if (!row.game_id || !seasonType || !Number.isInteger(season) || !Number.isInteger(week)) continue;
		if (!row.home_team || !row.away_team) continue;
		const kickoffAt = easternKickoffMs(row.gameday, row.gametime);
		if (kickoffAt == null) continue;
		const homeTeam = espnAbbr(row.home_team);
		const awayTeam = espnAbbr(row.away_team);
		const spreadHome = spreadHomeFromNflverse(row.spread_line);
		const score = (value) => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
		games.push({
			id: String(row.game_id),
			espnId: row.espn ? String(row.espn) : null,
			sport: 'nfl',
			season,
			seasonType,
			week,
			round: PLAYOFF_ROUNDS.includes(row.game_type) ? row.game_type : null,
			homeTeam,
			awayTeam,
			homeName: teamName(homeTeam),
			awayName: teamName(awayTeam),
			kickoffAt,
			spreadHome,
			spreadDetails: spreadDetailsFor(spreadHome, homeTeam, awayTeam),
			freezeAt: freezeAtMs(kickoffAt),
			homeScore: score(row.home_score),
			awayScore: score(row.away_score),
			status: nflverseGameStatus(row, kickoffAt, now),
		});
	}
	return games;
}

// The week a league view should open on: the earliest (seasonType, week)
// group that is not entirely final-and-settled, else the last group synced.
export function currentWeekKey(games, now = Date.now()) {
	const groups = new Map();
	for (const game of games || []) {
		const key = `${game.seasonType}:${game.week}`;
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(game);
	}
	const ordered = [...groups.entries()]
		.map(([key, group]) => ({
			seasonType: group[0].seasonType,
			week: group[0].week,
			round: group[0].round || null,
			firstKickoff: Math.min(...group.map((g) => g.kickoffAt)),
			settled: group.every((g) => now >= g.kickoffAt + FINAL_AFTER_MS),
		}))
		.sort((a, b) => a.firstKickoff - b.firstKickoff);
	if (!ordered.length) return null;
	const current = ordered.find((group) => !group.settled) || ordered[ordered.length - 1];
	return { seasonType: current.seasonType, week: current.week, round: current.round };
}

// Default week for a league scope: playoff-only leagues open on the current
// postseason round and never default into a regular-season week, even while
// the regular season is still running.
export function defaultWeekForScope(games, scope, now = Date.now()) {
	const scoped = scope === 'playoffs'
		? (games || []).filter((game) => game.seasonType === 3)
		: games;
	return currentWeekKey(scoped, now);
}

export function gradePick({ selection, confidence, settings, game }) {
	if (!game || game.status !== 'final' || game.homeScore == null || game.awayScore == null) {
		return { result: null, points: null };
	}
	const normalized = parseLeagueSettings(settings);
	let margin;
	if (normalized.mode === 'ats') {
		// Only a frozen line grades. A provisional line that never froze
		// (no line existed before kickoff) leaves the pick ungraded rather
		// than grading against a number nobody could pick against.
		if (game.spreadHome == null || !Number.isFinite(Number(game.spreadHome))
			|| game.spreadFrozenAt == null) {
			return { result: null, points: null, ungradedReason: 'missing_spread' };
		}
		// Home covers when homeScore + spreadHome > awayScore.
		margin = (Number(game.homeScore) + Number(game.spreadHome)) - Number(game.awayScore);
	} else {
		margin = Number(game.homeScore) - Number(game.awayScore);
	}
	if (margin === 0) return { result: 'push', points: 0 };
	const winningSelection = margin > 0 ? 'home' : 'away';
	const won = selection === winningSelection;
	const value = (normalized.confidence ? Number(confidence) : 1) * roundMultiplier(game.round);
	return {
		result: won ? 'win' : 'loss',
		points: won && Number.isFinite(value) ? value : 0,
	};
}

export function compareStandings(a, b) {
	return (b.points - a.points)
		|| (b.wins - a.wins)
		|| (a.losses - b.losses)
		|| (a.pushes - b.pushes)
		|| ((a.tiebreakDistance ?? Infinity) - (b.tiebreakDistance ?? Infinity))
		|| String(a.displayName || '').localeCompare(String(b.displayName || ''));
}

export function rankStandings(rows) {
	const sorted = [...rows].sort(compareStandings);
	let previous = null;
	let previousRank = 0;
	return sorted.map((row, index) => {
		const tied = previous
			&& row.points === previous.points
			&& row.wins === previous.wins
			&& row.losses === previous.losses
			&& row.pushes === previous.pushes
			&& (row.tiebreakDistance ?? null) === (previous.tiebreakDistance ?? null);
		const rank = tied ? previousRank : index + 1;
		previous = row;
		previousRank = rank;
		return { ...row, rank };
	});
}

export function validateConfidence(picks, gameCount, enabled) {
	if (!enabled) return picks.every((pick) => pick.confidence == null);
	const seen = new Set();
	for (const pick of picks) {
		if (!Number.isInteger(pick.confidence) || pick.confidence < 1 || pick.confidence > gameCount) return false;
		if (seen.has(pick.confidence)) return false;
		seen.add(pick.confidence);
	}
	return true;
}
