#!/usr/bin/env node
// Pick'em sync source step, run in GitHub Actions (D-248 free-tier design).
//
// Cloudflare's free tier allows 10ms CPU per run and unzip+parse of
// nflverse games.csv.gz alone measures 37-100ms, so parsing lives here
// (public repo: standard runners are free) and only a small JSON payload
// crosses to Cloudflare. Started every 10 minutes by worker/heat-trigger.js
// dispatching .github/workflows/pickem-sync.yml — never a workflow
// schedule: (GitHub starts those ~8h late on this repo, D-222).
//
// Flow: GET the grade endpoint for the season, stored ETag/Last-Modified
// validators and whether clock work is due; conditionally download
// games.csv.gz; on 304 send a games-free check only when work is due
// (freeze / pending final / retry / stale check — the server runs freeze,
// final and grading from stored rows either way); on change, parse and POST
// current + next week plus recent finals that could still be corrected.
// The secret travels in a header only and is never logged (Actions logs on
// this repo are public).
import { gunzipSync } from 'node:zlib';
import { parseNflverseGames } from '../functions/_pickemCore.js';
import { nflverseSeason, seasonGameRows } from '../functions/_nflverse.js';

const SOURCE_URL = process.env.NFLVERSE_GAMES_URL
	|| 'https://github.com/nflverse/nflverse-data/releases/download/schedules/games.csv.gz';
const ENDPOINT = process.env.PICKEM_SYNC_URL || 'https://sportstrata.cc/api/leagues/grade';
const SECRET = process.env.PICKEM_GRADE_SECRET || '';
const DRY_RUN = process.env.DRY_RUN === 'true';
const RECENT_FINAL_MS = 10 * 24 * 60 * 60 * 1000;
const FINAL_AFTER_MS = 4 * 60 * 60 * 1000;

// Current + next week groups (by first kickoff) plus recent finals whose
// scores could still be corrected. Pure; exported for tests.
export function selectPayloadGames(games, now = Date.now()) {
	const groups = new Map();
	for (const game of games || []) {
		const key = `${game.seasonType}:${game.week}`;
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(game);
	}
	const ordered = [...groups.values()]
		.map((group) => ({
			group,
			firstKickoff: Math.min(...group.map((g) => g.kickoffAt)),
			settled: group.every((g) => now >= g.kickoffAt + FINAL_AFTER_MS),
		}))
		.sort((a, b) => a.firstKickoff - b.firstKickoff);
	const currentIndex = ordered.findIndex((entry) => !entry.settled);
	const start = currentIndex === -1 ? Math.max(ordered.length - 1, 0) : currentIndex;
	const selected = new Map();
	for (const entry of ordered.slice(start, start + 2)) {
		for (const game of entry.group) selected.set(game.id, game);
	}
	for (const game of games || []) {
		if (game.kickoffAt >= now - RECENT_FINAL_MS && game.kickoffAt <= now) {
			selected.set(game.id, game);
		}
	}
	return [...selected.values()]
		.sort((a, b) => a.kickoffAt - b.kickoffAt)
		.map((game) => ({
			id: game.id,
			espnId: game.espnId,
			seasonType: game.seasonType,
			week: game.week,
			round: game.round,
			homeTeam: game.homeTeam,
			awayTeam: game.awayTeam,
			kickoffAt: game.kickoffAt,
			spreadHome: game.spreadHome,
			homeScore: game.homeScore,
			awayScore: game.awayScore,
		}));
}

async function endpoint(method, body) {
	const res = await fetch(ENDPOINT, {
		method,
		headers: {
			'X-Pickem-Secret': SECRET,
			'Content-Type': 'application/json',
			'User-Agent': 'sportstrata-pickem-sync',
		},
		body: body == null ? undefined : JSON.stringify(body),
	});
	const text = await res.text();
	let json = null;
	try { json = JSON.parse(text); } catch { /* named below */ }
	if (!res.ok) {
		throw new Error(`grade endpoint ${method} ${res.status}: ${(json?.error || text).slice(0, 200)}`);
	}
	return json;
}

async function postWithRetry(body) {
	try {
		return await endpoint('POST', body);
	} catch (error) {
		// One retry for a transient edge/network failure; a 4xx is a bug in
		// the payload or the secret and retrying cannot fix it.
		if (/grade endpoint POST 4\d\d/.test(String(error.message))) throw error;
		await new Promise((resolve) => setTimeout(resolve, 5000));
		return endpoint('POST', body);
	}
}

async function main() {
	const now = Date.now();
	if (!SECRET && !DRY_RUN) throw new Error('PICKEM_GRADE_SECRET not configured');
	const status = SECRET
		? await endpoint('GET')
		: { season: nflverseSeason(new Date(now)), etag: null, lastModified: null, due: true, dueReasons: ['dry_run'] };
	const season = status.season;
	const headers = { 'User-Agent': 'sportstrata-pickem-sync' };
	if (status.etag) headers['If-None-Match'] = status.etag;
	if (status.lastModified) headers['If-Modified-Since'] = status.lastModified;
	const res = await fetch(SOURCE_URL, { headers });
	const etag = res.headers.get('etag') || status.etag || null;
	const lastModified = res.headers.get('last-modified') || status.lastModified || null;
	if (res.status === 304) {
		if (!status.due) {
			console.log(`pickem-sync: source unchanged, nothing due (${season})`);
			return;
		}
		console.log(`pickem-sync: source unchanged, clock work due: ${status.dueReasons.join(', ')}`);
		if (DRY_RUN) return;
		const result = await postWithRetry({ season, games: [], unchanged: true, etag, lastModified });
		console.log(`pickem-sync: check ingested ${JSON.stringify(result)}`);
		return;
	}
	if (!res.ok) throw new Error(`nflverse games.csv.gz: ${res.status}`);
	const text = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
	const games = selectPayloadGames(parseNflverseGames(seasonGameRows(text, season), now), now);
	console.log(`pickem-sync: source changed, ${games.length} games for ${season}`);
	if (DRY_RUN) {
		console.log('pickem-sync: dry run, nothing posted');
		return;
	}
	const result = await postWithRetry({ season, games, unchanged: false, etag, lastModified });
	console.log(`pickem-sync: ingested ${JSON.stringify(result)}`);
	if (result.gamesSkipped) {
		console.log(`pickem-sync: WARNING ${result.gamesSkipped} bad row(s) skipped: ${
			(result.skipped || []).map((row) => `${row.id || '(no id)'} ${row.error}`).join('; ')}`);
	}
}

if (import.meta.url === `file://${process.argv[1]}`) {
	main().catch(async (error) => {
		console.error(`pickem-sync FAILED: ${String(error?.message || error).slice(0, 300)}`);
		// Record the failure server-side so the UI shows it instead of going
		// silently stale. Best effort; the run still exits nonzero.
		if (SECRET && !DRY_RUN) {
			try {
				await endpoint('POST', {
					season: nflverseSeason(new Date()),
					error: String(error?.message || error).slice(0, 300),
				});
			} catch { /* endpoint unreachable too; stale warning covers it */ }
		}
		process.exit(1);
	});
}
