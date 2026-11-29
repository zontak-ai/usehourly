#!/usr/bin/env bash
# Sourced by the two sync steps of release.yml. A failed sync ends only the sync: the release is already merged, so
# the deploy wait, live check and rollback must still run. It opens the issue itself and writes no STOP, ISSUE_TITLE
# or ISSUE_BODY, so the final step neither comments twice nor overwrites an earlier issue.

# fail_sync <reason>: opens (or comments on) the sync issue, then ends the step with exit 0.
fail_sync() {
  local reason="${1:-unknown reason}" fix body
  trap - ERR
  if [ -n "${SYNC_PR_URL:-}" ]; then
    fix="Sync PR: $SYNC_PR_URL, commit $SYNC_SHA. Fast-forward next to that commit once its checks are green, or make a new sync if next moved."
  else
    fix=$(node scripts/release.mjs sync-hand-fix "${PR_NUMBER:-0}") || fix="see docs/operations.md, Staging and releases, Sync"
    fix="Hand fix: $fix"
  fi
  body="The release merged as ${MERGE_SHA:-unknown}, but next was not synced with main ($reason). The next release PR may conflict. $fix"
  echo "::warning::Sync failed: $reason"
  if ! bash scripts/release-issue.sh "Release: next not synced with main" "$body"; then
    echo "::error::Could not open the sync issue: $reason"
  fi
  exit 0
}
