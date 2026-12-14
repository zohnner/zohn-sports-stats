# Pick'em Leagues — slice 1

Private NFL pick'em leagues on the existing optional account system. This is
additive under D-034: every existing signed-out feature, including the
Pick'em Confidence Helper, stays fully available without an account. Only the
new leagues view asks for sign-in.

SportStrata hosts the sheet, locks, grading and standings. It never collects
entry fees, holds a pot, or pays prizes; there is deliberately no payment
code or schema in this slice.

Decision record: D-248 in `DECISIONS.md`. PR: #406 (draft until review
approves; do not merge or deploy from this doc).

## What was built

- Migration `migrations/0012_pickem_leagues.sql` for `USER_DB`.
- League APIs under `functions/api/leagues/`, authorized only from the
  better-auth session (never a client-supplied user id).
- nflverse sync parsed in GitHub Actions (`tools/pickem-sync.mjs` +
  `.github/workflows/pickem-sync.yml`, dispatched by
  `worker/heat-trigger.js`) POSTing small JSON to the secret-gated grade
  endpoint; ingest and idempotent, self-correcting grading in
  `functions/_pickemSync.js`, pure rules in `functions/_pickemCore.js`.
  No pick'em Worker (free tier, below).
- UI at `#nfl-leagues` (`js/pickemLeagues.js`, `css/pickemLeagues.css`):
  my leagues, create, join by invite code, weekly pick sheet with confidence
  ranking, weekly/season standings, locked-pick breakdown, member list with
  commissioner removal, Super Bowl tiebreaker guess in playoff weeks.
- Tests: pure rules in `tests/pickemLeagues.test.js`, route logic against
  real SQLite in `tests/pickemRoutes.test.js`, client confidence assignment
  in `tests/pickemClient.test.js`.

## Data source: nflverse, not ESPN

ESPN refuses requests from Cloudflare (D-176): the slice-1 ESPN scoreboard
sync worked from a developer network and 403s in production. Client-supplied
spreads/scores are never trusted, so there is no browser fallback. Sync reads
nflverse `schedules/games.csv.gz`, parsed in GitHub Actions
(`tools/pickem-sync.mjs` via `functions/_nflverse.js`) because unzip+parse
exceeds Cloudflare's 10ms free CPU budget. Only the current + next week
plus games kicked off in the last 10 days are POSTed to the grade
endpoint, which validates the payload, derives status/freeze
server-side, writes only rows that differ, and runs freeze/final/grading
on every ingest — including games-free unchanged-file checks. A frozen
spread can never be cleared by an upsert.
Schedule/spread/score data is nflverse (CC-BY 4.0) and is credited wherever
it appears (`NFLVERSE_CREDIT` / the week payload's `dataCredit`).

Mapping details that matter:

- **Spread sign.** nflverse `spread_line` is positive when the HOME team is
  favored (verified against the live file 2026-12-13; it always agrees with
  `home_moneyline < 0`). Stored `spread_home` uses the opposite sign
  (negative = home favored; home covers when
  `homeScore + spreadHome > awayScore`), so sync negates `spread_line`.
  Tests pin both directions.
- **Kickoff times.** `gameday`/`gametime` are US Eastern wall-clock.
  `easternKickoffMs` converts to UTC epoch ms with the America/New_York DST
  offset in force on that date (EDT in September, EST in January). Locks
  depend on this; tests cover both.
- **No status column.** An in-progress game can carry blank scores, so
  "scores present" is not proof of final. A game is `final` only with both
  scores AND at least 4 hours since kickoff (`FINAL_AFTER_MS`); with scores
  or past kickoff it is `live`, otherwise `scheduled`. Tradeoff: grading can
  lag the actual final whistle by up to ~45 minutes, plus up to one 5-minute
  dispatch interval and however stale the nflverse file itself is (checked
  8 minutes old on 2026-12-13; not guaranteed). The sync fetch is
  conditional (ETag/Last-Modified, no edge cache), so there is no extra
  cache hour on top. In exchange, a live score is never graded as final.
  Freeze/final transitions run from stored rows on every ingest, so a 304
  never stalls them (round-3 items 1-2).
- **Self-correcting grading.** Every grade run re-derives each pick's
  result/points from the currently stored score, frozen spread and round
  multiplier, and un-grades picks whose game is no longer final. If nflverse
  corrects a score, the next run (~10-minute dispatch) fixes picks and standings.
  A blank score never erases a known score, and a final game never regresses
  on missing data.
- **IDs and rounds.** Game `id` is the stable nflverse `game_id`
  (e.g. `2026_19_LA_CAR`); the ESPN id is stored as `espn_id` for
  cross-reference (it can be blank until a playoff matchup is set, so it
  cannot be the primary key). `game_type` WC/DIV/CON/SB maps to
  `season_type = 3` with `round` set; REG is `season_type = 2`, PRE is 1.
  Playoff week numbers are nflverse's (19-22), distinct from regular-season
  weeks. Team abbreviations map to the site's ESPN forms (LA -> LAR,
  WAS -> WSH).
