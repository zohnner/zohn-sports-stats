# Heat monitor, show tier and insider watch (D-220)

Three read-only tools for the clip pipeline. None of them posts anything, anywhere.

## Why

On 2026-11-25 the biggest NFL story of the week (Aaron Rodgers on The Pat McAfee
Show, then the Steelers' response) was invisible to the clip scan for about seven
hours. The scan watched only official team, league and school channels, and the
breaking-news card watch (X syndication for six insiders) had been failing for
192 consecutive sweeps.

## 1. Heat monitor — `tools/heat/heat-monitor.cjs`

Polls free public signals and fires when a watched name and an event co-spike in
**2+ independent source families within 30 minutes**.

| Family | Source | Status 2026-11-30 |
|---|---|---|
| `google_news` | Google News RSS, watch-list names OR'ed 6 per query, `when:1h` | works |
| `espn` | ESPN site API news JSON (NFL, CFB, NBA). ESPN's RSS serves a bot challenge | works (a UA containing a URL gets 403) |
| `yahoo` | Yahoo NFL / CFB / NBA RSS | works |
| `cbs` | CBS NFL / CFB / NBA RSS | works |
| `trends` | Google Trends daily RSS (US) | works |
| `shows` | The four Tier-2 shows' YouTube RSS (`tools/scan-registry/shows.json`) | works |
| `reddit` | r/nfl, r/CFB, r/nba hot | **403/429 unauthenticated.** Set `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` (a free Reddit "script" app the owner creates) and it reads `oauth.reddit.com` instead |

Rules: a mention is a watched name (whole phrase) in a title (or a description,
except Reddit). Most families also need an event word (fired, benched, injury,
released, suspended, trade, signed, retire, remarks); `trends` and `shows` are a
spike by themselves. A candidate fires once per name + event + Eastern day; it is
re-emitted with `update: true` if two or more new families join. Mentions count at
the item's publish time (first-seen time when the feed has none).

```
node tools/heat/heat-monitor.cjs --dry-run          # fetch + detect, write nothing
node tools/heat/heat-monitor.cjs                    # writes state + candidates
node tools/heat/heat-monitor.cjs --fixtures tests/fixtures/heat --now 2026-11-25T16:30:00Z --dry-run
```

Files (git-ignored): `tools/heat/heat-state.local.json` (seen items, recent mentions,
fired keys; pruned at 48h/3h) and `tools/heat/candidates.local.json` (the last run)
plus `candidates.local.jsonl` (every candidate ever, append-only). Override with
`--state` / `--out`.

**Candidate shape** (what the clip pipeline consumes):
`{ id, firedAt, update, entity:{name,kind,sport,team}, event, headline, sourceFamilies,
sourceCount, mentionCount, windowMinutes, firstSeenAt, score, showUploads:[{show,title,url,fullShow}],
sources:[{family,title,url,at}], searchHints }`. `showUploads` lists segment uploads
before full-show VODs.

**Watch list:** `tools/heat/watchlist.json` (seeded 2026-11-30; edit freely). Each run
also adds that week's primetime NFL teams (Thursday, Sunday and Monday night kickoffs,
Eastern) from ESPN's scoreboard; `--no-primetime` turns that off.

**Cadence:** every 10 minutes. `worker/heat-trigger.js` (D-222), a Cloudflare cron, starts
`.github/workflows/heat-monitor.yml` through `workflow_dispatch`, because GitHub's own schedule runs
~8 hours late on this repo (the workflow has no `schedule:` of its own). The workflow (D-221) keeps state in
the Actions cache, a summary on each run's page, and new candidates appended to the `heat-feed` branch
(`latest.json`, `candidates.jsonl`), readable without a token at
`https://raw.githubusercontent.com/zohnner/zohn-sports-stats/heat-feed/latest.json`.
**Alerts (D-223):** each run that fires also comments on the open issue labelled `heat-alert`
("🔥 Heat alerts", created on first use) and mentions the repo owner, so the GitHub app sends a phone
push within minutes of a story breaking. One comment per run: player, event, headline, sources, show
segments and search hints (`tools/heat/heat-alert.cjs`; feed text is escaped and can't mention anyone).
Dry runs never alert. Close the issue to start a fresh one; unsubscribe from it to stop the pushes.
**Live-game noise (D-224):** during a team's own game (15 min before kickoff to 4 h after, from ESPN's
NFL scoreboard) mentions of the team name don't count, and a show's alternate-broadcast highlight
(`#PMSMNFonESPN2`, ManningCast, "on ESPN2") is never a show segment. Player names still count, so an
in-game injury still fires.

