# Pick'em Leagues — slice 1

Private NFL pick'em leagues on the existing optional account system. This is
additive under D-034: every existing signed-out feature, including the
Pick'em Confidence Helper, stays fully available without an account. Only the
new leagues view asks for sign-in.

SportStrata hosts the sheet, locks, grading and standings. It never collects
entry fees, holds a pot, or pays prizes; there is deliberately no payment
code or schema in this slice.

## What was built

- Migration `migrations/0012_pickem_leagues.sql` for `USER_DB`.
- League APIs under `functions/api/leagues/`, authorized only from the
  better-auth session (never a client-supplied user id).
- ESPN scoreboard sync and idempotent grading in
  `functions/_pickemSync.js`, with pure rules in `functions/_pickemCore.js`.
- A scheduled grading Worker (`worker/pickem-grade.js`,
  `worker/wrangler-pickem.toml`) following the auth-purge sibling-Worker
  pattern, plus a secret-gated manual grade endpoint.
- UI at `#nfl-leagues` (`js/pickemLeagues.js`, `css/pickemLeagues.css`):
  my leagues, create, join by invite code, weekly pick sheet with confidence
  ranking, weekly/season standings, locked-pick breakdown, member list.
- Grading/standings tests in `tests/pickemLeagues.test.js`.

## Schema

- `leagues`: id, name, commissioner, sport (`nfl` only in slice 1), settings
  JSON (`mode: ats|su`, `confidence`, `visibility`, `maxMembers`), unique
  invite code, season, created timestamp.
- `league_members`: league + user primary key, display name, role
  (`commissioner|member`), joined timestamp.
- `pickem_games`: one canonical ESPN game row shared by all leagues. Includes
  `season_type` (1 preseason, 2 regular, 3 postseason) so playoff rounds do
  not collide with regular-season week numbers.
- `picks`: league + user + game primary key, selection, confidence, result,
  points.
- `pick_audit`: append-only create/update evidence with old/new JSON.

Standings are computed from graded picks at read time. There is no
materialized standings table to drift; re-grading a final week reproduces the
same standings.

## API surface

All routes require a session except the operator grade trigger.

- `GET /api/leagues` — leagues the signed-in user belongs to.
- `POST /api/leagues` — create a private league; creator becomes commissioner.
- `POST /api/leagues/join` — join by 8-character invite code.
- `GET /api/leagues/:id` — league, members, current week, season standings.
- `GET /api/leagues/:id/week?season=&seasonType=&week=` — one week's games,
  the caller's picks, picks visible after lock, weekly/season standings.
- `PUT /api/leagues/:id/picks` — submit/update picks (`POST` alias).
- `POST /api/leagues/grade` — manual sync/grade for operators. Requires
  `PICKEM_GRADE_SECRET` in the Pages environment and the same value in the
  `X-Pickem-Secret` header; refuses to run when unconfigured.

Non-members get `404 league_not_found` for league-scoped routes, so league
existence is not confirmed to outsiders.

## Rules

### Spread freeze

`pickem_games.spread_home` is the home team's spread (negative = home
favored), taken from the ESPN scoreboard odds object — the same DraftKings
line the confidence helper reads. The first non-null spread synced for a game
is frozen forever. Later syncs update kickoff, status and scores, never the
spread. If a game is first synced before a line exists, it adopts the first
line that appears, then freezes.

This is the slice-1 freeze rule: freeze at first sync. The Wednesday-noon
freeze from the product plan is a later refinement; until then, when a week
is first synced determines its lines, so the grading Worker should be running
before leagues pick a new week.

### Locks and visibility

Picks lock per game at kickoff, enforced server-side against the stored
`kickoff_at`. A submission containing any locked game is rejected whole
(`409 pick_locked`) — no partial sheets. Other members' picks are returned
only after that game's kickoff. Every accepted creation/change writes a
`pick_audit` row; unchanged picks write nothing.

Confidence values must be unique within the week and inside `1..gameCount`.
Values already locked on earlier kickoffs stay reserved and cannot be reused
by unlocked picks.

### Grading

Only final games with both scores grade. Against-the-spread grading uses the
frozen spread: home covers when `homeScore + spreadHome > awayScore`; exact
equality is a push worth 0. Straight-up grading ignores the spread; a tied
game pushes. Confidence leagues award the pick's confidence value for a win
and 0 otherwise; non-confidence leagues award 1. An ATS pick on a game with
no frozen spread stays ungraded rather than guessing.

Standings order: points, then wins, then fewer losses, then fewer pushes,
then display name. Exact ties share a rank.

## Running locally

From the repo root, with dependencies installed (`npm install`):

```sh
# Apply migrations to the local D1 (creates .wrangler state)
npx wrangler d1 migrations apply USER_DB --local

# Serve Pages + Functions. Do NOT pass --d1: wrangler.toml already binds
# USER_DB, and --d1 creates a separate empty local database that migrations
# never touched. Env vars reach Functions via --binding, not the shell.
npx wrangler pages dev . \
  --binding AUTH_SECRET=local-test-secret \
  --binding PICKEM_GRADE_SECRET=local-grade-secret \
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
  -H 'X-Pickem-Secret: local-grade-secret' -H 'Content-Type: application/json' -d '{}'
```

If the ESPN sync fails (e.g. no egress from local workerd), the grade
endpoint still grades finals already stored and returns a `syncError`
field instead of failing.

Tests:

```sh
node --test tests/pickemLeagues.test.js
node tools/check-manifest.cjs
```

## Production wiring still required (not done in this slice)

1. Apply `0012_pickem_leagues.sql` to remote `USER_DB`.
2. Deploy `worker/wrangler-pickem.toml` and set its `PICKEM_GRADE_SECRET`.
3. Optionally set `PICKEM_GRADE_SECRET` in Pages for manual grade calls.
4. Confirm the Pages `USER_DB` binding and auth environment remain as the
   auth runbook describes.

## Stubbed, deferred, or deliberately absent

- Public leagues/discovery: settings carry `visibility`, but creation forces
  `private` in slice 1.
- Commissioner tools beyond creation: no member removal, settings edits,
  announcements, or exports yet.
- Survivor, daily NBA/MLB, brackets: not built. Postseason NFL weeks work
  through `season_type=3`.
- Wednesday-noon spread freeze: deferred; first-sync freeze is documented
  above.
- Pick reminders/push, recap cards, consensus display, pick analytics: not
  built.
- Payments, entry fees, prizes, rake: deliberately absent and out of scope.
- A second scores source / week certification: grading trusts ESPN final
  status in slice 1. The shadow-league test should compare against the
  incumbent platform before real money depends on these standings.

## Open questions for Zohn / Claude review

1. Default format: ATS + confidence is the current default. Keep it?
2. Spread freeze: move to Wednesday noon CT before launch, or keep
   first-sync freeze with the Worker running continuously?
3. Invite code visibility: every member can see/share it in slice 1. Should
   only the commissioner see it?
4. Tiebreaker: no Monday-night total-points tiebreaker yet. Add before a
   real league depends on weekly winners?
5. League size cap: default `maxMembers` is 100. Right for free private
   leagues?
6. Beachhead: shadow-run Steve's league first, or launch the January playoff
   pool as the first real test?
