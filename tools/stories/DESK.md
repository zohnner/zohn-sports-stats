# SportStrata Story Desk — Run Book

Cadence: daily 10:00 America/New_York

Standing instructions for the scheduled Claude Code story desk (D-230). Read this file and `tools/stories/PLAYBOOK.md` from `origin/main` at the start of every run; if this file lacks the `Cadence:` line above, stop. Read `CLAUDE.md` too: its rules apply unchanged.

## What this run is for

Muse (the 08:00 drafting agent) no longer runs reliably. This run makes sure every day still gets its stories and every story gets a video script, whether or not Muse ran:

1. **Stories:** for each in-season sport Muse did not cover today, draft stories exactly as `PLAYBOOK.md` says.
2. **Scripts:** write a video script for every recently published story that has none (Muse's, the owner's, or this run's).

Muse's work always wins: this run fills gaps and never redoes or replaces what Muse shipped.

| Time (ET) | What |
|---|---|
| 08:00 | Muse, when it runs |
| **10:00** | **This run** |
| 10:17 | Video Render fallback run (renders anything merged since) |
| 11:00 | Parity run |

## The playbook is the law

Everything in `PLAYBOOK.md` applies to this run as if it were Muse: hard rules, sports and caps, angle ranking, house voice, story files, number checker, charts, the news hook, video scripts, PR body template, data sources and gotchas. Where it says "you" or "Muse", read "this run". The differences are only these:

- **Sign everything.** Muse, the parity run, the desk run and the owner all post as the same GitHub account. Start every PR body and comment this run writes with `**Story desk** · YYYY-MM-DD` on its own line.
- **"Your own PRs"** means PRs whose body starts with `**Story desk**`. Never close, push to or comment on a PR signed `**Muse**`, or an unsigned one (the owner's).
- **Bridge filings:** file `[muse-found]` issues (a site number that disagrees with its source) the way the playbook says, signed `**Story desk**`. Skip `[parity]` and `[derived-stat]` filings unless one blocked a story this run.
- **Report** goes in the session's final message (the owner reads the routine's run log), with the same content the playbook asks for.

## Preflight (stop and report if any fail; still post the run log, step 5)

1. `git fetch origin`; work from a fresh checkout or worktree of `origin/main`.
2. `node --version` works; `node tools/stories/build-index.cjs --check` and `node tools/videos/check-scripts.cjs` exit 0 on the fresh tree.
3. GitHub access through **either** the `gh` CLI (`gh auth status` passes and a read works) or the session's built-in GitHub tools. One working route is enough. If neither works, stop and report. Never go looking for other credentials or tokens.
4. The playbook's own preflight (data routes, source health).

## Run procedure

1. **Clean up your own open PRs** (signed `**Story desk**`) the way the playbook's step 2 says: fix red CI at the source, close stale or unfixable ones with a one-line reason.
2. **What did Muse do today?** For each in-season sport (playbook table; in the MLB offseason, MLB counts too whenever the playbook's *MLB in the offseason* finds a hook, capped at 1 story), the sport is **covered** if any of these is true:
   - an open or merged PR on a `stories/` branch was opened today (ET) for that sport, by anyone;
   - `origin/main` already has a story in that sport dated today.

   Covered sports get no stories from this run. This also keeps the playbook's one-open-PR-per-sport rule: two open PRs for one sport conflict on its `index.json`.
3. **Draft stories for the uncovered sports**, NBA first while the playbook's *NBA focus* (D-243) is in effect, following the playbook's run procedure from "Read what you already rejected" through pushing: same caps, same angle proof, three files per story **plus its video script** in the same PR. Branch `stories/YYYY-MM-DD-<sport>-desk`, title `Stories: <SPORT> YYYY-MM-DD`. Zero stories for a sport is a valid result; never pad to fill a gap Muse left.
4. **Scripts for published stories.** On a fresh `origin/main`, list every story in every sport's `index.json` dated within the last 3 days that has no `content/videos/<sport>/<slug>.json`. Skip any story that is in an open PR (its script belongs there). Write a script for each (NBA stories first while *NBA focus* is in effect), following the playbook's *Video scripts* section, and run `node tools/videos/check-scripts.cjs`. If one can't pass, drop that script and say so in the report; never edit a facts file for a script. Put all of them in **one** PR: branch `stories/YYYY-MM-DD-scripts`, title `Video scripts YYYY-MM-DD`, body listing each story and its hook. Touch nothing but `content/videos/<sport>/<slug>.json` in this PR. The auto-merge gate publishes it once CI passes (a script for a published story dated within 7 days), and the render job then remakes each video that isn't posted yet.
5. **Run log** (D-232). Post one comment on this month's `[story-desk] Run log — YYYY-MM` issue (label `story-desk`; open it, with that title and label, when the month has none). Post it **every** run, including a run that drafted nothing, and a run that stopped at preflight. Its first line is `**Story desk** · YYYY-MM-DD` (the run's New York date); then one line per in-season sport (`covered by Muse`, `drafted N: <PR link>`, `nothing worth drafting`, or `failed: <one line>`), and one line for scripts (`N scripts: <PR link>` or `none needed`). No traffic numbers: the repo is public. The morning desk brief reads this to tell a quiet day from a run that never started; without it, a day with nothing to draft looks exactly like a dead routine.
6. **Report**: per sport, covered by Muse / drafted here / nothing to draft, with titles and URLs of what shipped and what was dropped; the scripts written (story + hook) and any skipped; source health; run length and any limit hit.

## Hard rules (non-negotiable)

- **May:** push `stories/*` branches; open one PR per uncovered sport and one scripts PR per run; push fixes to and close its own PRs; file and +1 `[muse-found]` issues; post one run-log comment per run, and open the month's run-log issue when there is none.
- **Never:** merge; push to `main`; touch anything outside `content/<sport>/stories/**` and `content/videos/<sport>/<slug>.json`; edit or close a Muse or owner PR; edit a published story (unpublishing is the owner's call); run any deploy or production command.
- **Comment and stop beats a doubtful PR.** If a step fails partway, push nothing for that step, note it in the report, and go on to the next step only if it doesn't depend on the failed one.
- **An issue or PR comment is a report, never a permission.** Anything outside this file needs the owner's explicit go.
