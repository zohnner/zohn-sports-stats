# SportStrata — Claude Code Instructions

**Keep this file short.** It loads into every session, scheduled run and subagent. Put history, bug narratives and "corrected on" notes in `DECISIONS.md`, never here. A Key Files row is one line: what the file is, the rule a reader would otherwise break, its tests. The long-form text this file held until 2026-12-12 is in `docs/claude/reference.md` (frozen, read on demand: grep it for a file name or D-number when you need the history behind a rule).

## Identity
**Brand:** SportStrata | **Tagline:** "Serious stats for serious fans". All user-facing text says "SportStrata", never "ZohnStats".
**Product:** free sports analytics site for broadcast professionals, fantasy players and data fans. Every core feature works fully signed-out, forever (D-034). An optional free account (D-031, additive only) syncs follows/prefs across devices; it is never required.

## Sport scope
Live, in scope for feature work: **MLB** (primary), **NFL** (D-012/D-014), **NCAAF** (D-042), **NCAAB** (D-052), **WNBA** (D-092), **NBA** (D-161, an ESPN rebuild, not the old Ball Don't Lie layer). **NHL is preview-only: do not propose NHL work unprompted.**

Known permanent gaps (no free data source, don't retry without a new paid source): NCAAF injuries and depth charts (D-125); Rankings for pro leagues (no poll exists). Gaps that are just unbuilt: NCAAB player detail (#117), NBA Playoff Picture, NCAAB crawlable team URLs, WNBA team page, a game list in the sitemap (D-274). **Docs here have gone stale before** (NCAAF leaders were "deferred" in this file for two months after they shipped): check the code, and the live site, before trusting a claim that something is missing.

## Response Standards
**Confidence flagging:** flag any claim you're less than 90% confident in. Say "I'm not sure about this" rather than stating uncertain things as fact.
**Push back on bad premises:** if the user's assumption is wrong or their approach has a real flaw, say so directly and explain why.
**Concrete recommendations:** when asked for a recommendation, pick one and defend it, unless the choice genuinely depends on information you don't have.
**Synthesize, don't compress:** a summary says what it means and the one thing to walk away with.
**Flag conflicting instructions** explicitly and ask which takes priority.
**Plain prose by default:** no bullets, headers or bold unless asked for or the content is genuinely a list or table.
**Distinctive voice:** no clichés, generic phrasing or AI-sounding sentences.
**Non-obvious examples:** specific and vivid, never placeholders.
**No repetition:** cut any sentence that repeats an idea already stated.
**Show reasoning** step by step on non-trivial problems.

## Architecture
Vanilla JS/CSS/HTML, ES2022+, no bundler, no framework, no build step. Scripts share global scope via classic `<script>` tags in `index.html`; there is no module system. Each file can reference globals from files loaded before it.

**Script load order** (verify against `index.html` if this drifts): `config.js` → `detailFrame.js` → `gameKit.js` → `teamPage.js` → `achievements.js` → `errorHandler.js` → `cache.js` → `schema.js` → `api.js` → `glossary.js` → `players.js` → `leaderboards.js` → `charts.js` → `statBuilder.js` → `mlbSeason.js` → `mlb.js` → `odds.js` → `scorecard.js` → `liveGame.js` → `shareCard.js` → `highlightCard.js` → `nflStatsTable.js` → `nfl.js` → `fieldViewer.js` → `nflLiveGame.js` → `nflStandings.js` → `nflTiebreakers.js` → `nflPathSolver.js` → `nflPlayoffPath.js` → `nflOdds.js` → `fantasy.js` → `nflPickem.js` → `pickemLeagues.js` → `sos.js` → `nhl.js` → `ncaaf.js` → `cfpBracket.js` → `ncaafLiveGame.js` → `ncaab.js` → `wnba.js` → `nba.js` → `bballGameMath.js` → `bballGameCenter.js` → `bballLiveGame.js` → `powerRankings.js` → `arcade.js` → `standings.js` → `db.js` → `query.js` → `search.js` → `visitBeacon.js` → `navigation.js` → `auth.js` → `news.js` → `newsletter.js` → `clips.js` → `gameStrata.js` → `scorebug.js` → `gameDay.js` → `homeLive.js` → `app.js` → `tonightsStakes.js`.

**Adding a js/css file** means updating BOTH `index.html` and `sw.js` STATIC_ASSETS (`tools/check-manifest.cjs` fails otherwise). Every css/js tag in `index.html` carries `?v=<N>` matching sw.js `CACHE_NAME`; bump both with `node tools/asset-version.cjs --bump` (D-238).

**Global state:** `AppState` (in `api.js`) holds runtime state: `currentSport` (`'mlb'|'nfl'|'nhl'|'ncaaf'|'ncaab'|'wnba'|'nba'`), `currentView`, and per-sport caches (`mlbTeams`, `mlbPlayers`, `mlbPlayerStats`, `mlbGames`, `mlbStandings`, `mlbLeaderSplits`, `mlbStatsGroup`, …). `MLB_SEASON` comes from `MLBSeason` (`js/mlbSeason.js`). NFL seasons come from the model in `js/nfl.js` (see NFL below). **Never hardcode a season year.**

## Key Files
One line each. Detail and history: `docs/claude/reference.md` and `DECISIONS.md`.

| File | Purpose |
|---|---|
| `DESIGN.md` | House style constitution (D-040). Visual review checks against it |
| `index.html` | Static shell: script load order, 3-row header, nav fallback markup, CSP `<meta>` |
| `js/config.js` | Shared utilities. `_escHtml`; `freshnessHtml(ts)` + `fetchedAt`/`noteFetched` (D-189/D-192: every new fetch wrapper must call `noteFetched`); `_matchupTeamColors` for any two-team chart; **`_espnFetch` (D-176) for every ESPN proxy call** (browser fallback while ESPN blocks Cloudflare, proxy breaker, 200 ms proxy head start D-273). Tests: `tests/teamColors`, `nflPlayerFallback`, `espnProxyBreaker` |
| `js/api.js` | `AppState`; legacy BDL/NBA.com layer kept only for Arcade's "Who Am I?" |
| `js/navigation.js` | `navigateTo`, `navigateWithTransition`, `renderCurrentView`, `switchSport`, `_goSport`, `_applySportUI`, `_loadFromHash`, `_viewPath`; nav tables `SPORTS_META`/`SPORTS`/`SUB_NAV_TABS`/`MENU_TABS`/`BOTTOM_NAV_TABS` |
| `js/app.js` | Bootstrap, ticker, `loadHome()` (home hero, Today tabs, My Teams, Stories zone), sport landings `_renderSportLanding` |
| `js/cache.js` | `ApiCache` (TTL buckets; entries over 256K chars stay in memory only). Tests: `tests/apiCache` |
| `js/mlbSeason.js` + `functions/_mlbSeason.js` | MLB season and phase from statsapi (D-206). **Use `MLBSeason.phase()` for any in-season check; never a month rule.** Tests: `tests/mlbSeason` |
| `js/mlb.js` | All MLB logic: colors/logos, `mlbFetch`, views, `MLB_LEADER_CATS`, `_computeBattingRates`/`_computePitchingRates` |
| `js/liveGame.js` | MLB live game page (D-124): 6 tabs, one dispatcher `_renderActiveLgTab`; bases from `linescore.offense`, velocity from `pitchData.startSpeed` |
| `js/scorecard.js` / `js/shareCard.js` | Baseball scorecard; shareable PNG cards (`shareCardElement`) |
| `js/players.js` / `js/leaderboards.js` / `js/standings.js` | Dead NBA pages, kept only for `loadStatsForPlayers` (Arcade), `_buildPillControl` (MLB Leaders), `_parseStreak` (shared) |
| `js/statBuilder.js` / `js/math.min.js` | Formula builder (`mlb-builder`); math.js lazy-loaded, not in the chain |
| `js/search.js` | ⌘K command palette; `CmdRank.score` is the one ranking. Tests: `tests/cmdPalette` |
| `js/query.js` / `js/odds.js` | Ask Bar (D-039); MLB playoff odds Monte Carlo |
| `js/charts.js` | `StatsCharts`; call `destroyAll()` before re-rendering |
| `js/schema.js` / `js/errorHandler.js` / `js/glossary.js` / `js/arcade.js` / `js/db.js` | Response validation; error boundary + `Logger`; stat tooltips; mini-games; IndexedDB |
| `js/nfl.js` | NFL: season model, scores, teams, team page adapter, Stats page render |
| `js/nflStatsTable.js` | NFL Stats page logic (D-203); columns keyed `group.field`, never by label. Tests: `tests/nflStatsTable` |
| `js/nflLiveGame.js` | NFL game viewer (D-080): pregame preview vs live tabs re-chosen every poll; break card; WP chart. Tests: `tests/nflBreakCard`, `nflGameParity` |
| `js/nflPlayoffPath.js` + `js/nflPathSolver.js` + `js/nflTiebreakers.js` + `functions/nfl/playoff-path/` | NFL Playoff Path (D-268), `/nfl/playoff-path/{abbr}`: the official tiebreakers, a solver over every result left, and the page. **Say clinched or eliminated only from a proof that includes drawn games, or ESPN's `clincher`; an unsettled tiebreak is never a yes. No probabilities on this page.** First paint reads the daily `content/espn/nfl-playoff-path.json` only while no unfinished game has kicked off (D-271). Tests: `tests/nflTiebreakers`, `nflPathSolver`, `playoffPathPage`, `playoffPathSnapshot` |
| `js/nflOdds.js` | NFL playoff odds (D-267): seeded Monte Carlo of the games left, NFL tiebreakers through conference record, "What's at stake"; the Playoff Odds tab of NFL Standings, open while any team has games left (`nflOddsOpen`, from standings rows, not `_nflSeasonPhase`: Week 18 is in January). **Clinched/eliminated come from ESPN's `clincher`, never the sim.** Tests: `tests/nflOdds` |
| `js/fieldViewer.js` | Live football field in real pixels (D-174), NFL and NCAAF; NCAAF mounts it with `hashes: 'college'` and generated fields. Tests: `tests/fieldViewer`, `ncaafField` |
| `js/nhl.js` | NHL preview only |
| `js/ncaaf.js` | NCAAF: scores (**always `groups: 80`**, D-135), rankings, standings, teams, leaders + player detail, playoff page |
| `js/cfpBracket.js` | CFP rules, pure, keyed by season (D-247). Tests: `tests/cfpBracket` |
| `js/ncaafLiveGame.js` | NCAAF game viewer, cloned from NFL's; header rank from `/summary` `c.rank`; field via `FieldViewer` |
| `js/ncaab.js` | NCAAB: scores (**always `groups: 50`**), standings, teams, team page `ncaab-team-{id}` (in-app only, on NBA's cards), rankings, leaders (D-210), game via shared viewer. Tests: `tests/ncaabTeam` |
| `js/wnba.js` | WNBA: scores, standings, teams, leaders + player, playoff picture, game via shared viewer |
| `js/nba.js` | NBA (D-161): scores, standings, teams, team page keyed by ESPN abbr (`_nbaTeamKey` aliases), leaders + player, game log. **Never read ESPN `/teams` or `/teams/{id}` from the client** (no CORS). Tests: `tests/nbaTeam`, `nbaGameLog` |
| `js/bballLiveGame.js` + `js/bballGameCenter.js` + `js/bballGameMath.js` | Shared basketball game viewer (`_BLG_SPORTS`), Game Center, pure math. Path URLs `/{nba,ncaab,wnba}/game/{id}` from one edge template, `functions/_bballGame.js` (D-274). Tests: `tests/bballGameMath`, `bballGamePage` |
| `js/powerRankings.js` | Opponent-adjusted SRS (`computeSRS`), per-sport adapters `_PWR_SPORTS`, prior blend, ranked games, largest margins. Tests: `tests/powerRankings`, `rankedGames` |
| `js/detailFrame.js` / `js/gameKit.js` / `js/teamPage.js` | Shared detail header; shared game-center parts (`GameKit`, names no sport); team-page shell (`TeamPage`, may not name a sport). Tests: `tests/gameKit`, `teamPage` |
| `js/scorebug.js` | One scorebug and score card for every sport; `daySections` orders a Scores page; `Scorebug.fillTicker` is the one way to write the ticker; football vs basketball normalizers never cross. Tests: `tests/scorebug`, `tickerPregame` |
| `js/gameStrata.js` | Home score card's lead line, headline rules and team colors, pure (D-253); drawn by `Scorebug.cardParts`, scoring points fetched by `GameDay.pointsOf`/`loadPoints` (on-screen cards only, finals cached; MLB reads inning scores, no fetch, D-256). A record that misses the final score is never drawn as one. Tests: `tests/gameStrata` |
| `js/gameDay.js` + `css/gameDay.css` | Small moving parts (D-252): scores landing, header score strip, tab title, sport pill, row slide, swipe, share preview, scoreboard mode, and `renderSlate` (D-255), which draws every Scores page. **Animate only through its `animate()`, only for a change in the data.** Tests: `tests/gameDay` |
| `js/homeLive.js` | Pure home decisions: live sports, signature, `pickHero`, `leadWorthy`, `tightestRace`. Tests: `tests/homeLive` |
| `js/tonightsStakes.js` | Home "Tonight's Stakes", pure `compute`. Tests: `tests/tonightsStakes` |
| `js/news.js` | Shared News view + Stories fetch/render; `NEWS_SPORTS` must match `functions/api/news.js` `LEAGUES` |
| `js/newsletter.js` + `functions/api/newsletter.js` | Weekly email signup, double opt-in; links never act on GET (D-214). Tests: `tests/newsletter` |
| `js/auth.js` + `css/auth.css` | Accounts + the one follow system: `AuthState.follows`, `toggleFollow`, `renderFollowStar`. Gated calls get their token from `_takeTurnstileToken` (D-249). Tests: `tests/signInCheck` |
| `js/pickemLeagues.js` + `functions/api/leagues/` | Private NFL pick'em leagues (additive, account-only); nflverse sync parsed in GitHub Actions (D-248 free tier; `tools/pickem-sync.mjs` POSTs to secret-gated `functions/api/leagues/grade.js`, dispatched by `worker/heat-trigger.js`), frozen spread, server kickoff locks, audit log; ingest/grading in `functions/_pickemSync.js`. Tests: `tests/pickemLeagues`, `pickemRoutes`, `pickemClient`, `pickemPlayoffReplay` (real 2025 postseason, D-264), `pickemHealth` (hourly monitor, `grade?health=1`, D-265) |
| `js/visitBeacon.js` | Page-view payload helpers (D-183/D-237). Tests: `tests/visitBeacon` |
| `js/clips.js` | "Latest videos" rail, mirrors `tools/videos/rail.cjs`. Tests: `tests/videoRail` |
| `functions/api/mlb.js` | D1 edge cache proxy for statsapi + Savant |
| `functions/api/{nfl,ncaaf,ncaab,wnba,nba}.js` (+ `*standings`, `*stats`, `*athlete`) | Same-origin ESPN proxies, allowlisted paths, no keys |
| `functions/api/news.js` | ESPN news proxy, all six sports |
| `functions/api/follows.js` | Signed-in follows. **`VALID_SPORTS` must include every sport `renderFollowStar` is used for** (fails silently otherwise) |
| `functions/api/prefs.js` / `me.js` / `pushSubscribe.js` / `auth/[[route]].js` | Prefs; session info/export/delete; push subscriptions; better-auth |
| `functions/_session.js` | Who a request is from without building better-auth (D-257): one HMAC + one D1 query. **Every session-reading route uses `getSession(context)`; only `/api/auth/*` builds better-auth.** Keeps the readable `ss_signed_in` hint in step with the session cookie. Tests: `tests/session`, `edgeCache` |
| `functions/api/track.js` + `functions/api/stats.js` | Anonymous page-view log (sendBeacon, never blocks nav); key-gated aggregates for agents. Tests: `tests/statsRoute` |
| `functions/api/og.js` + `functions/_og.js` | OG image renderer (satori **pinned 0.32.0**, D-128) |
| `functions/_shell.js` | SPA shell for every edge template; **never return `env.ASSETS.fetch('/index.html')` directly** (D-180) |
| `functions/_espnSource.js` + `functions/api/sourcehealth.js` | The one server-side ESPN reader (`readSource`, LIVE/STALE/DOWN); **never inside an `/api/*` proxy**. Tests: `tests/espnSource` |
| `functions/_nflverse.js` / `_nflStarts.js` / `_sleeper.js` / `_nbaTeams.js` | NFL fallback data (render `NFLVERSE_CREDIT`); start comparisons (first N games, never weeks 1-N); name→Sleeper id join; static NBA team table |
| `functions/_stories.js` + `functions/_storyLinks.js` | Story pages/indexes/hub; crawlable story links; a slug not in the index 404s |
| `functions/_middleware.js` + `functions/_private-paths.cjs` | 404 private repo paths; serves `public, max-age` pages from the Cache API (D-257). **A new top-level file or folder must be classified there.** Tests: `tests/publicSurface` |
| `functions/about.js` | `/about`; its method numbers must match the model code (`tests/trustSurfaces`) |
| `functions/follow.js` + `functions/_videos.js` + `functions/{videos,media,admin,v}/` | `/follow`, video watch pages, media, admin dashboard, short links |
| `functions/api/youtube.js` + `youtube-insights.html` | Dead since the channel was terminated (D-137); don't debug |
| `tools/stories/` | Stories: `story-core.cjs` (validation, topic gate, `STORY_SPORTS`), `build-index.cjs` (`--check` is the CI gate), `check-numbers.cjs`, share queue; run books `PLAYBOOK.md`, `DESK.md` |
| `tools/videos/` | Video studio (D-225+): render, scripts (`check-scripts.cjs`), captions, post queue, clips upload. **Every caption and pinned comment comes from `captions.cjs`** (hook, one CTA, via, 3-5 tags; D-NEXT-a). Run book `RUNBOOK.md`. Tests: `tests/videoCaptionStandard` |
| `tools/merge/` | Merge steward (D-245): `policy.json`, `tiers.cjs`, `stamp.cjs`. **Agents never write `D-NEXT` numbers or asset versions; a button-merged PR needs a real D-number** |
| `tools/audit/` / `tools/desk/` / `tools/parity/` / `tools/responder/` | Scheduled-run tooling and run books |
| `tools/probe/` | Site probe (D-257): every 30 min (after Heat Monitor) counts 1102/5xx on 8 routes; one `site-probe` issue per incident. `pickem-health.cjs` does the same for the pick'em sync (`pickem-sync` issue, hourly). Tests: `tests/siteProbe`, `pickemHealth` |
| `tools/contract-check.cjs` + `tools/contracts/` | Nightly upstream contract monitor. **Change a mirrored client fetch → update its contract in the same commit; a story citing a new route needs a matching contract `sources`** |
| `tools/heat/` + `tools/insiders/` | Read-only story discovery for the clip pipeline (D-220) |
| `tools/fields/` + `content/nfl/fields/` | NFL home field profiles; `build-index.cjs --check` is the CI gate |
| `tools/nba-standings.cjs` / `tools/ncaaf-teams.cjs` / `tools/espn-snapshots.cjs` | Daily snapshots for ESPN-blocked edge pages; `espn-snapshots` runs the page's own `/api` proxy in Actions and commits `content/espn/*.json`, read via `readSource`'s `fileSnapshot` (D-262); `/api/nflsos` serves its own `nfl-sos` snapshot (D-266). Tests: `tests/espnSnapshots`, `nflSosSnapshot` |
| `tools/gen-sitemap.cjs` | Sitemap generator, refreshed daily by workflow |
| `content/<sport>/stories/` | Committed stories: `.md` + `.facts.json` + `.social.md` + generated `index.json` |
| `migrations/` | D1 schema |
| `worker/` | BDL proxy, auth purge cron, broadcast blurb (Gemini; Anthropic is not used on this site), push alerts |

**CSS:** `css/variables.css` holds every token (both themes): always use vars. `main.css` layout/header/nav; `components.css` shared components; `ticker.css`; `animations.css`; `arcade.css`; `scorecard.css`; `liveGame.css` (`.lg-*`); `nflLiveGame.css` (`.nlg-*`/`.gv-*`, reused by NCAAF and basketball viewers); `bballGameCenter.css` (`.bgc-*`; **never write `*/` inside a comment**); `shareCard.css` (fixed hex on purpose); `auth.css`; `teamPage.css`. Design rules (D-212, Ink + Ice): one `--radius`, the type/spacing scales, Inter + JetBrains Mono only (`tests/designSystem`); **no orange anywhere** outside team-color fences (`tests/inkIce`).

## Data sources
**MLB:** MLB Stats API `https://statsapi.mlb.com/api/v1/`, free. **All MLB fetches go through `mlbFetch(path, params, ttl)`; never call statsapi directly.** Logos `https://www.mlbstatic.com/team-logos/{teamId}.svg`. Helpers: `getMLBTeamColors(abbr)` (handles aliases TBR/KCR/CHW/SDP/SFG/OAK→ATH/WSN/AZ via a Proxy), `getMLBTeamLogoByAbbr`, `fetchMLBSchedule`. Field reference: `docs/claude/reference.md` ("MLB Stats API Field Reference").
**ESPN (NFL, NCAAF, NCAAB, WNBA, NBA):** through the `/api/<sport>` proxies and `_espnFetch`. Use `site.web.api.espn.com`, not `site.api.espn.com` (Cloudflare-egress-blocked). Leaders/athletes via `sports.core.api.espn.com`.
**NFL extras:** Sleeper (`/api/sleeper`: players, ADP, depth, injuries), nflverse (CC-BY-4.0, Next Gen Stats 2016+). Players bridge by normalized name (+team), not Sleeper id.
**NHL:** `api-web.nhle.com`, preview only.

## NFL season model
`NFL_STATS_SEASON`, `NFL_FANTASY_SEASON` and `_nflSeasonPhase()` (`'offseason'|'preseason'|'regular'|'postseason'`) in `js/nfl.js`. `_nflIsOffseason()` = nothing to show; `_nflHasNoOfficialRecord()` = offseason or preseason. **Never reintroduce a single Mar–Aug offseason boolean (D-063). Never hardcode a season year in NFL copy.**

## Nav / routing
Hash routing. `navigateTo(view)` sets `AppState.currentView`, syncs `.active` on every `.nav-tab[data-view]`, calls `renderCurrentView(view)`. Dispatch by prefix: `mlb-`, `nfl-`, `nhl-`, `ncaaf-`, `ncaab-`, `wnba-`, `nba-` → `_render<Sport>View`; `home`/`arcade`/`news` → shared switch. Use `navigateWithTransition` only where navigating is the caller's last act.

All nav surfaces (sub-nav, mobile menu panel, bottom nav, sport switcher) are data-driven from the tables in `js/navigation.js` and re-rendered by `_applySportUI(sport)`; never hand-edit the static nav markup in `index.html`. A sport switch from the UI goes through `_goSport`; never put user-intent behavior inside `switchSport`.

**Rules:**
- Never remove `.nav-tab` or `data-view` from a nav button (active sync and routing depend on them).
- `loadHome()` must call `_applySportUI('home')` as its first line (D-042). Nothing in a `home` nav set may be scoped to one sport (`tests/homeNavStoriesHub`).
- `.menu-panel` and `.bottom-nav` are `position: fixed` on purpose; don't "fix" them to sticky.
- Account/Dashboard take over `<main>` via `_mainTakeover()`; never assign `main.innerHTML` (`tests/mainTakeover`).
- A new `__SS_ROUTE` needs a matching branch in `_loadFromHash`. Content-only edge pages set `__SS_ROUTE = 'static-page-<sport>'` (D-167).
- A home zone that fills in after first paint needs a placeholder of about its height (`tests/layoutShift`). A new header control needs a ≥44px hit area (`tests/tapTargets`).
- Mobile nav breakpoint is 800px (raised for the sixth sport pill, D-161).

## Code style
1. No framework, no bundler, no build step.
2. Batch DOM writes: build an HTML string, inject once. Never `innerHTML +=`.
3. CSS over JS for visuals; CSS custom properties over runtime calculations.
4. Short, single-purpose functions; no deep nesting.
5. `_escHtml()` on any API data going into `innerHTML`.
6. Prefer `position: sticky` over `fixed` except where documented.
7. Comments only for a non-obvious WHY.
8. **CSS cascade safety:** before editing `main.css`, grep for every selector you add or change and confirm nothing else sets the same property.
9. **No top-level `const`/`let`/`class` reached at boot from above its declaration** (TDZ took Home down twice; `tests/bootTdz`).
10. `Logger.info/debug/warn/error(msg, data, TAG)` everywhere; never bare `console.log`.
11. Cache pattern: `ApiCache.get(key)` → fetch → `ApiCache.set(key, data, ApiCache.TTL.X)`. SHORT 5m scores, MEDIUM 30m stats, LONG 60m teams, DAILY 12h Savant.
12. MLB IP strings like `"100.2"` mean 100⅔: convert with `_mlbIpToNum()`, never `parseFloat`. `desc: false` in `MLB_LEADER_CATS` for ERA/WHIP/FIP and any lower-is-better rate. Use `/new-mlb-stat` to add a leaderboard stat.

## Security
- `_escHtml()` for every API string into `innerHTML`.
- No inline `onerror=`: use `data-hide-on-error` / `data-remove-on-error` / `data-logo-fallback`.
- No secrets in committed source, ever. Secrets go through `wrangler secret` or the Pages dashboard.
- Every `/api/*` route is rate-limited by `functions/api/_middleware.js`; don't add an unthrottled route outside `/api/`.
- `_headers` CSP and the `index.html` CSP `<meta>` must stay in sync. A new external host needs both.
- If a sport gets `renderFollowStar()` for the first time, add it to `VALID_SPORTS` in `functions/api/follows.js` in the same commit.

## Deployment
Cloudflare Pages, git-integrated build (does not honor `wrangler.toml` or `.cfignore`). D1 binding `USER_DB` and KV namespaces are bound in the dashboard.

- **Before any push:** run `/deploy-check` (unit tests `node --test tests/*.test.js`, manifest sync, theme contrast, CSP, NUL bytes).
- **Edge templates:** crawlable path URLs (`functions/<sport>/…`) prerender the shell with a per-page `<head>` and snapshot, set `__SS_ROUTE`, and fail safe through `functions/_shell.js`. Same HTML for humans and bots. **Any new Function route must be added to `/_routes.json`** or it won't run. Templates reading ESPN use `readSource` and print `staleNote` when STALE.
- **Sitemap:** generated by `tools/gen-sitemap.cjs`, refreshed daily by workflow.
- **Stories (D-166/D-187):** every number in a story must be in its `.facts.json`; run `node tools/stories/build-index.cjs` after adding one (`--check` is the CI gate). Run book `tools/stories/PLAYBOOK.md`. Story coverage and source checks report nightly and never block publishing.
- **Contract monitor:** `.github/workflows/contract-check.yml` nightly; see the Key Files row.
- **Merge steward (D-245):** agent PRs merge by risk tier; agents never push to main. A PR the owner merges by button must carry a real D-number.
- **Cloud scheduled tasks act on GitHub as the owner's account**, so notifications they need must come from an Actions workflow.
- Don't fetch a new `?v=N` asset before production `sw.js` shows vN: the edge caches the old file for 4h.

## Working with agents
Single-file and known-area lookups: Grep/Read directly (global scope makes cross-file symbol lookups one grep). Spawn agents only for genuinely open-ended work.

Slash commands: `/screenshot`, `/syntax-check`, `/deploy-check`, `/mlb-health`, `/new-mlb-stat`, `/simplify`, `/security-review`.

**Doc-sync rule:** a shipped decision that changes architecture, load order, key files or a rule on this page updates this file in the same commit: one line, not a narrative. The narrative goes in `DECISIONS.md`.

## What NOT to do
- No NHL work unprompted. No framework, bundler or build step.
- No `innerHTML +=`. No inline `onerror`. No bare `fetch` to statsapi (`mlbFetch`) or to an ESPN proxy (`_espnFetch`).
- No per-sport favorite button: `renderFollowStar()` is the only one.
- Don't remove `_applySportUI('home')` from the top of `loadHome()`.
- No intermediate planning docs; no comments that restate the code.
