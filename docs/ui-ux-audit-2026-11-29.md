# SportStrata UI/UX audit — Phase 0 (2026-11-29)

Audit only; no product code changed. Judged against DESIGN.md's cohesion test and house patterns. Screenshots were taken of production (sportstrata.cc) on 2026-11-29 at about 10:20 PM ET, with three games live, using headless Chrome at 1440px in the dark and light themes.

**Base:** the audit was read at `f7edf92`. This branch starts from `8f2d915`, which adds only DECISIONS.md and `tools/desk/RUNBOOK.md` changes on top, so every file:line below still holds.

## Blocked on the owner (read first)

1. **`gh` is not installed on this machine and there is no node** (per memory). The branch was pushed and the PR opened by hand.
2. **The mobile screenshots aren't trustworthy yet.** At 390px, headless Chrome shows the home page running past the right edge: Sign-in clipped, home score cut off. CLAUDE.md records this exact tooling trap from 2026-09-08 (a wrong viewport gave a false overflow), so I'm not calling it a bug. Confirming it needs Playwright or real device emulation, which this machine doesn't have. Options: you check on a phone, or the cloud sandbox's `tools/audit/page-walk.cjs` checks it.
3. **I did not measure the "~200 requests" figure.** I had no network tracing. The last measured figure in CLAUDE.md is 63→55 cold-load requests (Phase 4, 2026-09-08). Phase 1 needs a baseline trace before it starts.
4. **Decisions that are yours:**
   - Arcade sits in the home nav, and Pick'em is built on DraftKings lines. Both lean toward the casino posture DESIGN.md bans.
   - DESIGN.md contradicts itself: "liveness lives in badges and glows" vs. D-212 "no gradients, glows or glass".
   - BRAND-KIT.md still lists Space Grotesk and Barlow, against the two-font law.


## Screenshots

All in `docs/ui-ux-audit-2026-11-29/`:

| File | Page |
|---|---|
| `home-dark.png`, `home-light.png` | Home |
| `home-mobile.png` | Home at 390px (**unverified viewport**, see blocked item 2) |
| `nfl-dark.png`, `nba-land.png`, `ncaaf-land.png` | Sport landings |
| `gc-nfl.png` | LV @ CLE game center, live |
| `gc-nba.png`, `gc-nba-light.png` | LAC @ GS game center, live, dark and light |
| `team-nfl.png` | Buffalo team page (the TeamPage shell) |
| `standings-nfl.png`, `standings-nba.png` | Standings |
| `leaders-nba.png` | NBA Leaders |
| `story.png` | NFL story |

MLB is in its offseason, so no MLB game center could be captured live.

## Five premises in the brief are wrong (verified in code)

| Brief says | What exists |
|---|---|
| Build a ⌘K palette | `js/search.js` already is a ⌘K modal: focus trap, arrow keys, 10 recents in `zs_recents`, and the Ask Bar (`js/query.js`). Its limits: substring matching only (`:184`); no NBA/WNBA/NCAAB entities (`:156-165`, removed on purpose); no games, stories or pages; no shortcut besides ⌘K. **This is an upgrade, not a new build.** |
| Build My Teams | My Teams already shipped (D-190): `AuthState.follows` / `zs_follows`, `renderFollowStar`, `#homeMyTeams`, and the follow star on team pages. CLAUDE.md forbids a second follow store. Actual gaps: the stories rail ignores follows (`app.js:2683`), and pinning works for MLB only in the Today grid (`app.js:1650`). |
| Tonight's Stakes is a new computed module | `js/tonightsStakes.js` exists, but it reads a **hand-written** `/data/tonights-stakes.json`. The file is dated 2026-11-15, so the module has been invisible for two weeks. The real gap is computing it. |
| Extend the detail-frame quick-look | `js/detailFrame.js` only builds full-page header strings. No slide-over exists. The closest pattern is the Settings drawer (`.settings-panel-drawer`, `main.css:3640`). |
| Win-prob "data already exists in the stack" | It exists in game centers. It is also in the **scoreboard** payload: `competitions[0].situation.lastPlay.probability` returned live values today for LV@CLE (.689) and LAC@GS (.503). So cards can show current WP at **zero extra requests**. A *trace* on a card can only build up from polls after the page opens (session-only). Backfilling history needs a `/summary` request per game, which breaks the performance rule. |

## Audit findings

### A. Cohesion test fails: the same game renders four ways

