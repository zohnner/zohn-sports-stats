#!/usr/bin/env bash
# D-200: post a batch of share links to this week's "📣 Share queue" issue.
# One queue issue per week (weeks start Monday, UTC). The first batch of a new
# week opens that week's issue and closes any older queue: a story more than a
# week old isn't worth posting. Needs GH_TOKEN with issues:write.
# Usage: share-queue.sh <share.md>   (TODAY=YYYY-MM-DD overrides the date, for tests)
# D-234: the video post queue reuses this with QUEUE_LABEL, QUEUE_NAME,
# QUEUE_COLOR, QUEUE_DESC and QUEUE_INTRO; unset, it is the stories queue.
set -euo pipefail

body_file="$1"
today="${TODAY:-$(date -u +%F)}"
dow=$(date -u -d "$today" +%u)
monday=$(date -u -d "$today -$((dow - 1)) days" +%F)
label="${QUEUE_LABEL:-share-queue}"
title="${QUEUE_NAME:-📣 Share queue} — week of $monday"
intro_text="${QUEUE_INTRO:-Stories published this week, ready to post. Each comment below is one batch, with a **Post to X** link and the Reddit text.}"

# --force makes an existing label a success. Any other failure stops here with
# GitHub's reason: `issue create --label` fails on a missing label, and a
# swallowed error left the first video queue unfiled (2026-12-02).
color="${QUEUE_COLOR:-FBCA04}"
if ! [[ "$color" =~ ^[0-9A-Fa-f]{6}$ ]]; then
  echo "QUEUE_COLOR must be 6 hex digits, got '$color' (quote it in YAML: 5319E7 unquoted is a number)" >&2
  exit 1
fi
gh label create "$label" --force --color "$color" \
  --description "${QUEUE_DESC:-Weekly queue of stories to post (D-200)}" >/dev/null

open=$(gh issue list --label "$label" --state open --limit 50 --json number,title \
  --jq '.[] | "\(.number)\t\(.title)"')

num=""
while IFS=$'\t' read -r n t; do
  [ -z "$n" ] && continue
  if [ "$t" = "$title" ]; then
    num="$n"
  else
    gh issue close "$n" --comment "Closed: a new week's queue started ($title). Anything not posted from this one is too old to share."
  fi
done <<< "$open"

if [ -z "$num" ]; then
  intro=$(mktemp)
  printf '%s\n\n%s\n' \
    "$intro_text" \
    "Tick off a batch by reacting 👍 once it's posted. This issue closes itself when next week's queue opens." > "$intro"
  url=$(gh issue create --title "$title" --label "$label" --body-file "$intro")
  num="${url##*/}"
fi

gh issue comment "$num" --body-file "$body_file"
echo "Queued on #$num ($title)"