- **Sync failure.** If nflverse or the workflow fails, stored games and
  locks keep working; the failure is recorded in `pickem_sync_state`,
  league payloads carry it as `syncError`, and the UI shows it plus the
  last successful check date (stale warning past 3h) instead of
  pretending the sheet is fresh.

### Free-tier sync budget

The Cloudflare account is free tier and staying there (owner decision,
PR #406): 100k D1 rows written/day (shared with sign-in/page views,
index updates count), 5M rows read/day, 10ms CPU per run including
cron, 5 cron triggers per account (4 already defined), 50 D1 queries
per run (`db.batch()` counts as one). Design consequences, implemented:

- **Parsing in GitHub Actions** (public repo, free standard runners),
  started by the existing `worker/heat-trigger.js` dispatch every 10
  minutes — no workflow `schedule:` (starts ~8h late here, D-222), no
  new Worker, fifth cron slot stays free. Heat and pick'em dispatches
  fail independently.
- **Workflow guards:** `workflow_dispatch` only, main only,
  `contents: read`, never `pull_request` — it holds
  `PICKEM_GRADE_SECRET` (GitHub Actions secret + Pages env, same value;
  header only, never logged or in a URL; Actions logs are public).
- **Small payloads, conditional download:** validators from the grade
  endpoint's GET; unchanged source with nothing due sends nothing.
- **Changed rows only.** Measured locally (SQLite returned rows; D1
  scan accounting deferred below): no-change ingest = 2 rows read, 0
  written; grading one game with 49 members = 52 rows written (1 game +
  49 picks + graded stamp + sync state). Sync-state timestamp writes
  are throttled to hourly; validators/errors write immediately.
- **No sync in page requests, ever.** Pages read stored rows and show
  last-checked/stale state. Locks use stored kickoff, independent of
  sync.
- **Bad rows skip, never block.** Payload-level problems (season,
  validators, over the 90-game cap — sized under D1's 100
  bound-parameter limit) reject the payload; a bad game row (unknown
  team, bad score/spread, duplicate) is skipped, the valid rows apply,
  and the skip is reported in the ingest response, the workflow log,
  and `pickem_sync_state.last_skipped` (write-on-change, so a
  persistent bad row costs one state write).
- **Deferred until after January** (round-3 item 10): report D1
  `meta.rows_read` (scanned, not returned). Fine for a playoff pool; a
  49-person full season at this cadence needs scan numbers first.

## Schema

- `leagues`: id, name, commissioner (nullable, `ON DELETE SET NULL` — see
  account deletion), sport (`nfl` only in slice 1), settings JSON
  (`mode: ats|su`, `confidence`, `scope: playoffs|full`, `visibility`,
  `maxMembers`), unique invite code, season, created timestamp.
- `league_members`: league + user primary key, display name (unique among
  active members, case-insensitive), role (`commissioner|member`), Super
  Bowl tiebreaker guess, joined timestamp, `removed_at`/`removed_by`.
- `pickem_games`: one canonical game row shared by all leagues (above),
  including `freeze_at`/`spread_frozen_at`.
- `picks`: league + user + game primary key, denormalized
  season/season_type/week (backs the confidence unique index), selection,
  confidence, result, points.
- `pickem_sync_state`: one row of conditional-fetch validators, last
  checked/fetch outcome; validators/errors write immediately, the
  checked timestamp at most hourly.
- `pick_audit`: append-only evidence with old/new JSON. Pick creates/updates
  carry the game id; tiebreaker-guess entries have `game_id NULL` (the Super
  Bowl row may not exist when the guess is made).