D-212 part 2 says outright that "a component-by-component structural audit across sports" was not done. That shows:

- **Scores-grid cards bypass Scorebug:**
  - `_createMLBGameCard` `mlb.js:3220`, `_createNFLGameCard` `nfl.js:748`, `_ncaafGameCard` `ncaaf.js:506`, NHL `nhl.js:254`.
  - Tickers: `updateNBATicker` `nba.js:180` and `updateWNBATicker` `wnba.js:150`.
  - Consequences:
    - **Final is shown in win-green** (`.game-status--final` `components.css:710`, `.ticker-status-pill--final`), not muted. D-047 #1 says final is muted.
    - **Home team listed first** (`mlb.js:3302`, `nfl.js:855`, `ncaaf.js:574`, `nba.js:191`), where everything else is away-first.
    - **Sans-serif scores** (`.game-score` `components.css:1027`).
    - **The MLB card hard-codes UTC-4** (`mlb.js:3265`), the bug Scorebug already fixed.
  - Visible in the screenshots: the NBA ticker reads `NY 108 – ATL 132 (F)` while the NFL ticker reads `KC 10 (F) BUF 13`.
- **Game-center headers come from three recipes:**
  - MLB is text-only with no logos, names or records (`liveGame.js:569`).
  - NFL, NCAAF and basketball share `.nlg-*`, but with bare 52px logos (breaks invariant #5, `nflLiveGame.css:136`) and sans scores (`nflLiveGame.css:141`).
  - The live badge comes in three recipes: MLB pill with dot (`liveGame.js:541`), glyph text "● LIVE" (`nflLiveGame.js:566`), solid pink `.tp-live` (`teamPage.css:27`).
  - The NFL page alone sits inside an olive/gold outer frame (screenshot `gc-nfl`).
  - NCAAF has no freshness receipt.
- **Four win-probability renderers:**
  - MLB: Chart.js canvas (`liveGame.js:1928`).
  - NFL: SVG with key-play dots and scrubbing (`nflLiveGame.js:2085`).
  - NCAAF and basic basketball: copy-pasted bare polylines (`ncaafLiveGame.js:736`, `bballLiveGame.js:627`).
  - Basketball Game Center: a third SVG (`bballGameCenter.js:608`).
  - Line colors follow team colors, so LAC's chart reads as loss-red/live-pink (screenshot `gc-nba`).
- **Winning score styled three ways:** green (`liveGame.css:136`, `components.css:1033`, `ticker.css:138`), ice (`nflLiveGame.css:142`), plain text (`main.css:1798`).
- **Default tab named three ways:** "Live", "Summary", "Game Story". Tab chrome is `.mlb-group-btn` vs `.gv-tab`.
- **Key Plays:** NFL dumps raw play text into a narrow sidebar ("10 % WP"). The basketball Game Center does the same job well ("LAC 50% → 62%", main column). **Basketball should be the template.**

### B. Generic-dashboard tells

- **116 surfaces share one recipe** (card background + 1px border + `--radius`), so nothing outranks anything. The hero, the Today grid, Stories, the newsletter and By the Numbers are all the same bordered box (screenshot `home-dark`).
- **Pages open with a table and a tiny title:**
  - `/nba/standings`: the "NBA Standings" label is 13px muted. The six group headings all read "Eastern Conference …". The division name, the only thing that tells them apart, is cut off with an ellipsis (`nba.js:257` builds "Conference — Division", the CSS truncates it). Each group's columns sit at different x positions (OVERALL at 821/833/841/865px). There is no PCT or L10.
  - `/nba/leaders`: top 5 per category in a 5+2 card grid, with the right half of the second row empty.
- **Leaders colour the number** (`nba.js:690-700`, inline `style="color:${color}"` plus `border-left:3px solid ${color}`): PPG is red, FG% is red. That breaks "a number is never colored to shout", puts category in the border channel, and red reads as loss. NBA leaders also reuse `.nfl-lrow-*` classes.
- **Loading states don't match the final layout:**
  - Fake skeletons, one bar plus "Loading game…": `nflLiveGame.js:178`, `bballLiveGame.js:127`, `ncaafLiveGame.js:83`, `nflStandings.js:149`.
  - Real spinners: `components.css:188`, `arcade.css:1179`.
- **Empty states don't follow one voice:**
  - The shared `renderErrorState` title is the banned "Something went wrong" (`errorHandler.js:162`, plus `auth.js:307`, `fantasy.js:952`).
  - "No data available" with no way out: `mlb.js:5083/5199/5360`.
  - Four failure verbs and about 12 empty-state class families.
- **Story page footer** ("More NFL stories"): default browser bullets and underlines (screenshot `story`).

### C. No signature: what on the homepage is only SportStrata?

Take the logo off and the homepage is a theScore/ESPN clone: a matchup hero, a uniform grid of score tiles, a sport list, a newsletter box. The parts nobody else has live **below the homepage**:

- the team page's ranked "State of the Team" with its method notes,
- "This Start Since 1999",
- the basketball Game Shape and Key Plays receipts,
- the story data files.

The front door's one computed module, **By the Numbers, carries no receipts**: "Houston jumped 7 spots to #1" names no source. That breaks house pattern #1 on the highest-traffic page. Tonight's Stakes, the module that would be the signature, is stale and hand-written. **The signature exists. It just isn't on the front door.**

### D. Bolt-ons that fight the posture

- **NFL game center "Sound On/Off"** (`nflLiveGame.js:55-113, 318`): sound effects on a data terminal.
- **Arcade is one of four home nav items** (`navigation.js:1298/1473/1555`), with a fire "N-day streak" quest (`arcade.js:58-60, 1593`) and a Statdle streak.
- **The home welcome banner sells** ("draft tools that give you an edge", `app.js:957`). That is sportsbook-promo register.
- **Pick'em** is built on DraftKings lines (`nflPickem.js`).
- **Motion that decorates:**
  - 22 hover lifts (`main.css:1340` -5px, `main.css:1113` -3px).
  - `glowPulse`, `statPop`, `scaleIn` with `--ease-spring` bounce.
  - `--transition-base` is 220ms (used 18×) and `--transition-slow` is 380ms (`variables.css:259-260`); the law is 120–150ms.
  - The boot splash runs a 0.9s bar animation plus a 0.45s fade (`index.html:57-69`).

### E. Type and number craft

- **Rate stats keep the leading zero:**
  - MLB standings PCT "0.625" (`mlb.js:5816/5833`).
  - Record string "84–78 0.519" (`mlb.js:5928`).
  - The shared `pct` formatter (`schema.js:88`).
  - NHL SV% (`nhl.js:492`) and `statBuilder.js:601`.
  - No shared helper: about 20 hand-written `replace(/^0\./,'.')` calls.
- **tabular-nums:**
  - Tables get it globally (`main.css:16`). Good.
  - About 20 non-table value classes are proportional (e.g. `.bio-value`, `.team-fact__value`, `.prep-*-val`).
  - Live scores in the game centers are sans with no tabular-nums.
- **Eyebrow:** one recipe (`main.css:2007`) but only 38 uses. There are 157 `uppercase` declarations and about 15 letter-spacing variants (`nflStandings.css:5/69/78/98` and others).
- **Literals:** 246 hex literals in JS and 20 inline hex styles (e.g. `mlb.js:671-674`, `mlb.js:1461`, `charts.js:165`). There are 966 inline `style=""` attributes overall.
- **Time bug:** an NFL team schedule shows "Sun 12:00 AM" for a time-TBD game (screenshot `team-nfl`, Jan 10).

### F. What works and must not regress

- `Scorebug.renderScoreCard`/`renderTickerItem` and their state pills: they pass the cohesion test wherever they're used.
- The TeamPage shell (`teamPage.js`): the 8 modules, plus a test that fails on any sport literal.
- The basketball Game Center (best game center; the template for the others).
- `freshnessHtml`/`fetchedAt` receipts.
- The NFL WP chart's key-play dots and scrubbing.
- The story page and its data file.
- `prefers-reduced-motion` (global kill switch `animations.css:94` plus ~25 local rules).
- Light theme: tokens are sound, and `check-themes --strict` is green.
- The `table` tabular-nums default.
- The follow system.

## Ranked opportunities (impact on "precision instrument nobody else has" ÷ cost)

| # | Opportunity | Impact | Cost | Files |
|---|---|---|---|---|
| 1 | **One game card, one ticker:** move the MLB/NFL/NCAAF grid cards and NBA/WNBA tickers onto Scorebug. Final goes muted, away-first, mono scores, Eastern time. | High (fixes A in every sport at once) | S–M | `mlb.js:3220`, `nfl.js:748`, `ncaaf.js:506`, `nba.js:180`, `wnba.js:150`, `scorebug.js`, `components.css:710/1027`, `ticker.css` |
| 2 | **⌘K becomes a real command palette:** index all 6 sports' teams, today's games (from `_homeLoadedGames`), stories (`fetchAllStories`) and views; ranked fuzzy match; inline live score and headline stat in mono; `/` plus `g`-prefix jumps; shortcut hints. | Very high signal | M | `search.js`, `query.js`, `news.js`, `navigation.js`, `index.html` |
| 3 | **Live WP on every live card:** current value in mono plus delta since last poll, and a session-accumulated trace drawn by one shared `_sparkSvg`. Zero new requests (scoreboard WP verified for NFL/NBA; MLB computed from linescore with `LG_WE_TABLE`). | High, unique | M | `scorebug.js`, `nfl.js`/`ncaaf.js`/`nba.js`/`ncaab.js`/`wnba.js` normalizers, `config.js` (shared spark), `main.css` |
| 4 | **Tonight's Stakes, computed:** generate the lines from existing models (power-rankings SRS, streaks via `_parseStreak`, ranked games, standings GB, NFL starts), each with a receipt. This retires the stale hand-written JSON and becomes the homepage signature, replacing receipt-less By the Numbers. | Very high, unique | L | `tonightsStakes.js`, `homeLive.js`, `app.js` (`_renderHomeInsights`), `powerRankings.js` |
| 5 | **Subtraction pass on bolt-ons:** remove Sound, the gold NFL frame, the selling banner, hover lifts and bounce; motion tokens to 150ms; Arcade out of home nav (**owner call**). | High posture, tiny cost | S | `nflLiveGame.js`, `app.js:957`, `navigation.js`, `variables.css`, `main.css`, `animations.css` |
| 6 | **Shared game-center header and WP chart:** one header partial (logo chips, mono scores, one LIVE badge, freshness) and one WP renderer, promoted from NFL and basketball. Delete the bare polylines and the MLB Chart.js canvas. | High cohesion | M–L | `liveGame.js`, `nflLiveGame.js`, `ncaafLiveGame.js`, `bballLiveGame.js`, `bballGameCenter.js`, the CSS twins |
| 7 | **Craft sweep:** shared `_fmtRate` helper; tabular-nums on value classes; eyebrow consolidation; real skeletons for the 4 game-center/standings loaders; "Something went wrong" removed; leaders stop coloring numbers and borders; NBA standings division labels and a shared column grid. | Medium-high polish | M (mechanical) | `config.js`, `schema.js`, `mlb.js`, `nhl.js`, `statBuilder.js`, `errorHandler.js`, `nba.js`, `components.css`, `nflStandings.css` |
| 8 | **Form strips and a sparkline house component:** promote `_buildSparklineSVG` (`mlb.js:3016`) to shared; W/L form strips in standings where the season-games data is already loaded (NFL, NBA). Last-10 trends on leader rows need per-player game logs, about 35 extra requests per page, so **not recommended** unless loaded on hover. | Medium | M | `config.js`, `nflStandings.js`, `nba.js`, `mlb.js`, `teamPage.js` |
| 9 | **My Teams finish:** stories rail filtered or boosted by follows; pin followed teams' games first in every sport, not just MLB. | Medium | S | `app.js:1650, 2683` |
| 10 | **View Transitions and state flashes:** `document.startViewTransition` around `renderCurrentView`, with a shared scorebug `view-transition-name`; score-change flash on cards and ticker (currently MLB game center only, `liveGame.css:566`); all 150ms, reduced-motion aware. | Medium | S–M | `navigation.js`, `scorebug.js`, `animations.css` |
| 11 | **Density toggle and keyboard grid:** `[data-density=compact]` remaps the spacing tokens, persisted in prefs; arrow and j/k movement across the scores grid. | Medium-low | S toggle / M keyboard | `variables.css`, `app.js` settings, `scorebug.js` |
| 12 | **Universal quick-look slide-over:** built on the Settings drawer pattern; team first (record, next game, leaders) through per-sport adapters (`TeamPage.register` covers NFL only). | Medium | L | new `js/quickLook.js` + css, sport files, `index.html`, `sw.js` |

My recommended Phase 1 scope is **1 + 5 + 2 + 3 + 4**. Items 1 and 5 are cheap subtractions that make the next three land on a coherent base, and items 2–4 are the three things no scores site has. Item 6 belongs in Phase 2 and item 7 in Phase 3, as you laid out. I recommend deferring item 12: it's the most expensive and the least differentiating.
