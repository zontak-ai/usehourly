# A live advisory no longer holds a release (issue 1346, 2026-12-30)

- Why: a high advisory against a package that is already live turned `npm audit` red on the release's pull request, and holding the release protects nobody. Release 667 stood 45 hours for it.
- Job `audit` of `security.yml` is skipped on two kinds of pull request: every one into `main`, and this repository's own `release-sync/` pull request into `next`. Without the second, the same advisory would stop the sync right after the release.
- The sync pull request must come from this repository: the repository is public, so the same branch name from a fork still runs the audit.
- `dependency-review` runs on every pull request, so a release that brings in a new high advisory is still stopped.
- A new audit issue also gets the label `hold`: its repair needs a new `package-lock.json`, which Forge cannot make, so Flow repairs it by hand.
- Tests: `audit-watch-listing-journey.test.ts` ("the security workflow") and `audit-watch-journey.test.ts`.