Standings are computed from graded picks at read time. There is no
materialized standings table to drift; re-grading reproduces the same
standings.

## API surface

All routes require a session except the operator grade trigger.

- `GET /api/leagues` — leagues the signed-in user belongs to.
- `POST /api/leagues` — create a private league; creator becomes
  commissioner. `displayName` is required.
- `POST /api/leagues/join` — join by 8-character invite code.
  `displayName` is required for new members.
- `GET /api/leagues/:id` — league, members, current week, season standings.
- `GET /api/leagues/:id/week?season=&seasonType=&week=` — one week's games,
  the caller's picks, picks visible after lock, weekly/season standings,
  tiebreaker state, data credit, sync status.
- `PUT /api/leagues/:id/picks` — submit/update picks and/or the Super Bowl
  tiebreaker guess (`tiebreakerTotal`, may be sent with an empty pick list;
  `POST` alias).
- `DELETE /api/leagues/:id/members/:userId` — commissioner removes a member;
  returns the regenerated invite code.
- `GET|POST /api/leagues/grade` — sync status (validators, due clock
  work) and payload ingest for the Actions workflow. Requires
  `PICKEM_GRADE_SECRET` in the Pages environment and the same value in
  the `X-Pickem-Secret` header; refuses to run when unconfigured.
- `GET /api/me/export` — includes `pickemLeagues` (leagues, memberships,
  picks, pick audit). Invite codes appear only for leagues the user
  commissions.

Non-members get `404 league_not_found` for league-scoped routes, so league
existence is not confirmed to outsiders. The invite code is returned only to
the commissioner — members never receive it.

## Rules

### Display names

Chosen by the member at create/join; required, and unique among active
members (case-insensitive; `409 display_name_taken`). It is the only
identity other members see. There is deliberately no fallback to
`user.name` or email: better-auth can default `name` to the email prefix,
which would leak it to the whole league.

### League scope

`settings.scope` defaults to `playoffs` (owner decision 2026-12-13): the
January playoff pool is the launch use case. Playoff-only leagues reject
regular-season picks, season standings aggregate the postseason only, and
the default week opens on the current round. Full-season leagues opt in
with `scope: 'full'` at creation. Leagues can only be created for the
current season.

### Spread freeze

Fixed weekly freeze (owner decision 2026-12-13): **Wednesday noon Eastern**
in the week of the game, playoffs included (`SPREAD_FREEZE` in
`functions/_pickemCore.js`, DST-aware). A kickoff less than 24h after that
Wednesday noon freezes 24h before kickoff instead.

- Before the freeze the stored line is **provisional** and moves with the
  market; the UI labels it with the freeze time.
- The first successful sync at/after the freeze locks the line
  (`spread_frozen_at`); it never moves again. If that sync fails, the next
  one freezes it.
- **ATS picks open only once the line is frozen** (`409 spread_not_frozen`
  before); straight-up leagues pick any time before kickoff.
- No line at the freeze: the first line that appears before kickoff
  freezes. If sync was down through kickoff, the last provisional stored
  before kickoff freezes retroactively. A line first seen after kickoff is
  never adopted — the game shows no line and ATS picks stay ungraded.

### Locks and visibility

Picks lock per game at kickoff, enforced server-side against the stored
`kickoff_at`. A submission containing any locked game is rejected whole
(`409 pick_locked`) — no partial sheets. Other members' picks are returned
only after that game's kickoff. Every accepted creation/change writes a
`pick_audit` row; unchanged picks write nothing.

Confidence values must be unique within the week and inside `1..gameCount`,
validated against the full resulting week (stored picks merged with the
submission) and backed by a unique index at write time, so separate or
concurrent requests cannot store the same value. Values locked on earlier
kickoffs stay reserved. A locked game the member never picked costs the
lowest available confidence value; those values are reserved too.

### Grading

Only final games with both scores grade. Against-the-spread grading uses the
frozen spread; exact equality is a push worth 0. Straight-up grading ignores
the spread; a tied game pushes. An ATS pick on a game with no frozen spread
stays ungraded rather than guessing.

Regular season: confidence leagues award the pick's confidence value for a
win and 0 otherwise; non-confidence leagues award 1.

### Playoff scoring (owner decision, 2026-12-13)

Confidence values stay `1..gameCount` within each round, multiplied by a
round factor so late rounds stay live:

| Round | Games | Multiplier | Max points |
|-------|-------|------------|------------|
| Wild Card | 6 | x1 | 21 |
| Divisional | 4 | x2 | 20 |
| Conference | 2 | x4 | 12 |
| Super Bowl | 1 | x8 | 8 |

Total 61, with 20 points still available after the divisional round — a
trailer 17 back after DIV can still pass a scoreless leader with a perfect
conference/Super Bowl run. (Unmultiplied, the rounds are worth 21/10/3/1 and
any lead over 4 after DIV is uncatchable.) Non-confidence leagues award the
multiplier itself per win (1/2/4/8). Tests pin the round maxima and the
catch-up case.

### Super Bowl tiebreaker

Each member may guess the total points scored in the Super Bowl
(`tiebreakerTotal`, 0-200), submitted with a pick sheet or on its own. It
locks at Super Bowl kickoff (until nflverse posts the SB row, it is
necessarily still open), stays hidden from other members until kickoff, and
every change is audit-logged. Once the Super Bowl is final, season standings
break exact ties (points, wins, fewer losses, fewer pushes) by closest
guess; no guess sorts behind any guess; equal distances share the rank.

### Member removal

The commissioner can remove a member (`DELETE
/api/leagues/:id/members/:userId`, commissioner-only enforced server-side;
the commissioner cannot remove themselves). The membership row, picks and
audit rows are kept with a `removed_at` stamp — deleting the row would
cascade the picks. Removed members disappear from standings, member lists
and locked-pick views. The invite code is regenerated in the same batch,
so the removed member cannot rejoin with the old code; if the commissioner
gives them the new code, rejoining reactivates the membership with picks
intact (the accidental-removal undo). Members leaving on their own is not
built yet.

### Account deletion

Deleting an account must not wipe other members' picks:

- If the departing user commissions a league with other active members,
  commissionership transfers to the earliest-joined active member
  (removed members never inherit it; league row + role updated before
  the user row is deleted).
- A league with no active member remaining is deleted with the account.
- Their own membership, picks and audit rows cascade with the user row;
  nobody else's do. `leagues.commissioner_id` is `ON DELETE SET NULL` as a
  backstop for any deletion path that skips the transfer — never CASCADE.

## Running locally

From the repo root, with dependencies installed (`npm install`):

```sh
# Apply migrations to the local D1 (creates .wrangler state)
npx wrangler d1 migrations apply USER_DB --local

# Serve Pages + Functions. Do NOT pass --d1: wrangler.toml already binds
# USER_DB, and --d1 creates a separate empty local database that migrations
# never touched. Env vars reach Functions via --binding, not the shell.
npx wrangler pages dev . \
  --binding AUTH_SECRET=<redacted> \
  --binding PICKEM_GRADE_SECRET=<redacted> \
  --binding AUTH_BASE_URL=http://localhost:8788 \
  --binding AUTH_TRUSTED_ORIGINS=http://localhost:8788
```

Auth locally needs the same environment the auth runbook describes
(`docs/auth-setup-runbook.md`): at minimum the better-auth secret and, for
magic links, the email provider settings; Google/passkey need their own
configuration. Without those, league APIs correctly return `401
not_signed_in`, which still smoke-tests routing and session gating.

Manual sync against local D1 (the same script Actions runs):

```sh
PICKEM_GRADE_SECRET=<secret> \
PICKEM_SYNC_URL=http://localhost:8788/api/leagues/grade \
node tools/pickem-sync.mjs
# DRY_RUN=true downloads/parses and posts nothing.
```

Tests: pure rules in `tests/pickemLeagues.test.js`, route logic against
  real SQLite in `tests/pickemRoutes.test.js`, client confidence assignment
  in `tests/pickemClient.test.js`.

## Data source: nflverse, not ESPN

