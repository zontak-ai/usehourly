#!/usr/bin/env bash
# Usage: bash scripts/release-issue.sh [--urgent] <title> <body>
#        bash scripts/release-issue.sh --close <comment>
# One open issue per title: opens it, or comments on the open one with the same title. A repeat failure
# comments instead of opening another. Needs GH_TOKEN, GH_REPO and the GITHUB_* run variables.
# --urgent: one issue per title ever. A closed one is reopened, and a new one is labelled `urgent` and assigned.
# --close: a release is live. Comments on each open release issue it resolves and closes it; which ones is decided in
# scripts/release.mjs (resolved-issues). Reads SYNC_SHA: empty or not set when this run opened no sync PR.
set -euo pipefail

mode=open
state=open
limit=500
case "${1:-}" in
  --urgent)
    mode=urgent
    state=all
    # Closed issues count here, so the list is much longer.
    limit=10000
    shift
    ;;
  --close)
    mode=close
    shift
    ;;
esac

run_line="Run: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
issues=$(gh issue list --state "$state" --limit "$limit" --json number,title,state)

if [ "$mode" = "close" ]; then
  body="$1

$run_line"
  # Into a variable first: a failure here ends the script, which a process substitution would hide.
  numbers=$(jq --arg syncSha "${SYNC_SHA:-}" '{issues: ., syncSha: $syncSha}' <<< "$issues" \
    | node scripts/release.mjs resolved-issues)
  for number in $numbers; do
    gh issue comment "$number" --body "$body"
    gh issue close "$number"
    echo "Closed issue #$number"
  done
  exit 0
fi

body="$2

$run_line"
found=$(jq -r --arg title "$1" 'map(select(.title == $title)) | .[0] // empty | "\(.number) \(.state)"' <<< "$issues")
number="${found%% *}"
if [ -n "$number" ]; then
  if [ "${found#* }" = "CLOSED" ]; then gh issue reopen "$number"; fi
  gh issue comment "$number" --body "$body"
  echo "Commented on issue #$number: $1"
elif [ "$mode" = "urgent" ]; then
  has_label=$(gh label list --limit 500 --json name | jq 'any(.[]; .name | ascii_downcase == "urgent")')
  if [ "$has_label" = "false" ]; then
    gh label create urgent --color B60205 --description "Production is broken: fix first"
  fi
  gh issue create --title "$1" --body "$body" --label urgent --assignee dzontak
else
  gh issue create --title "$1" --body "$body"
fi
