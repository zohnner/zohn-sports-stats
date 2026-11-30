# UI/UX Phase 2: the cohesion pass

Branch `ui/phase2-cohesion`, **stacked on `ui/phase1-signature`**. Merge Phase 1 first, or retarget this PR to `main` once it lands. DECISIONS.md entry: **D-217**. Three commits, each revertable on its own.

## Needs the owner

- **I didn't build the registration shell the brief described.** Reason: rewriting all four game-center viewers as one TeamPage-style shell (`GameCenter.register({...})`) without being able to check MLB live would ship regressions. The NFL viewer alone is 2,500 lines and carries logic no other sport has: the field graphic, break cards and fantasy. MLB is in its offseason, so the one sport whose viewer would change most can't be checked against a live game.
- **What I did instead:** pulled the parts a reader compares across sports into one kit, `js/gameKit.js`. Each viewer keeps its own data logic. A full shell is still worth doing, but as its own phase, starting in MLB's spring training so it can be verified live.
- **No `gh` here.** Open the PR by hand.

## What changed

| Before | After |
|---|---|
| 3 live-badge recipes: "● LIVE" glyph text, MLB's pill, the team page's solid pink | 1: the score card's pill, through `GameKit.statePill` / `statusLine` |
| Grid cards' `.game-status` badge, a fourth look | Same shared pill |
| 4 linescores: 3 identical copies plus MLB's div grid | 1 mono table, `GameKit.linescore`; MLB keeps R/H/E and the active inning |
| 2 copy-pasted win-probability charts (NCAAF, basketball), the value in team color | 1 `GameKit.wpCard`, value in mono primary text, source named |
| "LV 100%", "EMU 100%" on screen | Never 100 or 0: `GameKit.pct` gives >99/<1, NFL readouts included |
| Winning score green (MLB), ice (others); scores in sans | Mono everywhere; winner in primary text, final's loser muted |
| Bare 52px logos; MLB header had no logos at all | Every logo in a chip; MLB header has logos; TB on the dark-logo light chip |
| 3 "Loading game…" single-bar placeholders | 1 skeleton shaped like the page |
| "Something went wrong" (shared error state, unescaped message) plus 3 "No data available" | `GameKit.empty`: what failed, why, the way out; escaped |
| MLB game-center tabs as pills, others underlined | One `.gv-tab` recipe |
| Leader cards and MLB leaderboards colored the number and the card border | Neutral tabular values; the unit label keeps the category color |
| 8 standings/teams headings ellipsized ("Eastern Conference …" for every NBA division) | `GameKit.groupHeading`: eyebrow plus the division title |
| NBA standings columns at four different x positions | Columns line up across groups |
| 146 uppercase labels, ~40 size/weight/tracking variants | Two tiers on two tokens, guarded by `tests/labelRecipe.test.js` |

`js/` and `css/` net +47 lines: the kit is new, and its copies are gone. NHL (preview) was not touched.

## DESIGN.md

No rule changed. This phase applies existing rules that the code didn't follow:
- invariant #1: one state vocabulary
- invariant #2: mono scores
- invariant #4: one eyebrow
- invariant #5: no naked logos
- "a number is never colored to shout"
- copy voice: no "Something went wrong"
- "never 100%"

## Tests

`node --test tests/*.test.js`: **739 pass, 0 fail.** New tests:
- `gameKit.test.js` (7)
- `labelRecipe.test.js` (2, one a planted bad rule)

Other checks:
- `check-themes --strict`: 0 errors, the same one existing nl-monarchs warning.
- `check-orange`: clean.
- `check-manifest`: clean (`js/gameKit.js` is in `index.html` and `sw.js`).

## Screenshots (before = Phase 1, after = this branch; local, live ESPN/statsapi data, 2026-11-30)

| | Before | After |
|---|---|---|
| MLB game center, dark | ![](before-gc-mlb-dark.png) | ![](after-gc-mlb-dark.png) |
| MLB game center, light | ![](before-gc-mlb-light.png) | ![](after-gc-mlb-light.png) |
| NFL game center, dark | ![](before-gc-nfl-dark.png) | ![](after-gc-nfl-dark.png) |
| NFL game center, light | ![](before-gc-nfl-light.png) | ![](after-gc-nfl-light.png) |
| NCAAF game center | ![](before-gc-ncaaf-dark.png) | ![](after-gc-ncaaf-dark.png) |
| NBA game center | ![](before-gc-nba-dark.png) | ![](after-gc-nba-dark.png) |
| NBA standings | ![](before-nba-standings-dark.png) | ![](after-nba-standings-dark.png) |
| NBA leaders, light | ![](before-nba-leaders-light.png) | ![](after-nba-leaders-light.png) |
| Game that fails to load | ![](before-game-error.png) | ![](after-game-error.png) |

Loading skeleton (rendered into a page to show its shape): ![](after-skeleton-dark.png)

## Not done (Phase 3 or later)

- **The game-center registration shell** (see top).
- **Empty-state class families outside game centers** (`nfl-offseason` and roughly ten others). Their copy and visuals still vary. Phase 3 can move them onto `GameKit.empty` page by page.
- **NFL Key Plays** still wrap raw play text in the narrow sidebar. The basketball Game Center's main-column layout is the model to follow.
- **Standings row dividers** break where the team column ends. This predates this branch.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