ESPN refuses requests from Cloudflare (D-176): the slice-1 ESPN scoreboard
sync worked from a developer network and 403s in production. Client-supplied
spreads/scores are never trusted, so there is no browser fallback. Sync reads
nflverse `schedules/games.csv.gz`, parsed in GitHub Actions
(`tools/pickem-sync.mjs` via `functions/_nflverse.js`) because unzip+parse
exceeds Cloudflare's 10ms free CPU budget. Only the current + next week
plus games kicked off in the last 10 days are POSTed to the grade
endpoint, which validates the payload, derives status/freeze
server-side, writes only rows that differ, and runs freeze/final/grading
on every ingest — including games-free unchanged-file checks. A frozen
spread can never be cleared by an upsert.
Schedule/spread/score data is nflverse (CC-BY 4.0) and is credited wherever
it appears (`NFLVERSE_CREDIT` / the week payload's `dataCredit`).

Mapping details that matter:

- **Spread sign.** nflverse `spread_line` is positive when the HOME team is
  favored (verified against the live file 2026-12-13; it always agrees with
  `home_moneyline < 0`). Stored `spread_home` uses the opposite sign
  (negative = home favored; home covers when
  `homeScore + spreadHome > awayScore`), so sync negates `spread_line`.
  Tests pin both directions.
- **Kickoff times.** `gameday`/`gametime` are US Eastern wall-clock.
  `easternKickoffMs` converts to UTC epoch ms with the America/New_York DST
  offset in force on that date (EDT in September, EST in January). Locks
  depend on this; tests cover both.
- **No status column.** An in-progress game can carry blank scores, so
  "scores present" is not proof of final. A game is `final` only with both
  scores AND at least 4 hours since kickoff (`FINAL_AFTER_MS`); with scores
  or past kickoff it is `live`, otherwise `scheduled`. Tradeoff: grading can
  lag the actual final whistle by up to ~45 minutes, plus up to one 5-minute
  dispatch interval and however stale the nflverse file itself is (checked
  8 minutes old on 2026-12-13; not guaranteed). The sync fetch is
  conditional (ETag/Last-Modified, no edge cache), so there is no extra
  cache hour on top. In exchange, a live score is never graded as final.
  Freeze/final transitions run from stored rows on every ingest, so a 304
  never stalls them (round-3 items 1-2).
- **Self-correcting grading.** Every grade run re-derives each pick's
  result/points from the currently stored score, frozen spread and round
  multiplier, and un-grades picks whose game is no longer final. If nflverse
  corrects a score, the next run (~10-minute dispatch) fixes picks and standings.
  A blank score never erases a known score, and a final game never regresses
  on missing data.
- **IDs and rounds.** Game `id` is the stable nflverse `game_id`
  (e.g. `2026_19_LA_CAR`); the ESPN id is stored as `espn_id` for
  cross-reference (it can be blank until a playoff matchup is set, so it
  cannot be the primary key). `game_type` WC/DIV/CON/SB maps to
  `season_type = 3` with `round` set; REG is `season_type = 2`, PRE is 1.
  Playoff week numbers are nflverse's (19-22), distinct from regular-season
  weeks. Team abbreviations map to the site's ESPN forms (LA -> LAR,
  WAS -> WSH).
- **Sync failure.** If nflverse or the workflow fails, stored games and
  locks keep working; the failure is recorded in `pickem_sync_state`,
  league payloads carry it as `syncError`, and the UI shows it plus the
  last successful check date (stale warning past 3h) instead of
  pretending the sheet is fresh.

### Free-tier sync budget

The Cloudflare account is free tier and staying there (owner decision,
PR #406): 100k D1 rows written/day (shared with sign-in/page views,
index updates count), 5M rows read/day, 10ms CPU per run including
cron, 5 cron triggers per account (4 already defined), 50 D1 queries
per run (`db.batch()` counts as one). Design consequences, implemented:

- **Parsing in GitHub Actions** (public repo, free standard runners),
  started by the existing `worker/heat-trigger.js` dispatch every 10
  minutes — no workflow `schedule:` (starts ~8h late here, D-222), no
  new Worker, fifth cron slot stays free. Heat and pick'em dispatches
  fail independently.
- **Workflow guards:** `workflow_dispatch` only, main only,
  `contents: read`, never `pull_request` — it holds
  `PICKEM_GRADE_SECRET` (GitHub Actions secret + Pages env, same value;
  header only, never logged or in a URL; Actions logs are public).
- **Small payloads, conditional download:** validators from the grade
  endpoint's GET; unchanged source with nothing due sends nothing.
- **Changed rows only.** Measured locally (SQLite returned rows; D1
  scan accounting deferred below): no-change ingest = 2 rows read, 0
  written; grading one game with 49 members = 52 rows written (1 game +
  49 picks + graded stamp + sync state). Sync-state timestamp writes
  are throttled to hourly; validators/errors write immediately.
