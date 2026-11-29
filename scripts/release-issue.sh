#!/usr/bin/env bash
# Usage: bash scripts/release-issue.sh <title> <body>
# One open issue per title: opens it, or comments on the open one with the same title. A repeat failure
# comments instead of opening another. Needs GH_TOKEN, GH_REPO and the GITHUB_* run variables.
set -euo pipefail

body="$2

Run: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
number=$(gh issue list --state open --limit 500 --json number,title \
  | jq -r --arg title "$1" 'map(select(.title == $title)) | .[0].number // empty')
if [ -n "$number" ]; then
  gh issue comment "$number" --body "$body"
  echo "Commented on issue #$number: $1"
else
  gh issue create --title "$1" --body "$body"
fi
