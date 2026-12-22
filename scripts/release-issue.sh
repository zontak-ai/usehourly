#!/usr/bin/env bash
# Usage: bash scripts/release-issue.sh [--urgent] <title> <body>
# One open issue per title: opens it, or comments on the open one with the same title. A repeat failure
# comments instead of opening another. Needs GH_TOKEN, GH_REPO and the GITHUB_* run variables.
# --urgent: one issue per title ever. A closed one is reopened, and a new one is labelled `urgent` and assigned.
set -euo pipefail

urgent=false
state=open
limit=500
if [ "${1:-}" = "--urgent" ]; then
  urgent=true
  state=all
  # Closed issues count here, so the list is much longer.
  limit=10000
  shift
fi

body="$2

Run: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
found=$(gh issue list --state "$state" --limit "$limit" --json number,title,state \
  | jq -r --arg title "$1" 'map(select(.title == $title)) | .[0] // empty | "\(.number) \(.state)"')
number="${found%% *}"
if [ -n "$number" ]; then
  if [ "${found#* }" = "CLOSED" ]; then gh issue reopen "$number"; fi
  gh issue comment "$number" --body "$body"
  echo "Commented on issue #$number: $1"
elif [ "$urgent" = "true" ]; then
  has_label=$(gh label list --limit 500 --json name | jq 'any(.[]; .name | ascii_downcase == "urgent")')
  if [ "$has_label" = "false" ]; then
    gh label create urgent --color B60205 --description "Production is broken: fix first"
  fi
  gh issue create --title "$1" --body "$body" --label urgent --assignee dzontak
else
  gh issue create --title "$1" --body "$body"
fi