- **No sync in page requests, ever.** Pages read stored rows and show
  last-checked/stale state. Locks use stored kickoff, independent of
  sync.
- **Bad rows skip, never block.** Payload-level problems (season,
  validators, over the 90-game cap — sized under D1's 100
  bound-parameter limit) reject the payload; a bad game row (unknown
  team, bad score/spread, duplicate) is skipped, the valid rows apply,
  and the skip is reported in the ingest response, the workflow log,
  and `pickem_sync_state.last_skipped` (write-on-change, so a
  persistent bad row costs one state write).
- **Deferred until after January** (round-3 item 10): report D1
  `meta.rows_read` (scanned, not returned). Fine for a playoff pool; a
  49-person full season at this cadence needs scan numbers first.

## Schema

- `leagues`: id, name, commissioner (nullable, `ON DELETE SET NULL` — see
  account deletion), sport (`nfl` only in slice 1), settings JSON
  (`mode: ats|su`, `confidence`, `scope: playoffs|full`, `visibility`,
  `maxMembers`), unique invite code, season, created timestamp.
- `league_members`: league + user primary key, display name (unique among
  active members, case-insensitive), role (`commissioner|member`), Super
  Bowl tiebreaker guess, joined timestamp, `removed_at`/`removed_by`.
- `pickem_games`: one canonical game row shared by all leagues (above),
  including `freeze_at`/`spread_frozen_at`.
- `picks`: league + user + game primary key, denormalized
  season/season_type/week (backs the confidence unique index), selection,
  confidence, result, points.
- `pickem_sync_state`: one row of conditional-fetch validators, last
  checked/fetch outcome; validators/errors write immediately, the
  checked timestamp at most hourly.
- `pick_audit`: append-only evidence with old/new JSON. Pick creates/updates
  carry the game id; tiebreaker-guess entries have `game_id NULL` (the Super
  Bowl row may not exist when the guess is made).

Standings are computed from graded picks at read time. There is no
materialized standings table to drift; re-grading reproduces the same
standings.

## API surface

All routes require a session except the operator grade trigger.

- `GET /api/leagues` — leagues the signed-in user belongs to.
- `POST /api/leagues` — create a private league; creator becomes
  commissioner. `displayName` is required.
- `POST /api/leagues/join` — join by 8-character invite code.
  `displayName` is required for new members.
- `GET /api/leagues/:id` — league, members, current week, season standings.
- `GET /api/leagues/:id/week?season=&seasonType=&week=` — one week's games,
  the caller's picks, picks visible after lock, weekly/season standings,
  tiebreaker state, data credit, sync status.
- `PUT /api/leagues/:id/picks` — submit/update picks and/or the Super Bowl
  tiebreaker guess (`tiebreakerTotal`, may be sent with an empty pick list;
  `POST` alias).
- `DELETE /api/leagues/:id/members/:userId` — commissioner removes a member;
  returns the regenerated invite code.
- `GET|POST /api/leagues/grade` — sync status (validators, due clock
  work) and payload ingest for the Actions workflow. Requires
  `PICKEM_GRADE_SECRET` in the Pages environment and the same value in
  the `X-Pickem-Secret` header; refuses to run when unconfigured.
- `GET /api/me/export` — includes `pickemLeagues` (leagues, memberships,
  picks, pick audit). Invite codes appear only for leagues the user
  commissions.

Non-members get `404 league_not_found` for league-scoped routes, so league
existence is not confirmed to outsiders. The invite code is returned only to
the commissioner — members never receive it.

## Rules

### Display names

Chosen by the member at create/join; required, and unique among active
members (case-insensitive; `409 display_name_taken`). It is the only
identity other members see. There is deliberately no fallback to
`user.name` or email: better-auth can default `name` to the email prefix,
which would leak it to the whole league.

### League scope

`settings.scope` defaults to `playoffs` (owner decision 2026-12-13): the
January playoff pool is the launch use case. Playoff-only leagues reject
regular-season picks, season standings aggregate the postseason only, and
the default week opens on the current round. Full-season leagues opt in
with `scope: 'full'` at creation. Leagues can only be created for the
current season.

### Spread freeze

Fixed weekly freeze (owner decision 2026-12-13): **Wednesday noon Eastern**
in the week of the game, playoffs included (`SPREAD_FREEZE` in
`functions/_pickemCore.js`, DST-aware). A kickoff less than 24h after that
Wednesday noon freezes 24h before kickoff instead.

