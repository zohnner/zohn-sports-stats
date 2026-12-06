# NCAAF College Football Playoff page — design

Date: 2026-12-06 (Selection Day). Owner-approved scope: a rules-based projection plus a live bracket, both this season. A pick-every-game simulator and Monte Carlo odds wait until next season.

## Why

SportStrata has no CFP surface. The committee ranking is a third tab on Rankings, rendered like the AP poll, with no seeding, no reason a team is in, and no bracket. Competitors split into four groups: hand-picked projection articles (ESPN, CBS, Bleacher Report, Covers), "if the season ended today" brackets built from the committee ranking (playoffpicture.org), pick-every-game simulators (PFN, FantasyHQ, CFB Labs, A to Z Sports), and bracket makers (Albert Master, CFB Maniac, Brackify). Our angle is the house one: every seed traces to the committee ranking and a named rule, and once the field is set, a real bracket with live scores that links into the existing game viewer through the title game (Jan 25, 2027).

## Verified facts this design rests on (2026-12-05/06)

- **Format, 2026 season** (confirmed 2026-12-06 against https://collegefootballplayoff.com/sports/2024/5/29/12-team-format; autos ranked outside the top 12 are seeded last, in ranking order): 12 teams. Automatic bids go to the SEC, Big Ten, Big 12 and ACC champions, plus the highest-ranked team from the American, Conference USA, MAC, Mountain West, Pac-12 and Sun Belt *whether or not it won its conference*. Notre Dame gets an automatic bid if it is ranked 12th or better. The remaining spots are at-large, filled in ranking order. Seeds follow the committee ranking exactly; seeds 1-4 get byes; first round is 5v12, 6v11, 7v10, 8v9 on campus at the higher seed; no reseeding. 2027 reportedly expands to 24 teams (rules not published).
- **ESPN `/rankings`** (verified): the "Playoff Committee Rankings" poll has 25 entries, each with `team.id`, `team.abbreviation`, `conference` (a string: `SEC`, `Big 12`, `FBS Indep.` …), `team.groups.id`, `recordSummary`, and a `firstRoundBye` boolean (all false in Week 14).
- **Conference title games** (verified): on the `groups=80` scoreboard each has `notes[0].headline` like `SEC Championship` / `Edward Jones Big 12 Championship`, a `winner` flag, and `state: post`. All ten were final by Dec 6: UGA (SEC), UTAH (Big 12), WAKE (ACC), IU (Big Ten), plus the six G6 leagues. Championship week is not fixed (week 14 in 2026, week 15 in 2025), so the loader reads the last two regular-season weeks from ESPN's calendar. ESPN sends `conferenceCompetition: false` on title games, so they are matched by headline.
- **CFP games** (verified on the 2025 season): `seasontype=3&week=999&dates=<season>&groups=80` returns all 11 games. Each has `notes[0].headline` naming the round and bowl ("College Football Playoff Quarterfinal at the Rose Bowl…"), and competitor `curatedRank.current` equals the seed (2025: JMU, committee #24, shows 12).
- **Edge case already live:** no Group of Six team is in the Week 14 public Top 25.

## Units

### 1. `js/cfpBracket.js` — pure rules, no DOM, no fetch

Global `CFP`, loaded after `ncaaf.js`. Exports for tests via the same `module.exports` guard other pure files use.

- `CFP.FORMATS[season]` — per-season format table. 2026 entry: `size 12`, `byes 4`, `powerConfs`, `g6Confs`, `g6NeedsTitle: false`, `notreDameMaxRank: 12`, first-round pairs, quarterfinal pairing (1←8/9, 2←7/10, 3←6/11, 4←5/12), semifinal pairing (1-side vs 4-side, 2-side vs 3-side; matches the real 2025 bracket). A season with no entry gets no projection (the page says the format for that season isn't loaded); the live bracket still renders from games.
- `CFP.champions(games, format)` — reads title games (headline ends in `Championship`, matched to a conference by name) and returns `{ [conf]: { team, final: bool } }`. A title game not yet final yields no champion for that conference.
- `CFP.project(ranking, champions, format)` returns `{ field, firstOut, bumped, pending }`:
  - Power conference with a final champion → auto bid "Auto bid: SEC champion". Without one (November projections) → the conference's highest-ranked team, labeled "Projected: leads the SEC in the committee ranking". A champion outside the Top 25 is still in, as an unranked entry.
  - G6 → highest-ranked team from `g6Confs`. If none is in the Top 25, a placeholder entry "Highest-ranked Group of Six team (outside the committee's public Top 25)" and a `pending` note. Never guess a team.
  - Notre Dame (independent, by team id) → auto bid when rank ≤ `notreDameMaxRank`.
  - At-large → fill the remaining spots in ranking order.
  - Seeds: sort the field by committee rank, unranked entries and placeholders last; top 4 marked `bye`.
  - `firstOut`: the next four ranked teams not in the field. `bumped`: teams ranked inside the top 12 but left out because of auto bids.
- `CFP.bracket(field, playoffGames, format)` — places games into slots (R1 ×4, QF ×4, SF ×2, Final) by seed, using `curatedRank` as seed and the field from `project` as fallback. Each slot carries teams, scores, state, start time, bowl/venue from the headline, and game id. A slot whose game ESPN hasn't scheduled shows "Winner of 8/9" style text. A game it can't place is logged, not forced.

### 2. Data (in `js/ncaaf.js`)

- `fetchNCAAFRankings` keeps `id` and `conference` on each rank entry (additive).
- `_cfpTitleGames(season, calendar)` — the last two regular-season weeks from ESPN's calendar, newest first, kept to title games (`CFP.isTitleGame`); memory-only cache.
- `fetchNCAAFPlayoffGames(season)` — `fetchNCAAFScoreboard({ seasontype: 3, week: 999, season })`; the mapper gains `headline` and `seed` (additive).
- All through `espnNCAAFFetch`, so the D-176 browser fallback applies.

### 3. View `ncaaf-playoff` — `displayNCAAFPlayoff()` in `js/ncaaf.js`

Mode follows the data, not the calendar: CFP games with teams → **Live bracket**; else a committee ranking exists → **Projection**; else the offseason state.

- Header: "College Football Playoff", mode chip (Projection · committee ranking Week N / Official bracket), `freshnessHtml` receipt.
- Bracket: four columns (First round, Quarterfinals, Semifinals, Championship) on desktop; stacked by round on phones. Seed + logo + abbr + score per row; byes shown in the quarterfinal column. Cells link to `ncaaf-game-{id}`. Team identity in borders/logos only, state in badges (DESIGN.md).
- Field table: seed, team, record, committee rank, how in. Then "First four out" and "Bumped by an auto bid".
- Projection copy states the rule source and that the committee announces the field; the official bracket replaces it automatically when ESPN posts the games.
- Live refresh: `setupNCAAFLivePolling` re-renders this view when a CFP game is live.
- Styles: `.cfp-*` section in `css/components.css`, tokens only.

### 4. Small touches elsewhere

- Rankings, committee tab: an In / Bye / Out chip per row from `CFP.project`, and a link to the playoff page.
- Nav: "Playoff" in NCAAF sub-nav, menu, and `_PAGE_META`/title map; `ncaafViews` hash allowlist; command palette picks it up from `SUB_NAV_TABS` automatically.

### 5. Crawlable page `/ncaaf/playoff`

`functions/ncaaf/playoff.js`, following `functions/nfl/pickem.js`: a format explainer that is true all year (how the 12 are chosen, byes, dates) plus the committee's current top 12 when `readSource` gets ESPN (it usually won't while ESPN blocks Cloudflare), `__SS_ROUTE = 'ncaaf-playoff'`. The edge does not re-implement the rules; the SPA renders the projection. Wire `failSafeRoute`/path map in `functions/_shell.js`, `_viewPath`, and `tools/gen-sitemap.cjs`. `/ncaaf/*` is already in `_routes.json`.

### 6. Contracts

- `ncaaf-rankings`: committee poll entries carry `team.id` and `conference`.
- New `ncaaf-cfp-games`: `seasontype=3&week=999` events carry a CFP headline and competitor `curatedRank.current` 1-12; pinned to the 2025 season when the current one has none. Add `sources` patterns.

## Testing

`tests/cfpBracket.test.js`, with trimmed real fixtures:
- 2026 Week 14 committee ranking + this weekend's title games → auto bids UGA, UTAH, WAKE, IU; Notre Dame in; G6 placeholder at seed 12 with a `pending` note; correct `firstOut` and `bumped`.
- 2025 CFP week-999 scoreboard → `bracket` reproduces the real 2025 matchups (IU-1 vs ALA in the Rose, ORE-5 vs IU in the Peach semifinal, title game MIA vs IU).
- Edge cases: unranked power champion, title game not yet final (projected champion), Notre Dame at 13, a season with no `FORMATS` entry.
- Route round-trip for `ncaaf/playoff` via the existing `_viewPath`/`failSafeRoute` test; `bootTdz`, manifest and asset-version checks.

## Ship list

New file means `index.html` + `sw.js` STATIC_ASSETS, `node tools/asset-version.cjs --bump`. CLAUDE.md Key Files row + NCAAF Sport Focus line; DECISIONS.md entry (next free D-number, checked against origin/main and open PRs at commit time); GOALS.md calendar line. Local branch `feat/ncaaf-cfp-playoff` only; the owner pushes. After deploy, check the live page against the official bracket.

## Out of scope

Monte Carlo odds, pick-every-game simulator, bowl projections, CFP chips on team pages, 24-team format (until its rules are published).


## Redesign (2026-12-06, owner-approved)

The first version showed team names only. Owner-approved additions, with raw stats plus our own rating and schedule strength (labelled as ours) and no predicted winners:

- Drawn bracket: 7-column tree, the 1/4 half left to right and the 2/3 half right to left with the title game in the middle, connector lines as CSS pseudo-elements; round tabs at 1100px and below.
- Matchup card for the picked game (default: a live game, else the next scheduled one with both teams known): points per game, points allowed per game, margin per game, SportStrata rating, schedule-strength rank, record vs teams ranked at kickoff. Bars are scaled across the 12 playoff teams so they mean the same thing in every matchup. Game Center link when ESPN has the game and a team is known.
- Bubble strip: committee ranks 9 to 16 with in / out / bumped-by-auto-bid status and a top-12 divider; auto bids from below the window named underneath.
- Field table: conference, rank movement, margin bar, rating, schedule rank, vs-ranked record; on phones the stat columns fold into a line under the team.
- Data: `CFP.teamStats(games, ratings)` over the season results Power Rankings already fetches; ratings from `computeSRS` with the Power Rankings inputs and prior so the pages agree. Stats load after first paint and never block the bracket.
