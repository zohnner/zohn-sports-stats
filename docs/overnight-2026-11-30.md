# Overnight run, 2026-11-30

**Base commit:** `e2210bd1fa17eed8ea722093092c38d418c20b9d` (origin/main, "Merge pull request #279"). Each job branched from it in a fresh worktree.

## Needs you first

1. **Open two PRs by hand.** There's no `gh` on this Mac, and you said auth was yours to handle, so I didn't try another route. Both branches are pushed. The PR text is at the bottom of this doc.
   - Job 1: https://github.com/zohnner/zohn-sports-stats/compare/main...fix/all-scores-route?expand=1
   - Job 3: https://github.com/zohnner/zohn-sports-stats/compare/main...growth/tiktok-funnel?expand=1
   - Job 2 (Phase 3) is already **PR #280**: merge state clean, CI green, but the **description is empty**. Paste in `docs/ui-phase3-2026-11-30/README.md` from that branch. It holds the write-up, the closed audit ledger and the before/after screenshots in both themes.
2. **Merge order and the one conflict.** All three PRs add a section to the end of `DECISIONS.md` (D-218 Phase 3, D-219 Job 1, D-220 Job 3). Nothing else conflicts; I checked every pair with `git merge-tree`. Merge any one first. For the other two, GitHub's conflict editor needs "keep both sections". My suggested order is #280, then Job 1, then Job 3.
3. **I couldn't drive a browser against a branch.** The permission classifier refused a local server (`python3 -m http.server`) and a detached Chrome, both as "undermining oversight". So Job 1 is proven by tests, not clicks, and I didn't take on new visual work for Job 2 (see Job 2). To allow it next time, add a permission rule for the local server and Chrome. Foreground headless screenshots of live production and of local files still worked, and that's how `/follow` was checked.
4. **Tokens and accounts (Job 3):**
   - **Threads:** reading another account's public posts needs an approved Meta app with `threads_basic` and `threads_profile_discovery`. The token goes in `THREADS_ACCESS_TOKEN`. Until then the Threads fetcher reports `skipped`.
   - **Reddit:** unauthenticated `r/nfl` and `r/CFB` reads return 403/429 from here. A free Reddit "script" app supplies `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET`, and the heat monitor then reads `oauth.reddit.com`. The other six source families work without it.
5. **Decisions for you (Job 3):**
   - I couldn't find the clip pipeline's scan registry or its insider watch. They're not in this repo, on this machine or in the scheduled tasks. So `tools/scan-registry/shows.json` uses its own self-describing format. Either point the pipeline at it, or tell me where the registry lives and I'll write it in that format.
   - Where the heat monitor runs on a schedule (every ~10 min), and how the pipeline picks up `candidates.local.json`.
   - A one-line pitch for @checkthetape_ in `content/clips.json` (I didn't want to describe an account I don't know).
   - Clips: `content/clips.json` ships empty, so the rail stays hidden until a clip is added: `node tools/clips/add-clip.cjs --url https://www.tiktok.com/@sportstrata/video/<id> --title "…" --sport nfl --teams PIT [--story nfl/<slug>]`.
6. **Still-open owner calls carried from the UI pass:** the nl-monarchs tribute red (2.88:1, the one `check-themes` warning), Pick'em built on DraftKings lines, and the D-157 full-page critical-moment overlay.

## Job 1: "All scores" follows the active tab (`fix/all-scores-route`, D-219)

**Root cause:** the Today's Games header in `loadHome` was a hardcoded `onclick="navigateTo('mlb-games')"`. The tab state (`AppState._homeSportTab`) was never read. It wasn't a fallback or a timing issue. The link had only ever pointed at MLB.

**Fix:** `_homeScoresSport(tab)` reads the tab when you click. The link also names where it goes ("All NFL scores →").

**Default for "All":** the sport with the most live games. If nothing is live, the sport with the most games still to play today (Eastern). If nothing is loaded, the first in-season sport in tab order. I didn't make MLB the default because it's the offseason, and a fixed MLB default is exactly the November bug you hit. "Where the games are" is the only rule that's right all year.

| Tab | Before | After |
|---|---|---|
| All | `mlb-games` | most-live sport → most games left today → first in-season sport |
| MLB | `mlb-games` | `mlb-games` |
| NFL | `mlb-games` | `nfl-games` |
| NCAAF | `mlb-games` | `ncaaf-scores` |
| NCAAB (CBB) | `mlb-games` | `ncaab-scores` |
| NBA | `mlb-games` | `nba-scores` |
| WNBA | `mlb-games` | `wnba-scores` |
| NHL | no tab: NHL is preview-only and has no Today's Games tab | unchanged |

**Siblings found by the same-class audit and fixed in the same PR:**

| Link | Before | After |
|---|---|---|
| Ticker SCORES button, on Home | the last sport you visited (`mlb` on a fresh load). It was also bound twice, so it navigated twice, the second time to a stale `data-view`. | same rule as the Home tab, one handler |
| Every Home link into a sport page (Tonight's Stakes cards, Game Prep, score cards after you'd visited that sport earlier) | right page, wrong chrome: Home's nav stayed up and `currentSport` was stale, because `navigateTo` never switched sports and the `if (currentSport !== sp) switchSport(sp)` guards skip a sport visited earlier | `navigateTo` → `_syncSportChrome(view)` switches nav and `currentSport` to the view's sport |
| "All scores" on all six sport landing pages | already correct | unchanged; now covered by the test |