- Before the freeze the stored line is **provisional** and moves with the
  market; the UI labels it with the freeze time.
- The first successful sync at/after the freeze locks the line
  (`spread_frozen_at`); it never moves again. If that sync fails, the next
  one freezes it.
- **ATS picks open only once the line is frozen** (`409 spread_not_frozen`
  before); straight-up leagues pick any time before kickoff.
- No line at the freeze: the first line that appears before kickoff
  freezes. If sync was down through kickoff, the last provisional stored
  before kickoff freezes retroactively. A line first seen after kickoff is
  never adopted — the game shows no line and ATS picks stay ungraded.

### Locks and visibility

Picks lock per game at kickoff, enforced server-side against the stored
`kickoff_at`. A submission containing any locked game is rejected whole
(`409 pick_locked`) — no partial sheets. Other members' picks are returned
only after that game's kickoff. Every accepted creation/change writes a
`pick_audit` row; unchanged picks write nothing.

Confidence values must be unique within the week and inside `1..gameCount`,
validated against the full resulting week (stored picks merged with the
submission) and backed by a unique index at write time, so separate or
concurrent requests cannot store the same value. Values locked on earlier
kickoffs stay reserved. A locked game the member never picked costs the
lowest available confidence value; those values are reserved too.

### Grading

Only final games with both scores grade. Against-the-spread grading uses the
frozen spread; exact equality is a push worth 0. Straight-up grading ignores
the spread; a tied game pushes. An ATS pick on a game with no frozen spread
stays ungraded rather than guessing.

Regular season: confidence leagues award the pick's confidence value for a
win and 0 otherwise; non-confidence leagues award 1.

### Playoff scoring (owner decision, 2026-12-13)

Confidence values stay `1..gameCount` within each round, multiplied by a
round factor so late rounds stay live:

| Round | Games | Multiplier | Max points |
|-------|-------|------------|------------|
| Wild Card | 6 | x1 | 21 |
| Divisional | 4 | x2 | 20 |
| Conference | 2 | x4 | 12 |
| Super Bowl | 1 | x8 | 8 |

Total 61, with 20 points still available after the divisional round — a
trailer 17 back after DIV can still pass a scoreless leader with a perfect
conference/Super Bowl run. (Unmultiplied, the rounds are worth 21/10/3/1 and
any lead over 4 after DIV is uncatchable.) Non-confidence leagues award the
multiplier itself per win (1/2/4/8). Tests pin the round maxima and the
catch-up case.

### Super Bowl tiebreaker

Each member may guess the total points scored in the Super Bowl
(`tiebreakerTotal`, 0-200), submitted with a pick sheet or on its own. It
locks at Super Bowl kickoff (until nflverse posts the SB row, it is
necessarily still open), stays hidden from other members until kickoff, and
every change is audit-logged. Once the Super Bowl is final, season standings
break exact ties (points, wins, fewer losses, fewer pushes) by closest
guess; no guess sorts behind any guess; equal distances share the rank.

### Member removal

The commissioner can remove a member (`DELETE
/api/leagues/:id/members/:userId`, commissioner-only enforced server-side;
the commissioner cannot remove themselves). The membership row, picks and
audit rows are kept with a `removed_at` stamp — deleting the row would
cascade the picks. Removed members disappear from standings, member lists
and locked-pick views. The invite code is regenerated in the same batch,
so the removed member cannot rejoin with the old code; if the commissioner
gives them the new code, rejoining reactivates the membership with picks
intact (the accidental-removal undo). Members leaving on their own is not
built yet.

### Account deletion

Deleting an account must not wipe other members' picks:

- If the departing user commissions a league with other active members,
  commissionership transfers to the earliest-joined active member
  (removed members never inherit it; league row + role updated before
  the user row is deleted).
- A league with no active member remaining is deleted with the account.
- Their own membership, picks and audit rows cascade with the user row;
  nobody else's do. `leagues.commissioner_id` is `ON DELETE SET NULL` as a
  backstop for any deletion path that skips the transfer — never CASCADE.

## Running locally

From the repo root, with dependencies installed (`npm install`):