Run it by hand from the Actions tab (Heat Monitor → Run workflow, optional dry run). ~20 requests a run;
no keys needed (Reddit optional via repo secrets).

First live run (2026-11-30, 401 items): fired on Deshaun Watson (injury: CBS +
Google News), Sam Darnold (remarks: Google News + a Rich Eisen segment) and
Daniel Jones (signed: CBS + Google News). Rapoport's Bluesky had the Jones signing
the same hour.

**Clip briefs (D-235):** `tools/heat/clip-brief.cjs` gives each strong candidate (3+ source
families, or a show segment already uploaded) a `brief`: what happened, why it's spreading (the
families in plain words, the pace, any show that aired it), where the footage is (segment uploads
first, a full-show VOD flagged "find the moment", else search hints; only a clip whose title names
the person counts, and one matched through its description alone is counted, never linked), and a stat line. Players
(NFL, NCAAF) resolve by exact name to exactly one ESPN athlete in the league, then the regular-season
game log gives games, counting stats summed from the per-game rows and the last game's line; teams
get their record; a coach or owner gets its team's record only when the watch-list entry has `team`, and a
college one also `teamId` (ESPN's id: college abbreviations collide, `OSU` answers as Ohio State
Newark), checked against the abbreviation ESPN returns. Every
stat line names its ESPN route. An ambiguous name, a missing source or a timeout gives "none" and
the reason, never a guess. The alert renders the brief in place of the bare show list; the
`heat-feed` branch gets `briefs.jsonl`. The step is `continue-on-error`, so the alert goes out even
when ESPN doesn't answer. Footage is only ever linked: cut it from your own copy.

## 2. Show tier — `tools/scan-registry/shows.json`

The Pat McAfee Show, The Rich Eisen Show, The Herd with Colin Cowherd and The Dan
Patrick Show as Tier-2 `kind: "show"` sources, `enabled: false`. Channel ids were
resolved from each channel page and confirmed against its RSS (all four uploaded on
2026-11-30). Two obvious handles are wrong: `@TheHerd` is a gaming channel and
`@DanPatrickShow` is a channel dead since 2011.

**Not wired into the clip pipeline:** its registry wasn't reachable from this repo or
machine, so this file is self-describing. To switch a show on, copy its `youtube.rss`
/ `channelId` into the pipeline's registry as a Tier-2 entry, or point the pipeline
at this file and set `enabled: true`. Prefer segment uploads: a title matching
`fullShowTitlePattern` is a full-show VOD (e.g. "The Pat McAfee Show Live from Tampa
Bay | Monday November 30th 2026").

**Guest-lineup watch:** shows announce big guests ahead of time. A star booked the
morning after a benching or firing is a predictable spike. The heat monitor already
fires when a watched name appears in a new upload title alongside one other family.
The next step (not built) is a Google News query per show for "joins"/"guest"
announcements, raising a `scheduled_appearance` alert before the segment exists.

## 3. Insider watch — `tools/insiders/`

Replacement fetchers for the breaking-news card watch, in the shape it consumes:
`{ author, text, timestamp, url }` (+ `source`, `insider`).

Order per insider: **Threads** (official `GET graph.threads.net/v1.0/profile_posts?username=`,
needs `THREADS_ACCESS_TOKEN` from an approved Meta app with `threads_basic` +
`threads_profile_discovery`; skipped without it), **Bluesky** (public AppView, no auth;
only accounts verified active), **Google News RSS** (the floor, always on, second-hand
and later than the post). Each platform is re-checked every run: an account whose newest
post is older than 21 days is reported `dormant` and its posts are not returned.

```
node tools/insiders/fetch-insiders.cjs --since-minutes 120
```

Platform status, checked 2026-11-30:

| Insider | Bluesky | Threads |
|---|---|---|
| Adam Schefter | account exists, last post 2024-11-20: **dormant, not wired** | can't verify without the API (login wall) |
| Ian Rapoport | `rapsheet.bsky.social` **active** (posted that day) | can't verify |
| Tom Pelissero | `tompelissero.bsky.social` **active, low volume** (last 2026-11-20) | can't verify |
| Mike Garafolo | none (only a defunct mirror) | can't verify |
| Pete Thamel | none (only a defunct mirror) | can't verify |
| Ross Dellenger | account exists with **zero posts**: not wired | can't verify |