Team-page back links and the "Full standings/leaderboards/poll" links are each built inside their own sport's renderer and already target that sport. They're unchanged.

**Regression test:** `tests/scoresRoute.test.js`, 15 tests. It covers every tab → its expected view (with a disagreeing `currentSport`), the click-time read, the three tiers of the All rule, the ticker on and off Home, the double binding, a check that the header hardcodes no sport view, the chrome sync, and every landing page's "All scores". It fails against origin/main: I ran it against the original `js/app.js` and `js/navigation.js`.

**Tests:** full suite 757 tests, 754 pass, 0 fail, 3 skipped. `check-themes`: 0 errors, 1 warning (nl-monarchs, known).

## Job 2: the UI/UX pass

- **Phase 1** (#278, D-216) and **Phase 2** (#279, D-217) were already merged before tonight.
- **Phase 3** (D-218) was complete on `ui/phase3-craft` and is **PR #280**. It covers tabular numerals, one rate-stat format (`_fmtRate`), the 150ms motion law with a test, reduced-motion scrolling, focus states verified, light-theme chart tooltips (they were invisible), skeletons, one failure voice, contrast (`--strict` 0 errors), and the final screenshot pass that closes the Phase 0 ledger. Before/after screenshots for both themes are in `docs/ui-phase3-2026-11-30/`. I re-ran its suite tonight against current main: 748 tests, 745 pass, 0 fail, 3 skipped. `check-themes --strict`: 0 errors, 1 warning (nl-monarchs).
- **Not done: the shared game-center registration shell.** D-217 already flagged this to you: four viewers, NFL alone is 2,500 lines, and MLB has no live game to check against until spring training. Tonight I also had no browser on a branch (item 3 above), so it would have been a blind rewrite of the highest-traffic live surface. I didn't ship it, and I don't think it should ship that way. The same goes for the two smaller follow-ups, page-level headers on list pages and the Leaders 5+2 grid. Each needs before/after screenshots in both themes, which I couldn't take on a branch.

## Job 3: TikTok growth machinery (`growth/tiktok-funnel`, D-220)

### 3A. Heat monitor and show tier (`tools/heat/`, `tools/scan-registry/shows.json`)

- The monitor polls Google News RSS (watch-list names), ESPN news JSON, Yahoo and CBS RSS, Google Trends RSS, the four shows' YouTube RSS and Reddit. It fires when a watched name plus an event co-spike in **2+ source families within 30 minutes**.
- It keeps its own state file and writes JSON candidates for the pipeline, which list segment uploads before full-show VODs. It also has `--dry-run` and `--fixtures`. It never posts.
- Each run adds that week's primetime NFL teams from ESPN's scoreboard to the watch list.
- **First live dry run tonight:** 401 items. Watson, Darnold and Jones each co-spiked in two families:
  - **Deshaun Watson:** injury.
  - **Sam Darnold:** remarks, including a Rich Eisen segment.
  - **Daniel Jones:** signed. Rapoport's Bluesky had the Jones signing in the same hour.
- **Endpoint surprises, fixed and documented:**
  - ESPN's RSS serves a bot challenge, so the monitor uses ESPN's JSON API.
  - ESPN returns 403 to any User-Agent that contains a URL.
- **The show list:** McAfee, Eisen, The Herd and Dan Patrick are Tier-2 shows with `enabled: false`. Channel ids came from the live channels, and all four uploaded today.
- **Two obvious handles are wrong**, and the file notes it: `@TheHerd` is a gaming channel, and `@DanPatrickShow` has been dead since 2011.
- The file also has the guest-lineup note.
- **Tests:** `tests/heatMonitor.test.js` replays the Nov 25 Rodgers spike from fixture feeds in each source's real format. It fires on Rodgers and McCarthy, never on single-family or out-of-window noise, dedupes, escalates, and runs the CLI end to end.

### 3B. Funnel

- **`/follow`** is the proposed path. It's a standalone edge page, not the SPA, so the TikTok in-app browser loads one small HTML file: no script chain, no web fonts, tokens only. Top to bottom:
  - big Follow buttons for @sportstrata and @checkthetape_, in the same tab so TikTok hands the link back to the app
  - latest clips, linking out to TikTok
  - Live scores, Stories, NFL and CFB links tagged `utm_source=tiktok`
  - the D-214 email signup, with a new `follow` source bucket and Turnstile loaded on focus
  - a visit beacon (`follow`, `follow-out:*`), so the funnel shows up in `/api/stats`

  Previews (headless Chrome, sample clips): `overnight-2026-11-30/follow-dark.png` and `follow-light.png`. That check caught one real issue: the Strata S's white bar vanished on light, so the page uses the ink-tile icon.
- **Latest clips rail** on Home and on story pages. A story page shows the clip made from that story first, then clips about its teams. With no match there's no rail and no empty box. Clips are links out only. The validator rejects anything that isn't `https://www.tiktok.com/@<our account>/video/<id>`, and nothing embeds a player or hotlinks a video or thumbnail.
- **Share-card audit.** I fetched each page type from production with a scraper User-Agent:

| Page | Before | After |
|---|---|---|
| Story pages | per-story `/api/og` card, title, description | unchanged (already right), plus image alt text |
| Team pages (NFL, MLB, NBA, NCAAF) | right title and description, **generic `og-default.png`** | per-team card (team color on NFL/NCAAF, record on NBA, conference line on NCAAF) |
| Game pages (NFL, NCAAF, MLB) | right head when the upstream answers, but generic image | matchup + status card |
| NFL/NCAAF game page when ESPN blocks the edge (D-176; tonight's `/nfl/game/401873094` was this) | **title "SportStrata — Serious Stats for Serious Fans"**, generic image | "NFL Game Center — Live score, box score and win probability", with a card |
| All pages | no `og:image:alt` or `twitter:image:alt` | both present |

  I confirmed in production that `/api/og` renders the exact URLs the new code generates (200, PNG). NBA, WNBA and NCAAB game pages have no edge template (they're SPA-only routes), so they can't carry a per-game card yet. That's a follow-up.

### 3C. Insider watch replacement (`tools/insiders/`)

The fetchers try Threads first, then Bluesky, then Google News as the floor. Output is in the watch's shape, `{ author, text, timestamp, url }`. A run-time dormancy check (newest post more than 21 days old) means a dead account is reported, never wired in silently.

**Platform findings, checked live tonight:**

| Insider | Bluesky | Threads |
|---|---|---|
| Adam Schefter | account exists, **last post 2024-11-20**: dormant, not wired | unverifiable without the API (login wall); press coverage says he has an account |
| Ian Rapoport | `rapsheet.bsky.social`, **active**, posting tonight (Shedeur Sanders start, Daniel Jones signing): wired | unverifiable |
| Tom Pelissero | `tompelissero.bsky.social`, **active but sparse** (last post Nov 20): wired | unverifiable |
| Mike Garafolo | no account (only a defunct mirror) | unverifiable |
| Pete Thamel | no account (only a defunct mirror) | unverifiable |
| Ross Dellenger | account exists with **zero posts**: not wired | unverifiable |

What this means: Bluesky gives real-time coverage of two of the six. For the other four, until Threads is authorized, the floor is Google News citing their reports. It worked tonight ("Garafolo summarizes timeline of Steelers' decision to bench Aaron Rodgers"), but it's slower and second-hand. The Threads token (item 4) is the thing that restores Schefter and Thamel.

**Tests:** `tests/insiders.test.js`, `tests/clips.test.js` and `tests/shareCards.test.js`. Full suite on the branch: 778 tests, 775 pass, 0 fail, 3 skipped. `check-manifest`: pass. `check-themes`: 0 errors, 1 warning (nl-monarchs).

**Scope note:** I didn't touch the stories publishing workflow or `tools/stories/`. The story-page clips rail is a one-line addition to the page renderer, `functions/_stories.js`.

---

## PR text: Job 1 (paste into the compare page)

**fix(home): "All scores" follows the active tab; sport pages get their own nav (D-219)**

Home → Today's Games → NFL tab → "All scores" opened MLB scores. The button was a hardcoded `navigateTo('mlb-games')`.

- "All scores" reads the active tab at click time, and the link names its target. "All" goes to the sport with the most live games, then the most still to play today, then the first in-season sport. It never goes to an offseason MLB page.
- The ticker SCORES button on Home uses the same rule. It's no longer bound twice.
- `navigateTo` switches the nav to the view's sport (`_syncSportChrome`). Before, Home links into a sport page (Tonight's Stakes, Game Prep, score cards) kept Home's nav and a stale `currentSport`.

Route table: see `docs/overnight-2026-11-30.md` on `docs/overnight-2026-11-30`. Test: `tests/scoresRoute.test.js` (15, fails on main). Suite: 754 pass, 0 fail.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## PR text: Job 3

**feat(growth): heat monitor, show tier, insider watch, /follow, clips rail, share cards (D-220)**

- `tools/heat`: a read-only co-spike monitor across 7 free source families. It emits JSON candidates for the clip pipeline.
- `tools/scan-registry/shows.json`: McAfee, Eisen, The Herd and Dan Patrick as Tier-2 shows, off by default, with verified channel ids.
- `tools/insiders`: Threads, Bluesky and Google News fetchers in the watch's `{author, text, timestamp, url}` shape, with a dormancy check.
- `/follow`: the link-in-bio page for TikTok's in-app browser. `content/clips.json` and the "Latest clips" rail on Home and story pages link out to TikTok only.
- Share cards: per-page cards on team and game pages. Fail-safe entity pages name their kind.

Needs the owner: a Threads token, Reddit app credentials, the pipeline's registry location, and the @checkthetape_ pitch. Tests: heatMonitor, insiders, clips, shareCards. Suite: 775 pass, 0 fail.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