```sh
# Apply migrations to the local D1 (creates .wrangler state)
npx wrangler d1 migrations apply USER_DB --local

# Serve Pages + Functions. Do NOT pass --d1: wrangler.toml already binds
# USER_DB, and --d1 creates a separate empty local database that migrations
# never touched. Env vars reach Functions via --binding, not the shell.
npx wrangler pages dev . \
  --binding AUTH_SECRET=<redacted> \
  --binding PICKEM_GRADE_SECRET=<redacted> \
  --binding AUTH_BASE_URL=http://localhost:8788 \
  --binding AUTH_TRUSTED_ORIGINS=http://localhost:8788
```

Auth locally needs the same environment the auth runbook describes
(`docs/auth-setup-runbook.md`): at minimum the better-auth secret and, for
magic links, the email provider settings; Google/passkey need their own
configuration. Without those, league APIs correctly return `401
not_signed_in`, which still smoke-tests routing and session gating.

Manual grading against local D1:

```sh
curl -X POST localhost:8788/api/leagues/grade \
  -H 'X-Pickem-Secret: <redacted>' \
  -H 'Content-Type: application/json' -d '{}'
```

If the nflverse sync fails (e.g. no egress from local workerd), the grade
endpoint still grades finals already stored and returns a `syncError`
field instead of failing.

Tests:

```sh
node --test tests/pickemLeagues.test.js tests/pickemRoutes.test.js tests/pickemClient.test.js
node tools/check-manifest.cjs
```

## Rollout order (owner runs this; nothing here is done yet)

Corrected in the round-3 approval (PR #406): sync runs before anyone
tests picks, because before the first sync there are no games to pick.

1. Apply `0012_pickem_leagues.sql` in the D1 dashboard console (Workers &
   Pages -> D1 -> `sportstrata-users` -> Console; paste the file), then
   insert its filename into `d1_migrations`:
   `INSERT INTO d1_migrations (name) VALUES ('0012_pickem_leagues.sql');`
   Do NOT run `wrangler d1 migrations apply --remote` unless 0001-0011 are
   confirmed present in that table: replaying 0002 drops `follows`,
   `preferences` and `audit_log`.
2. Set `PICKEM_GRADE_SECRET` to the same value in the Pages environment
   and in GitHub Actions secrets.
3. Recheck the asset version (branch v405) and D-248 against main, take
   PR #406 out of draft, and merge. (Pages needs the merge deploy for the
   secret from step 2 to take effect.)
4. Run Pick'em Sync by hand from the Actions tab (workflow_dispatch on
   main) and confirm the log shows games ingested. This also proves
   Cloudflare accepts requests from a GitHub runner.
5. Test create, join and pick on the live site. ATS picks open only
   after the Wednesday noon ET freeze.
6. Redeploy `worker/heat-trigger.js` (it now dispatches pick'em too),
   then confirm an automatic run about 10 minutes later, and that the
   Heat Monitor still runs.
7. **Check the Pages Function logs for CPU-limit errors before inviting
   anyone.** The endpoint only diffs a small payload, but that is
   unverified from Cloudflare until this step.

Asset version: the branch carries v405 against main's v404, correct at
rebase time. Recheck against main immediately before merge (step 3); if
main has moved past v405, restamp per D-238.

## Stubbed, deferred, or deliberately absent

- Public leagues/discovery: settings carry `visibility`, but creation forces
  `private` in slice 1. `maxMembers` defaults to 100.
- Audited spread correction and members leaving on their own: not built
  (member removal + invite regeneration shipped in round 2).
- Survivor, daily NBA/MLB, brackets: not built. Postseason NFL works
  through `season_type=3` + `round`.
- Pick reminders/push, recap cards, consensus display, pick analytics: not
  built.
- Payments, entry fees, prizes, rake: deliberately absent and out of scope.
- D1 scan accounting (`meta.rows_read`): deferred until after January
  (round-3 item 10); needed before a full-season 49-person league.
- A second scores source / week certification: grading trusts nflverse with
  the final safeguard above. The shadow-league test should compare against
  the incumbent platform before real money depends on these standings.

## Open questions for Zohn / Claude review

1. Default format: ATS + confidence + playoffs-only is the current default.
   Keep it?
2. For a Splash shadow run, entering Splash's own lines may be needed for
   ATS standings to match the frozen Wednesday lines.
3. Beachhead: shadow-run Steve's league first, or launch the January
   playoff pool as the first real test?
