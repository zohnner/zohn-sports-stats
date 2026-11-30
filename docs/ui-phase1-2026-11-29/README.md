# UI/UX Phase 1: one state language, bolt-ons out, three signature features

Branch `ui/phase1-signature`, based on `origin/main` at `f19a1d9`. Covers items 1, 5, 2, 3 and 4 from the Phase 0 audit (`docs/ui-ux-audit-2026-11-29.md` on `audit/ui-ux-phase0`). One commit per item, so each can be reverted on its own. DECISIONS.md entry: **D-216**.

## Needs the owner

- **No `gh` on this machine.** The branch is pushed; the PR has to be opened by hand.
- **Two things removed that earlier decisions had added:**
  - The NFL game-center sound toggle (D-159).
  - The pulsing amber "high leverage" page frame on the NFL and MLB game centers.

  Both were in the approved item 5. If either should stay, revert `c735436`, or just its hunk.
- **Not touched, but worth a look:** the full-page "critical moment" team-color overlay (D-157, owner-directed). It is the same kind of bolt-on but was not in the approved scope.
- **Unverified against live data:** NCAAF, NCAAB and WNBA win probability on cards. Their scoreboards use the same ESPN field, but none had a live game when this was built. If ESPN leaves the field out, the row doesn't render. Nothing breaks.

## What changed

| Item | Commit | Change |
|---|---|---|
| 1. One state language | `3ace5d4` | MLB/NFL/NCAAF grid cards read away-first, set scores in mono, and mute Final and the losing score. MLB start times are Eastern via Intl (no more fixed UTC-4). NBA/WNBA tickers render through `Scorebug.renderTickerItem`. |
| 5. Subtraction | `c735436` | Removed: NFL sound, the pulsing page frame (NFL + MLB), the live outline ring on cards and hero, 17 hover lifts, unused decorative keyframes, Arcade from the home nav (Search takes its bottom-bar slot), and the selling copy in the first-visit banner. Motion tokens are now 150ms with no overshoot. |
| 2. Command palette | `361db7b` | ⌘K or `/` opens it. One ranking across today's games (live score in mono), teams for every sport with a team page (today's game inline), MLB/NFL players, Stories and every nav destination. A multi-word query needs every word to match, and the strongest group leads. |
| 3. Live win probability | `3148463` | Every live card shows away % · a session trace · home % · the change since the last reading · the source chip (ESPN model, or the MLB win-expectancy table). `_sparkSvg` is the one house sparkline. Zero new requests. |
| 4. Tonight's Stakes, computed | `f93e691` | Five rules over today's scoreboards: coin-flip finish, unbeaten, ranked meeting, top records meet, winless. Every card prints its rule and source. Placed above Today's Games; replaces By the Numbers (no receipts). The JSON file still works as an editorial override. |
| Found while verifying | `6c75fa3` | Home section headers overflowed a 390px phone whenever games were live (page laid out at 425px). They wrap now. |

## Requests

Cold homepage load, both branches served from the same local server at the same moment:

| | Main | This branch |
|---|---|---|
| Requests | 476 | ~448 |
| Unique requests | 401 | ~373 |

The palette fetches NBA standings (cached) and the five story indexes only when it opens. The drop comes from removing By the Numbers' background fetches. Production measured 471 on main earlier today. About 256 of those are ESPN logo images, which is the next place to look.

## DESIGN.md amendments (in `c735436`, recorded in D-216)

- **Border = identity, badge = state:** liveness lives in badges (the LIVE pill and its dot). No outline ring or glow stands in for one. This resolves the old "badges and glows" line against D-212's no-glow rule.
- **Motion:** `--transition-base` and `--transition-slow` are 150ms; `--ease-spring` is an alias of `--ease-out`; no hover lifts.

## Tests

`node --test tests/*.test.js`: **730 pass, 0 fail.** 21 of those tests are new, in three files:

- `cmdPalette.test.js` (6)
- `winProbCard.test.js` (6)
- `tonightsStakes.test.js` (9)

Other checks:

- `check-themes --strict`: 0 errors, 1 warning that predates this branch (nl-monarchs).
- `check-orange`: clean.
- `check-manifest`: clean.

## Screenshots

All local, against live data on 2026-11-29 at about 11:30 PM ET. Mobile shots use real 390px device emulation.

| | Before | After |
|---|---|---|
| Home, dark | ![](before-home-dark.png) | ![](after-home-dark.png) |
| Home, light | ![](before-home-light.png) | ![](after-home-light.png) |
| Home, 390px | ![](before-home-mobile.png) | ![](after-home-mobile.png) |
| Live badge, 390px | ![](before-badge-mobile.png) | ![](after-badge-mobile.png) |
| NFL scores, dark | ![](before-nfl-scores-dark.png) | ![](after-nfl-scores-dark.png) |
| NBA scores + ticker, light | ![](before-nba-scores-light.png) | ![](after-nba-scores-light.png) |

New surfaces:

- **Palette:** ![](after-palette-dark.png) ![](after-palette-light.png) ![](after-palette-pages.png) ![](after-palette-team.png)
- **Win-probability trace** (a simulated sequence of readings; a real trace builds as the page polls): ![](after-wp-demo-dark.png) ![](after-wp-demo-light.png)
- **Tonight's Stakes:** at screenshot time nothing qualified, and the home shots show the empty state. These cards were computed from the day's real slate with finals treated as unplayed, to show the card: ![](after-stakes-demo-dark.png) ![](after-stakes-demo-light.png)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
