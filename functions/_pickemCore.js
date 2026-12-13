// Pure pick'em rules shared by Pages Functions, the grading Worker, and tests.
// No database or network access belongs in this file.

export function normalizeLeagueSettings(input) {
	const raw = input && typeof input === 'object' ? input : {};
	const mode = raw.mode === 'su' ? 'su' : 'ats';
	const maxMembers = Number(raw.maxMembers);
	return {
		mode,
		confidence: raw.confidence !== false,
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

// ESPN's odds object exposes `spread` from the home team's perspective.
// Verified live 2026-12-13: BUF at GB, details "BUF -2.5" (away favored),
// spread +2.5; PIT at JAX, details "JAX -6.5" (home favored), spread -6.5.
// Keep the sign convention explicit everywhere: spreadHome < 0 means the
// home team is favored.
export function spreadHomeFromOdds(odds) {
	if (!odds) return null;
	const spread = Number(odds.spread);
	return Number.isFinite(spread) ? spread : null;
}

export function parseScoreboard(data) {
	const season = Number(data?.season?.year);
	// Live scoreboard shape (verified 2026-12-13): top-level
	// `season: { type: 2, year: 2026 }` — type is a bare number here, while
	// `leagues[0].season.type` is an object. Accept both.
	const rawSeasonType = data?.season?.type;
	const seasonType = Number(rawSeasonType && typeof rawSeasonType === 'object' ? rawSeasonType.type : rawSeasonType);
	const week = Number(data?.week?.number);
	if (!Number.isInteger(season) || !Number.isInteger(seasonType) || !Number.isInteger(week)) {
		throw new Error('scoreboard missing season/week');
	}
	const games = [];
	for (const event of data.events || []) {
		const comp = event.competitions?.[0] || {};
		const competitors = comp.competitors || [];
		const home = competitors.find((c) => c.homeAway === 'home');
		const away = competitors.find((c) => c.homeAway === 'away');
		if (!event.id || !home?.team?.abbreviation || !away?.team?.abbreviation) continue;
		const kickoffAt = Date.parse(event.date || comp.date || '');
		if (!Number.isFinite(kickoffAt)) continue;
		const type = comp.status?.type || event.status?.type || {};
		const completed = type.completed === true || type.state === 'post';
		const inProgress = type.state === 'in';
		const score = (side) => {
			const n = Number(side.score);
			return Number.isFinite(n) ? n : null;
		};
		games.push({
			id: String(event.id),
			sport: 'nfl',
			season,
			seasonType,
			week,
			homeTeam: home.team.abbreviation,
			awayTeam: away.team.abbreviation,
			homeName: home.team.displayName || home.team.abbreviation,
			awayName: away.team.displayName || away.team.abbreviation,
			kickoffAt,
			spreadHome: spreadHomeFromOdds(comp.odds?.[0]),
			spreadDetails: comp.odds?.[0]?.details || null,
			homeScore: completed || inProgress ? score(home) : null,
			awayScore: completed || inProgress ? score(away) : null,
			status: completed ? 'final' : inProgress ? 'live' : 'scheduled',
		});
	}
	return { season, seasonType, week, games };
}

export function gradePick({ selection, confidence, settings, game }) {
	if (!game || game.status !== 'final' || game.homeScore == null || game.awayScore == null) {
		return { result: null, points: null };
	}
	const normalized = parseLeagueSettings(settings);
	let margin;
	if (normalized.mode === 'ats') {
		if (game.spreadHome == null || !Number.isFinite(Number(game.spreadHome))) {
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
	const value = normalized.confidence ? Number(confidence) : 1;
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
			&& row.pushes === previous.pushes;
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
