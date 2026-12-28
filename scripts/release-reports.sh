# Sourced by release.yml: what a step reads from a ci.yml run of next. Needs GH_TOKEN and GH_REPO.

# newest_push_run <sha>: the newest ci.yml push run of that commit of next, or `null` when it has none.
newest_push_run() {
  gh run list --workflow ci.yml --branch next --event push --commit "$1" \
    --json databaseId,attempt,status,conclusion,url | jq '.[0] // null'
}

# Adds the test report of one browser job (folder, run id, job id) to reports.json, or names what failed in `failed`.
# `listed` is the run whose artifacts this call of collect_reports has already listed.
add_report() {
  local held="$1" id
  if [ "$listed" != "$2" ]; then
    gh api "repos/$GH_REPO/actions/runs/$2/artifacts?per_page=100" > "$held/artifacts.json" \
      || { failed="listing the artifacts"; return 1; }
    listed="$2"
  fi
  id=$(jq -n --slurpfile checks "$held/checks.json" --slurpfile artifacts "$held/artifacts.json" \
    '{checks: $checks[0], artifacts: $artifacts[0]}' | node scripts/release.mjs report-artifact "$3") \
    || { failed="choosing the artifact"; return 1; }
  [ -n "$id" ] || { failed="finding an artifact of this attempt"; return 1; }
  gh api "repos/$GH_REPO/actions/artifacts/$id/zip" > "$held/report.zip" \
    || { failed="downloading the artifact"; return 1; }
  unzip -p "$held/report.zip" results.json > "$held/results.json" || { failed="unzip"; return 1; }
  jq --arg job "$3" --rawfile report "$held/results.json" '.[$job] = $report' "$held/reports.json" \
    > "$held/reports.new.json" || { failed="adding the report"; return 1; }
  mv "$held/reports.new.json" "$held/reports.json"
}

# collect_reports <folder> [command]: reads checks.json (a statusCheckRollup) in that folder and writes reports.json:
# the text of results.json for each browser job id that `command` of scripts/release.mjs lists (by default
# failed-browser-jobs). A report that cannot be fetched is a warning, never a failure.
collect_reports() {
  local held="$1" run job failed listed=""
  echo '{}' > "$held/reports.json"
  node scripts/release.mjs "${2:-failed-browser-jobs}" < "$held/checks.json" > "$held/jobs.txt"
  while read -r run job <&3; do
    add_report "$held" "$run" "$job" || echo "::warning::No test report for job $job: $failed failed."
  done 3< "$held/jobs.txt"
}
