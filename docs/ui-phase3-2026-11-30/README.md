# UI/UX Phase 3: the craft sweep, and the audit closed

Branch `ui/phase3-craft`, off `main` after Phase 2 (#279). DECISIONS.md entry: **D-218**. One commit per concern, so each can be reverted on its own.

## Needs the owner

- **No `gh` here.** Open the PR by hand: `compare/main...ui/phase3-craft`.
- **Contrast, `nl-monarchs` tribute theme.** The theme's red (#B41428) reads 2.88:1 on its own tint; the minimum is 3. Thinning the tint only reaches 2.92, because the red itself sits near 3:1 on black. Fixing it means a lighter Monarchs red for label text, and that is your call. Every other theme pair passes `check-themes --strict`.
- **Still open from Phase 1:** two posture decisions.
  - Pick'em is built on DraftKings lines.
  - The full-page "critical moment" overlay (D-157).

## What changed

| Area | Change |
|---|---|
| Rate stats | `_fmtRate` (`js/config.js`) replaces about 20 hand-rolled formats. MLB standings PCT and record lines no longer print "0.625"/"0.519"; the shared `pct` format and NHL save percentage drop the zero. |
| Tabular figures | One grouped rule covers 46 value, rank and count classes that rendered proportional figures. |
| Motion | Eight transitions ran 180–600ms; all are now 150ms or less. The one recorded exception is the NFL ball glide, because the ball travelling between polls is the play itself. The boot splash fade went from 450ms to 150ms. Four JS smooth scrolls now respect reduced motion. |
| Focus | Verified, not changed: every rule that removes the outline draws a border, shadow or background instead. |
| Guards | `tests/motionFocus.test.js` fails on any transition over 150ms and on any bare outline removal. `tests/fmtRate.test.js` covers the formatter. |
| Loading | Skeletons replace "Loading…" on the dashboard, Pick'em, NFL compare and the MLB batter line. |
| Copy | Every user-facing failure reads "Couldn't load …", in sentence case, and the specific title now reaches the page. NCAAF no longer calls itself "a preview surface". Vague MLB empties now say why and what to do. |
| **Light theme bug** | All nine Chart.js tooltips hard-coded a near-white title, so on the light theme's white tooltip it was invisible. Both colors now come from tokens. |
| Hex literals | Defects moved to tokens: missing-value dashes, streak W/L colors, two leaderboard labels, and the spray legend (now one color map). |
| NFL team page | "Sun 12:00 AM" for an unscheduled game now reads "time TBD" (ESPN `timeValid: false`). The shell formats in Eastern like every score surface; Pacific readers had seen that placeholder game on the wrong day. |
| Standings | Row dividers no longer break mid-row: the team cell was `display: flex` on a `<td>`. Dark-mark logos (TB, NYY, CLE, DET, KC) sit on the light chip. On desktop, every division's columns land at the same x, measured at identical offsets across tables. |
| NFL Key Plays | Each row leads with quarter, clock and a mono "+16 WP pts"; the text clamps to three lines. |
| NCAAF header | Gains the freshness receipt the other viewers have. |
| Mobile | The MLB game center laid out at 556px on a 390px phone, production included. Fixed with `minmax(0, 1fr)`. Six pages now verified at 390/390 with real device emulation. |
| Story lists | Ruled rows with a mono date instead of browser bullets. |
| BRAND-KIT.md | Names Inter and JetBrains Mono, not the retired Space Grotesk and Barlow. |

## The Phase 0 audit, closed

Every finding in `docs/ui-ux-audit-2026-11-29.md`, with where it was fixed, or why it stands.

| Phase 0 finding | Status |
|---|---|
| Scores-grid cards bypass the shared card: final in green, home-first, sans scores, MLB UTC-4 | **Fixed**, P1 |
| NBA/WNBA tickers home-first with their own markup | **Fixed**, P1 |
| Game-center headers in three recipes; MLB had no logos; bare 52px logos; sans scores | **Fixed**, P2 |
| Three live-badge recipes | **Fixed**, P2 (one pill everywhere) |
| NFL game center's gold pulsing frame | **Fixed**, P1 (removed, with the MLB twin) |
| NCAAF header had no freshness receipt | **Fixed**, P3 |
| Four win-probability renderers | **Partly fixed**, P2: NCAAF and basketball share one card. **Accepted:** NFL (key-play dots, scrubbing), basketball Game Center (scrubbable area chart) and MLB (replayed win expectancy) keep their richer charts until the game-center shell is built. |
| Winning score in three colors | **Fixed**, P2 |
| Default tab named "Live" / "Summary" / "Game Story" | **Accepted:** the names describe different content (MLB's pitch-by-pitch view, basketball's recap). The tab chrome is unified (P2). |
| NFL Key Plays prose crammed into the sidebar | **Fixed**, P3 |
| 116 identical card surfaces, nothing ranked | **Accepted:** flat, uniform surfaces are D-212's law. Rank now comes from placement and type: Tonight's Stakes leads the homepage and the hero carries the live game. |
| Pages open with a tiny title and a table (NBA standings, leaders) | **Partly fixed**, P2/P3: division headings, aligned columns. **Open:** page-level headers for list pages; Leaders' 5+2 card grid still leaves a half-empty row. |
| NBA division names truncated; columns drifting | **Fixed**, P2, P3 |
| Leaders colored the number and the border | **Fixed**, P2 |
| Fake skeletons and spinners | **Fixed**, P2 (game centers), P3 (bare "Loading…"). **Accepted:** Arcade's own loaders (game UI). |
| "Something went wrong"; four failure verbs; empties with no way out | **Fixed**, P2, P3 |
| About 12 empty-state class families | **Accepted:** the copy voice is one; the visuals all use tokens. A visual merge is low value for the churn. |
| Story footer in browser-default bullets | **Fixed**, P3 |
| No signature on the homepage | **Fixed**, P1: command palette, live win probability on every card, Tonight's Stakes computed with receipts |
| By the Numbers with no receipts | **Fixed**, P1 (replaced by Tonight's Stakes) |
| NFL sound toggle | **Fixed**, P1 (removed) |
| Arcade in the home nav; fire streaks | **Fixed**, P1 (out of the home nav). **Accepted:** streaks stay inside Arcade, which is a game. |
| Selling copy in the first-visit banner | **Fixed**, P1 |
| Pick'em built on DraftKings lines | **Owner call**, open |
| D-157 full-page critical-moment overlay | **Owner call**, open |
| Hover lifts, bounce easing, 220/380ms tokens, slow transitions | **Fixed**, P1, P3; guarded by a test |
| Boot splash animation | **Fixed**, P3 (fade within 150ms). **Accepted:** the bar loop is the loading state. |
| Rate stats with leading zeros | **Fixed**, P3 |
| Proportional figures outside tables | **Fixed**, P3 |
| Eyebrow drift (157 uppercase rules) | **Fixed**, P2 (two recipes, guarded by a test) |
| Hex literals in JS (246) | **Fixed for defects**, P3. **Accepted:** team colors and text on a team fill (data), position chips, per-chart category palettes kept in one map, export cards (fixed PNG layouts). |
| "Sun 12:00 AM" for an unscheduled game | **Fixed**, P3 |
| Mobile overflow at 390px | **Fixed**, P1 (live-count badge), P3 (MLB game center) |
| DESIGN.md "badges and glows" vs. no glows | **Fixed**, P1 (DESIGN.md amended) |
| BRAND-KIT.md listing retired fonts | **Fixed**, P3 |
| Game-center registration shell | **Recommended follow-up:** best built in MLB spring training, when it can be verified live |

## Tests and checks

| Check | Result |
|---|---|
| `node --test tests/*.test.js` | 745 pass, 0 fail (new: `fmtRate.test.js`, `motionFocus.test.js`) |
| `check-themes --strict` | 0 errors, 1 warning: the `nl-monarchs` contrast above |
| `check-orange` | clean |
| `check-manifest` | clean |

## Screenshots

Before is production (Phases 1–2 merged); after is this branch served locally. Live data, 2026-11-30.

| | Before | After |
|---|---|---|
| MLB standings, dark | ![](before-mlb-standings-dark.png) | ![](after-mlb-standings-dark.png) |
| NBA standings, light | ![](before-nba-standings-light.png) | ![](after-nba-standings-light.png) |
| NFL team schedule, light | ![](before-nfl-team-light.png) | ![](after-nfl-team-light.png) |
| NFL game center: Key Plays | ![](before-nfl-gc-dark.png) | ![](after-nfl-gc-dark.png) |
| MLB game center, 390px | ![](before-mlb-gc-mobile.png) | ![](after-mlb-gc-mobile.png) |

MLB standings at 390px (fits at 390/390): ![](after-mlb-standings-mobile.png)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
