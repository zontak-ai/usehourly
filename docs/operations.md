# Operating UseHourly

How to see whether the app is healthy, find out why something failed, ship a change and go back when a
change goes wrong. Written for the next person on call, including future you.

## Where it runs

| Piece | What | Where to look |
|---|---|---|
| App | One Cloudflare Worker named `hourly` (Next.js through OpenNext) | Cloudflare dashboard > Workers & Pages > `hourly` |
| Database | Cloudflare D1 `hourly-db` (SQLite) | `npx wrangler d1 ...`; Time Travel keeps 30 days |
| Public address | https://usehourly.app (custom domain, the only public origin) | `wrangler.jsonc` `routes` |
| Pipeline | GitHub Actions `ci.yml`: `check`, `e2e` (4 shards; skipped when `e2e-proof` finds a green push run on the same code, see "Shipping a change"), then `deploy` (with the smoke test) on `main` | https://github.com/zontak-ai/usehourly/actions (free: the repository is public) |
| Secrets | Worker secrets (`AUTH_SECRET`, `RESEND_API_KEY`, `ADMIN_EMAILS`, `TURNSTILE_SECRET_KEY`, OAuth ids/secrets, ...) | `npx wrangler secret list` (names only) |

## CI cost (2026-11-16)

CI runs on GitHub Actions' standard runners, which are free and unlimited for a public repository. CircleCI was used
until 2026-11 and was dropped because its credits cost money. Test reports are kept only when a run fails, for 14 days.

## Read-only tokens for Claude (2026-10-23, issue #199)

Claude reads CI results, logs and delivery status from the command line with **limited, revocable tokens** that the
owner makes and keeps in shell environment variables. There is no shared "Claude" account. Production changes still
need the owner's go every time.

| Variable | Service | Scope | Make it at | Revoke it at |
|---|---|---|---|---|
| `CLOUDFLARE_READ_TOKEN` | Cloudflare | Account: Workers Scripts **Read**, D1 **Read**, Workers Tail **Read**, Account Analytics **Read**; only the Zontak LLC account | https://dash.cloudflare.com/profile/api-tokens > Create Token > Custom token | The same page, ··· > Delete |
| `RESEND_READ_TOKEN` | Resend | Only if Resend offers a read-only key; its keys are "Full access" or "Sending access", so skip it until it does | https://resend.com/api-keys | The same page |
| (none) | GitHub | The `gh` login already in use (CI runs and logs too) | | `gh auth logout` |

Rules: the smallest scope that does the job; never paste a token into a chat, an issue or a file in this repository
(they live in `~/.zshrc` or a password manager's shell integration); rotate a token whenever it may have been seen.
The deploy token stays only in the GitHub Environment `production` (deployment branches: `main`).

**Reading a CI run.** `gh` reads everything, no extra token:

```bash
gh run list --workflow ci.yml --branch main --limit 5   # newest first
gh run view <run-id>                                     # jobs and their status
gh run view <run-id> --log-failed                        # only the failed steps' logs
gh run download <run-id> -n e2e-report-1                 # a shard's report (kept only when it failed)
```

## Is it healthy?

- `GET https://usehourly.app/api/health` answers `{"ok":true}` with 200 when the database answers `SELECT 1`, and 503
  when it does not. Point an uptime monitor at it (and at `https://usehourly.app/api/mcp`, which answers 405 to a GET:
  anything but a timeout means it is up). A monitor should alert a phone, not just an inbox.
- A 200 also says how long the database took: `{"ok":true,"db":{"selectMs":4,"probeMs":6}}` (`SELECT 1`, then one
  indexed read that touches no one's data; on staging, after an automatic deploy, also `version`, the deployed commit). Night Watch's Database monitor compares them with their own 7-day normal.
  Its limits live in Night Watch, not here. Staging's probe sits near 50 ms since 2026-10-27 with no errors: see
  `docs/incidents/2026-10-27-staging-database-probe.md` (no app change; the fix is a Night Watch ticket).
- After every deploy the `deploy` job waits for the health endpoint, then for this build's script files, and runs the smoke test (below). To check by hand: `curl -s -o /dev/null -w "%{http_code}\n" https://usehourly.app/api/health`.

## Reading the logs

Logs are one JSON object per line (`src/lib/log.ts`): `level`, `event`, `time`, extra fields, and for errors an
`error` object with `name`, `message` and a shortened `stack`. Secrets are redacted by key name. `requestId` is
Cloudflare's `cf-ray`, so one request can be followed across lines. Nothing in a log line should be personal data;
if you find some, that is a bug.

- **Search after the fact:** Cloudflare dashboard > Workers & Pages > `hourly` > Logs (Workers Logs, switched on by
  `observability` in the Wrangler config). Filter on `event`, `level` or `requestId`.
- **Watch live:** `npx wrangler tail hourly --format json --status error`, or add `--search invoice_email_failed`.

Events you may see (all `level: "error"`), and what they mean:

| `event` | Meaning | What to do |
|---|---|---|
| `trpc_internal_error`, `timesheet_data_failed` | A tRPC call (`path`, `requestId`), or reading or approving a sign-off link as JSON (`operation`: `read` or `approve`; `requestId` for an approval), failed with an unexpected error; the caller got a 500 | Find the `requestId`, read the `error`; reproduce with the path's scenario test, or `timesheet-data-journey.test.ts` |
| `d1_overloaded` | (`level: "warn"`) D1 refused a rate-limit counter write as over capacity; the visitor got a 503 "busy, try again" (`where`: `write_limit`, `read_limit` or `register_limit`; `message`) | Usually a short burst. If it keeps coming, check D1 metrics and who is sending the burst |
| `render_error` | A server render (page, layout or server component) threw (`path` without query, `routePath`, `routeType`, `digest`, `requestId`) | Find the `requestId`/`digest`, read `error.message`, and open the follow-up fix ticket from that path with a failing test first |
| `health_check_failed` | The database did not answer | Check Cloudflare status; D1 dashboard |
| `support_notice_read_failed` | The "chip in" setting could not be read (the layout shows no note instead of failing) | Usually migration 0033 not applied yet: run `npm run d1:migrate:remote` |
| `invoice_email_failed`, `report_email_failed`, `approval_email_failed`, `verification_email_failed`, `password_reset_email_failed` | The email service refused or was unreachable; the user action itself still worked | Check Resend status and the API key; users can retry |
| `weekly_reminder_failed`, `invoice_reminder_failed` | One reminder in the hourly cron failed; it is retried the next hour where that is safe | Look for a pattern (one bad address vs all) |
| `agent_digest_failed` | The evening email of AI-logged time failed for one person (`userId`, `error`); the claim is undone and the next hourly run tries again that evening | Look for a pattern (one bad address vs all) |
| `housekeeping_sweep_failed` | The hourly clean-up of spent rate limits, email links, OAuth codes and idle OAuth clients failed | Harmless for a while; fix before tables grow |
| `client_credit_undo_failed` | Saving an invoice failed while marking its credits from earlier, and giving them back or undoing the invoice failed too (`userId`, `invoiceId`): a credit may be left marked used by an invoice that is half-saved or gone | Check D1 status; once it answers, find the invoice by `invoiceId` (delete it if it is still there), then set the credit's `used_invoice_id` back to null in `client_credits` |
| `invoice_undo_failed` | Saving an invoice failed while marking its time, and undoing it failed too (`userId`, `invoiceId`): a half-saved invoice may be left, with some of its hours still shown as not invoiced | Check D1 status; once it answers, find the invoice by `invoiceId` and delete it on the Invoices screen, so its hours are not billed twice |
| `invoice_logo_cleanup_failed` | A leftover logo row after deleting an invoice | Harmless |
| `usage_count_failed` (warn) | One page view was not counted (two first views of a day raced, or the database was busy) | Harmless; a steady stream means the usage table needs a look |
| `mcp_internal_error`, `mcp_tool_error`, `mcp_last_used_update_failed`, `mcp_fail_counter_failed`, `mcp_rate_limit_failed` | A failure inside the MCP endpoint (`mcp_fail_counter_failed`: the failed-attempt counter's database write threw; the caller still got the 401. `mcp_rate_limit_failed`, fields `accessId` (the token row id; the logger redacts any key named token) and `error`: the per-token call counter's write threw; the valid call still got its answer) | Same as tRPC; the caller got a plain "try again"; the D1 error behind the counter failures: docs/incidents/2026-12-18-d1-counter-write-invalid-array-buffer.md (reopen only if it recurs) |
| `auth_request_refused` (warn), `sign_out_mark_unreadable` | Auth.js refused a request it cannot handle (`type`, `message`): an unknown /api/auth action, a GET to a credentials callback, or an OAuth callback with no PKCE cookie. The visitor is redirected to the login page. `sign_out_mark_unreadable`: a browser's `signed_out_at` cookie is not a time (`error` names it, never its value); it counts as a log-out now, and the next sign-in replaces it | Harmless (an unreadable mark comes from an edit of the browser's own cookies); a steady stream of refused requests from many `requestId`s means someone is probing /api/auth |
| `auth_failed` | Any other Auth.js error (`type`, `error` with its cause), for example a GitHub/Google callback that failed | Check the provider's status and the secrets |
| `social_sign_in_failed`, `demo_sign_in_failed` | A GitHub/Google or sample-account sign-in failed | Check the provider's status and the secrets |
| `prisma_warmup_failed` | The early connection attempt failed; it reconnects on the first query | Only matters if it repeats |
| `d1_retry` (warn) | A read failed with a short-lived D1 error ("Network connection lost" and similar), or a write was refused because the database was locked (SQLITE_BUSY, nothing applied), and is tried again (`attempt` 1, 2 or 3, `message`); the adapter's own "Error in performIO: %O" line comes with it | Harmless alone; many in a row mean D1 itself is in trouble (Cloudflare status, D1 metrics) |
| `d1_read_failed` | A read failed for good, after any retries (`message`, `attempts`); the adapter's own "Error in performIO: %O" line comes with it | One is a blip; many in a row mean D1 is in trouble |
| `d1_write_conflict` (warn) | A write hit a unique-key clash (`message`, `sql` first 80 characters); the adapter's own "Error in performIO: %O" line comes with it | Usually a handled clash, such as the same new row sent twice. Not expected on `rate_limits`: src/lib/rate-limit.ts creates the row with an upsert (#1037), so look into it |
| `d1_write_failed` | A write failed for any other reason (`message`, `sql` first 80 characters); writes are never retried, except one refused with "database is locked" (it lands here after 3 more tries); the adapter's own "Error in performIO: %O" line comes with it | Read `message`; many in a row mean D1 is in trouble (Cloudflare status, D1 metrics) |
| `drill_started`, `drill_stopped`, `drill_expired` (warn) | STAGING only: a planned test failure began, was stopped or ran out (`fault`, `expires`) | Nothing: errors between started and stopped/expired are the drill (see "Drills") |
| `drill_limit_failed` (warn) | STAGING only: the /api/drill rate-limit counter could not be written; the call got 503 and nothing ran. Field: `message` | One is a D1 blip; many in a row: see d1_write_failed and D1 metrics; "Invalid array buffer length": see docs/incidents/2026-12-18-d1-counter-write-invalid-array-buffer.md |
| `drill_refused` (warn) | STAGING only: a call to `/api/drill` with a wrong or missing token | One is a typo; many is someone guessing (20 per 15 minutes per connection) |
| `drill_read_failed`, `drill_read_timeout` (warn) | STAGING only: the drill setting could not be read (`drill_read_failed`), or the health check's drill reads gave no answer within 1000 ms (`drill_read_timeout`, field `message`); the path runs as if no drill ran | Harmless alone; many `drill_read_timeout` in a row mean staging's D1 is slow |

### Known log noise

Lines that are not ours and need no fix. Match the whole signature, not one frame.

**Stale Server Action after a deploy** (incidents `usehourly:b9180f8241326666`, 2026-10-25, and
`usehourly-staging:b9180f8241326666`, 2026-11-05)

- Sites: production and staging. The same signature appears on staging (`hourly-staging`,
  https://staging.usehourly.app) after each staging deploy. Frame line numbers change between builds (e.g.
  custom-worker.js:59701 vs 59740, `n2` at 71908 vs 71923); the frame names stay.
- Signature: a multi-line `warn` whose frames are `at Object.get` (custom-worker.js), then `rD`, `r$`, `sg`, `sy`,
  `n2`, `p2`, `o8.handleResponse`, `v2`. Line numbers change with each deploy; the frame names stay.
- Warning text (the first line, which Night Watch does not capture):
  `Error: Failed to find Server Action "<id>". This request might be from an older or newer deployment.`
  Its rarer twin, for a malformed id: `The Server Reference ID did not match the expected format.`
- Source: Next.js 16.4.2, `createServerModuleMap()` in `next/dist/server/app-render/manifests-singleton.js` (the
  `Object.get` is its Proxy getter). `handleAction` (`r$`) catches the error, writes it with `console.warn` and answers
  404 with `x-nextjs-action-not-found: 1`; the browser then reloads the page.
- Why: a tab opened before a deploy still holds the old action ids and posts one after the new Worker is live. Each
  click or retry in that tab writes one line, so a few lines within seconds of each other are normal.
- Upstream: https://nextjs.org/docs/messages/failed-to-find-server-action (Next's own page for this message).
- Night Watch triage: close as known noise. Do look further when the lines come with no deploy in the hour before, or
  in a steady stream from many `requestId`s: that is someone posting made-up action ids.

**Bot form post to a page** (incident `usehourly:9bef45d27c59b510`, 2026-11-03 to 2026-11-12)

- Signature: a multi-line `warn` whose first frame is anonymous (`at custom-worker.js:<line>:46`), then `r$`, `sg`,
  `n2`, `p2`, `o8.handleResponse`, `v2`. No `Object.get` or `rD` (that is the stale-action entry above).
- Warning text (the first line, which Night Watch does not capture): `Error: Invalid Server Actions request.`
- Source: Next.js 16.4.2, `next/dist/server/app-render/action-handler.js` (`handleAction`, `r$`): a
  `multipart/form-data` POST to a page with no `next-action` header. Next writes it with `console.warn` and answers
  400 with `x-nextjs-action-not-found: 1`. No screen of the app sends one; bots and scanners do.
- Fixed: `src/proxy.ts` now refuses these with 400 `Bad request` before Next runs (`isStrayFormPost` in
  `src/lib/route-access.ts`; test `e2e/stray-form-post.spec.ts`). A new line with this signature means the guard was
  bypassed: look again, do not close as noise.

## Shipping a change

Pushing to `main` is the release: GitHub Actions (`ci.yml`) runs `npm run ci` (Biome, types, tests with the coverage
floor) and the browser tests (4 shards, unless a green push run already tested the same code), prints a D1 Time Travel bookmark
(step "Record the database restore point (D1 Time Travel bookmark)"), applies D1 migrations (`wrangler d1 migrations apply DB --remote`), deploys, then smoke-tests
the live site. Pull requests run the same checks and browser tests, without the deploy. **When the full browser suite runs:** on a change's pull request, once more on the push to `next`, and on the release PR, `main` and the sync PR only when no finished green push run of `ci.yml` has the same git tree (`git rev-parse HEAD^{tree}`). Job `e2e-proof` (`scripts/e2e-proof.mjs`) decides this before the shards start, and its log names the reused run. When a pull request reuses a run, job `e2e-reused` reports the four checks that the ruleset of `next` requires (`e2e 1/4` to `e2e 4/4`) as success; a push run that reuses a run never reports these names, because a green `e2e n/4` job of a push run is the proof. A failed, cancelled or missing run and a lookup error all run the suite; pull request runs, forks included, are never proof. `check`, the smoke test after a deploy and the nightly `e2e.yml` always run. The 4 shards are planned by time from `e2e/shard-weights.json` (`scripts/e2e-shards.mjs`), and a spec file without a timing counts as an average file; when the shards drift apart, refresh the file as described at the top of `scripts/e2e-shard-weights.mjs`. Run
`npm run ci` before every push. Other workflows: a weekly dependency audit and CodeQL, the nightly audit watch
(`audit-watch.yml`: files one `security` issue per high or critical package on `next`, see "Dependency audit policy"),
and a nightly browser-test run
(`e2e.yml`: every spec on the phone too, plus the "every control" sweep). That run prints its 10 slowest tests in its log (step "Slowest 10 tests") and keeps
`summary.md` in the `e2e-report` artifact.

## Staging and releases (2026-10-21)

**Staging** is a second copy of the site at https://staging.usehourly.app: its own Worker `hourly-staging`, its own D1 database `hourly-staging-db`, its own `AUTH_SECRET`, no cron, and none of the email, robot-check, Google or GitHub settings (so it cannot send mail and cannot sign in with them). It shows a yellow "Staging copy" banner and answers `X-Robots-Tag: noindex`. It holds test data only. Not yet: a Cloudflare Access lock in front of it (dashboard: Zero Trust, Access, Applications).
- **Set up once:** `npx wrangler d1 create hourly-staging-db`, copy `wrangler.staging.example.jsonc` to `wrangler.staging.jsonc` (git-ignored) with the real ids, `npm run staging:deploy` (it also applies every migration to the new database), then `openssl rand -base64 32 | npx wrangler secret put AUTH_SECRET --config wrangler.staging.jsonc`. **For the automatic deploy (owner, once):** in Settings, Environments, create the GitHub environment `staging`. Allow deployments from the branch `main` only, as the environment `production` limits its branches, so that no other branch can read the token. Add the variables `CLOUDFLARE_ACCOUNT_ID` and `D1_DATABASE_ID` (the id of `hourly-staging-db`, never production's) and the secret `CLOUDFLARE_API_TOKEN` with the permissions that the header of `.github/workflows/ci.yml` lists. Then re-run the last `Staging` run, or wait for the next release. After `npm run stress:cleanup-staging`, set `D1_DATABASE_ID` to the new id, otherwise the next automatic deploy is refused.
- **Automatic deploy** (`.github/workflows/staging.yml`, workflow `Staging`): after a green `CI` push run on `main`, it deploys the same commit to staging, waits (up to 5 minutes) until https://staging.usehourly.app/api/health answers 200 with that commit as `version`, and then runs `npm run staging:smoke`. When the time is over, the run fails and names the version that answered and the one expected. While a variable or the token of its GitHub environment is missing, the run ends green with one warning that names what is missing. A failure opens the issue `Staging: the deploy failed`, or comments on the open one; a person closes it, because a live release does not mean that staging is repaired. A failure never affects a release.
- **Deploy a build by hand** (to try a change before its release): `npm run staging:deploy`, then `npm run staging:smoke`. Do not do this while the `Staging` workflow runs; the next release replaces a hand deploy. `staging:deploy` asks Cloudflare whether the config's database id is that of `hourly-staging-db`, then applies the pending migrations, both after the bundle check and before the deploy; a failed check or migration stops the deploy. A hand deploy before the release runs the migrations here first, so a bad one shows up before production; the automatic deploy runs after production. `scripts/staging-deploy.mjs` builds with `.env.local`, `.dev.vars` and the other env files moved aside, because the build copies their values INTO the bundle, and refuses to deploy if any secret value is found in the server bundle. (This was found on the first deploy, which had carried the real email key; it was replaced within the hour. Never build staging with a plain `opennextjs-cloudflare build`.)
- **Test against it:** `E2E_BASE_URL=https://staging.usehourly.app npx playwright test <files>` (sign-up is limited to 5 per hour per connection, so run a few files at a time; tests that read mail from the stand-in mailbox cannot run there). The full suite runs in GitHub on the change's pull request and on the push to `next` (see "Shipping a change").

**Release** (automatic, `.github/workflows/release.yml`): tickets merge into the `next` branch one after another (each cut from `next`, `npm run ci`, targeted e2e, cold review, approval of the before/after page). The workflow releases what is on `next`, as many times a day as needed, with no hand step:
- **Triggers:** a `CI` run from a push to `next` that ends green or failed (`workflow_run`; the release PR's own pull-request run does not count; a failed one leads to the second try below or holds the release), plus one fallback cron every hour (`17 * * * *`). No step depends on the hour, so a late run still releases. Only one release runs at a time (concurrency group `release`); a newer run waits.
- **Nothing to release:** when `git diff origin/main origin/next` is empty, it prints `nothing to release`, opens no PR and ends green.
- **Migration:** when `next` adds a file under `migrations/`, it merges like any other release, but right before the merge it saves a D1 Time Travel bookmark (`wrangler d1 time-travel info`) and posts it in a comment on the release PR, with the migration files, the `next` SHA and the restore command. If the bookmark cannot be read, nothing merges and an issue `Release held: D1 Time Travel bookmark unknown` opens. Each merge attempt posts its own comment. If the site or health check then fails, the issue names the migration files; restoring the database from the bookmark is a hand step.
- **No automatic rollback:** no workflow puts an older version back, because a Worker rollback does not undo a migration. A fault is fixed and deployed again (see "After a deploy").
- **Second try for a wavering browser test:** before it opens or reuses the release PR, the release reads the newest `ci.yml` push run of the commit of `next`. Green: it goes on. Still running: it waits for the end, at most 30 minutes. Cancelled or missing: it goes on. Red: it runs the failed jobs once more (`gh run rerun <id> --failed`), only when all of these hold: (1) it is the run's first attempt; (2) every failed job is `e2e 1/4` to `e2e 4/4`; (3) the failed tests are known from `results.json` (artifact `e2e-timings-<shard>`; a missing or unreadable report, or an error outside any test, counts as not known); (4) none of them is in a guarded spec file (below); (5) no issue `Wavering test: <file> › <test title>` is open for any of them; (6) `next` still points to that commit, read right before the rerun, because a rerun of an old run would cancel the run of the newer commit. It waits for the second attempt itself (again at most 30 minutes). Green: the release goes on, `e2e-proof` reuses this run, and each failed test gets its issue (see "Wavering tests"). A test that passed at Playwright's own retry inside a green push run of `next` gets an issue of the same title too, without holding the release; an open one takes the second try only from that same test (condition 5). Red again, or one of conditions 1 to 5 broken: the release is held. A wait that reaches its limit holds it with the reason timeout. When only `next` has moved (condition 6), the run ends with a warning and no issue: the run of the newer commit decides. **Guarded spec files:** a failure in one of them never gets a second try. The source is `GUARDED_SPECS` in `scripts/release.mjs` (names of `e2e/<name>.spec.ts`). Sign-in: `auth-error`, `login-captcha`, `oauth-consent`, `claim-demo`, `confirm-email-claim`, `public`, `proxy-file-ending`, `first-day-1-start`, `user-menu`, `offline-app`. Amounts of money: `invoice-credits`, `invoice-tax`, `invoice-running-timer`, `invoice-schedule`, `client-list-rate`, `client-currency`, `currency`, `first-day-2-rate`, `first-day-3-invoice`, `ready-to-bill`, `expenses`, `nonbillable-check`, `inbox`, `clients-split`, `invoices-all`, `persona-fixes`. Access of others and account deletion: `agents`, `team`, `share-panels`, `first-day-4-share-delete`, `slide-to-delete`, `timesheet-data`, `invoice-mail-app`. **A new spec file is not guarded until its name is added to that list: whoever adds a test of sign-in, money or access adds it.** **Green gate:** then it opens the PR `Release YYYY-MM-DD HH:MM UTC` next → main (changed files, commit subjects), or reuses the open one, waits up to 60 minutes for every check on the PR to end green (browser tests skipped because the same code already passed count as green, and so does the skipped `npm audit` job; see "Dependency audit policy"). The commit of `next` already carries the green checks of its push run, so the gate also needs a `pull_request` run of each workflow in `scripts/release-pr-workflows.json` for that commit, ended green (the newest one of each counts; runs that ended earlier for the same commit count when the PR is reused). A failed `gh run list` only counts that look as pending. When the limit is reached while such a run is missing or has not ended, the log and the issue of the held release name the workflow. The release reads the list from `next`, because the PR runs the workflows of `next`. **Whoever adds, renames or removes a workflow that starts on a pull request into `main` changes that list in the same PR** (a test compares the two). Then it squash-merges the PR (always a squash: `main` requires linear history, so GitHub refuses a merge commit there). A red check, a conflict with main or a timeout leaves the PR open and opens the issue `Release held: checks on next are not green` (see "Issues" below). When the head commit has several results of the same check (same workflow and name, or same status context), only the one that started last counts, and a newer run that has not finished holds the merge until it ends; the sync PR follows the same rule.
- **Sync:** a squash commit on `main` is not an ancestor of `next`, so the next release PR would conflict. Right after the merge it builds one commit with `git commit-tree` (the tree of `next`, parents `next` and the new `main`, message `Sync next with main after release #N (keeps next's content exactly)`), pushes it to `release-sync/<N>`, and opens a PR into `next` so the checks run on that SHA (`next` has a ruleset that needs them). When they are green it merges that PR with a merge commit (never a squash, never forced). When GitHub refuses that merge with `Base branch was modified` (something else was merged into `next` in the same moment), the step reads the PR again and tries again, at most 5 more times, 5 seconds apart, while the head is still the sync commit and the checks are green. Any other refusal, or the last failed try, opens the issue. This works even when `next` moved meanwhile: the sync commit carries the old tree of `next`, so the merge keeps the newest content of `next` exactly and only adds the release's squash commit as an ancestor. If any step fails, the issue `Release: next not synced with main` opens with the hand fix (one line, in its body), and only the sync ends: the deploy wait and the live check still run. Merging a sync PR by hand: always "Create a merge commit".
- **After the deploy:** it waits for `ci.yml`'s push run for the merge commit (up to 85 minutes), then expects 200 from https://usehourly.app/ and `/api/health` (4 tries, 30 s apart). If either fails, it opens an issue `Release: site or health check failed` and ends red. When the run is red because the live site failed its smoke test, `ci.yml` has already opened the urgent issue, so the release opens none; any other red run opens `Release: deploy run failed`.
- **Issues:** every problem opens one issue per title (`Release skipped: RELEASE_TOKEN is not set`, `Release held: …`, `Release: deploy run not found` / `failed`, `Release: site or health check failed`, `Release: next not synced with main`, and `Release: a step failed` for any other failure, timeout or cancelled run); a repeat comments on the open one, except on the issue of a held release (further down in this point). The body of `Release: a step failed` names the step. When GitHub refused the merge because `next` is behind `main`, it also gives the remedy: merge `main` into `next` through a PR with a merge commit, never a squash. A release that is live and healthy closes the open release issues with a comment that names its PR and merge commit; `Release: next not synced with main` stays open when that release could not open its own sync PR. The urgent `Live site broken after deploy …` issue is not closed this way. **The issue of a held release:** `Release held: checks on next are not green` is labelled `urgent` and assigned to `dzontak`, so that somebody repairs it (an open one that lacks either gets it). Its body tells the present state: the reason (a failed check, a conflict with main, a timeout), why there was no second try when a red push run of `next` held the release, the commit of `next`, the release PR (or that none is open yet), each failed check with the link to its run, and for a failed browser job each test that failed in the end (file, title, first error line; read from `results.json` in the artifact `e2e-timings-<shard>`; a test that passed on a retry has not failed). When a report cannot be read, the body says so. A long list is cut, and the body says how much. It ends with the order: find and repair the cause in a pull request into `next`; the release then starts by itself. Do not merge, start or skip a release by hand, and never delete, skip or loosen a test or a check to make it pass. For a conflict with main the order is for a person, who uses merge commits only (a squash would bring the conflict back): (1) when a PR from `release-sync/<N>` into `next` is still open (`<N>` is the last merged release PR), merge that one with a merge commit once its checks are green, and nothing else is needed; (2) `git fetch && git log --oneline origin/next..origin/main` lists what `main` has: each commit that is not a release was merged into `main` directly; (3) bring each of these into `next` through a PR first, because step 4 keeps the content of `next` exactly; (4) run the sync hand fix that the body holds. A repeat rewrites the body only when the commit, the reason, the failed checks, the failed tests or the reason for no second try changed, and never comments. A closed one is not reopened: the next hold opens a new one. **The issues of wavering tests:** two kinds of test get an issue `Wavering test: <file> › <test title>` (one for desktop and phone), assigned to `dzontak`, with the 20-run count below and this order: "The pull request's check `waver-repeat` runs this test 20 times on the head commit and must show 20 of 20 passed. The fault can be in the page as well as in the test. Never delete, skip or loosen the test to make it pass." (a) A test that failed in the first attempt of a run that is green now: the body has the commit, the error and the links of the failed job in both attempts. (b) A test that failed and then passed at Playwright's own retry (`flaky` in `results.json`) inside a green push run of `next`, guarded files included: the body says that it passed at the retry, and has the commit, whether the file is guarded, the error of the failed try and the link of the job. Such a test does not hold the release, and a report that cannot be fetched or read is only a warning. A test that is both gets one issue, of kind (a). There is one open issue per test for both kinds. **How far a release run looks:** for a run of `next` with a second attempt, at the last 20 commits, so a later run opens the issues that a stopped run did not, also for a second attempt that a person started. For a run that is green at its first attempt, only at the commits since the last release that went live (the newest green `ci.yml` push run of `main`), and at the newest 5 at most, which keeps the step short; a flaky test of an older run is not reported from that run. A live release does not close these issues. Closing one covers every run that ended before the closing (and its own run), so a repaired test is not reported again from an older run. **The 20-run count of a new issue** (`scripts/waver-repeat.mjs count`): before a `Wavering test:` issue opens, the release runs the test 20 times without retries on each screen on which it wavered, in a worktree of that commit of `next` (`npx playwright test e2e/<file> -g <title pattern> --project=<screen> --repeat-each=20 --retries=0`). The body then says `20 runs, N failed` per screen, with the first line of each distinct error. One Playwright run has at most 10 minutes, and all counting of one release run, set-up included, has 20 minutes; a release with a new wavering test takes that much longer. When the count cannot be made (the set-up or the app's server fails, fewer than 20 runs end, there is no readable report, or a limit is reached), the body says `not counted: <reason>`, never 0; the issue still opens and the release goes on. The release does this in three steps (collect the missing issues, count, open them). The counting step, the only one that runs code of `next`, has no token and reads no secret; the processes of the count get no `GITHUB_ENV`, and none stays running. An issue that is already open is not counted again. **The check `waver-repeat`** (`ci.yml`, on pull requests): when the text of the pull request says `Closes #N` and the title of issue N starts with `Wavering test:`, it runs that test 20 times on the head commit on every screen that has it, and fails unless each of those screens shows 20 of 20 passed. The job `waver-target` reads the issue first. The repeats use the normal 2 workers of CI, except a test of the `serial` project, whose repeats run one at a time (`playwright.config.ts`). `waver-repeat` is skipped when the pull request closes no issue of a wavering test, or when the switch is off. It is red, not skipped, when the issue could not be read: then run the failed jobs again. GitHub reports a job that is skipped by its `if` as success, so `waver-repeat` alone can be added to the required checks of `next`: a failed lookup turns that check red too. A run that a person cancelled proves nothing and must be run again. The check uses the pull request's text as it was at the last push: after adding `Closes #N` by hand, push again. **Off switch:** the repository variable `WAVER_REPEAT=off` (Settings, Secrets and variables, Actions, Variables) skips both jobs; it does not stop the count in the release.
- **Dry run:** Actions, Release, Run workflow (`dry_run` is on by default) prints the changed files, the commits and `Migration: <files> (a Time Travel bookmark is saved before the merge)` or `No migration`, and writes nothing. When the push run of `next` is red, it also prints the second-try decision (`Second try: {...}`); it reruns nothing and does not wait for a run that has not ended.
- **Owner set-up (once):** create a fine-grained personal access token with access to zontak-ai/usehourly only, with the repository permissions Contents: Read and write and Pull requests: Read and write. Store it as the repository secret `RELEASE_TOKEN` (Settings, Secrets and variables, Actions). The workflow uses it to open and merge the release PR, and to push the sync branch, open the sync PR and merge it into `next`, because a PR or merge made with the built-in token would not start the checks or the deploy. The bookmark step reuses the production environment's `CLOUDFLARE_API_TOKEN`. After the workflow reaches `main`, run `Release` once by hand with `dry_run` true and read its log.

At most one high-risk ticket (migration, sign-in or security, money, email sending) per release, built first. New features that need outside setup ship hidden behind a setting, like the Google Calendar button.

## Drills: break one thing on purpose, on staging (2026-10-24)

To see Night Watch catch and triage a real failure, staging can break ONE path for a few minutes (`src/lib/drill.ts`, route `/api/drill`).
- **Faults:** `health-503` (`/api/health` answers 503 and logs `health_check_failed`), `health-slow` (`/api/health` answers after 6 s; Night Watch calls over 5 s slow), `entry-list-500` (`entry.list` fails, so Month cannot load entries, and tRPC logs `trpc_internal_error` with `path: entry.list`). Nothing else is touched: no sign-in, money, email or data.
- **Off by default and impossible on production:** the route answers 404 unless the build is the staging build (`NEXT_PUBLIC_APP_ENV=staging`, set only by `npm run staging:deploy`), the address is not usehourly.app, AND the Worker secret `DRILL_TOKEN` (32+ characters) is set. On production the faulted paths do no extra database read.
- **A drilled health 503 says so:** it carries the header `X-Drill: health-503` (the body stays `{"ok":false}`), so triage can tell it from a real outage (`curl -i https://staging.usehourly.app/api/health`). A real database failure has no such header.
- **Always ends:** 10 minutes by default, 15 at most; `stop` ends it at once. The drill is one row in `app_settings` (key `drill`) so every isolate sees it within 5 seconds.
- **Run one:** `node scripts/drill.mjs status`, `node scripts/drill.mjs start health-503 5`, `node scripts/drill.mjs stop` (token from the Keychain item `usehourly-staging-drill-token`).
- **Set up once (owner):** `openssl rand -hex 24 | pbcopy && ~/.claude/bin/secret-save usehourly-staging-drill-token`, then `~/.claude/bin/secret-get usehourly-staging-drill-token | npx wrangler secret put DRILL_TOKEN --config wrangler.staging.jsonc`. To switch drills off for good: `npx wrangler secret delete DRILL_TOKEN --config wrangler.staging.jsonc`.
- Night Watch watches production (site `hourly`, usehourly.app) and staging (site `usehourly-staging`: Worker `hourly-staging` logs, https://staging.usehourly.app/ and https://staging.usehourly.app/api/health). Staging incidents are labelled "UseHourly staging", so a drill never pages as production. Night Watch does not close log incidents by itself; after a fix (or after the drill ends), press Resolve on its board.

## Performance Check: a load test on staging (2026-10-25, issue 311)

One command drives real browsers as stress-test accounts on staging and writes a report of what happened (spec: `docs/specs/performance-check.md`).
- **Run it:** `npm run perf-check -- --users=10,25,50 --minutes=3`. It refuses any address but https://staging.usehourly.app. Each step adds people over 10 seconds; they sign in (4 light, 4 regular, 2 heavy in every 10, the same accounts every run) and go round Month, Log time, the previous day, search, Month's CSV export, Invoices, Clients and the Year summary, with 1 to 3 seconds between actions; regular and heavy people also make one invoice per step. Steps are 70 seconds apart so Cloudflare's per-minute figures never mix two.
- **What it measures:** per action the page data time (first to last tRPC request the action made, from the browser), the whole action time, server errors (5xx or no answer), browser console errors and failed actions; requests per second; then, about 2 minutes after the run, D1 rows read and written and Worker requests and CPU time for each step from Cloudflare's GraphQL analytics (token: `CLOUDFLARE_READ_TOKEN`, then the Keychain item `cloudflare-loader-logs-token`, then `CLOUDFLARE_API_TOKEN`; else `wrangler d1 insights`; else "not measured"). The cost is worked out from Cloudflare's published prices (`PRICES` in `scripts/perf/stats.mjs`).
- **It never crashes:** every action's error or timeout is recorded (when, step, action, page, person, how long, timeout or error) and the person carries on; anything that escapes is written down and the run goes on; the report is ALWAYS written, also on Ctrl-C (partial results, marked as not finished).
- **Server errors in detail:** each 5xx or unanswered request is listed with its procedure(s), status, tRPC code, the start of what the server said, and its `cf-ray` (find it with `npx wrangler tail --config wrangler.staging.jsonc --format json --status error` during the run).
- **Test machine or server?** Per step it records this Mac's load (1-minute average, every 5 s, against its cores) and Node's event-loop lag, and per request the time to first byte (and a Server-Timing total when the app sends one). If page times grow while the server wait stays flat, or the load passes the cores, the slowness is on the test machine; the summary says so.
- **Output:** `.perf/runs/<time>.json` and one self-contained `.perf/runs/<time>.html` (git-ignored), compared with the previous run in that folder. The page follows the private-artifact rules, so it can be published as is.
- **The swarm pass:** without it the normal limits apply and more than about 40 sign-ins in 15 minutes from one machine are refused. With the staging Worker secret `SWARM_TOKEN` (32+ characters) and the same value sent as `x-swarm-token` (from `SWARM_TOKEN` here or the Keychain item `usehourly-staging-swarm-token`, only on `/api/*`), accounts ending `@stress.invalid` skip the per-account tRPC write limit and the login throttle. Same gate as the drill switch: never on the production build or address.
- **Set up once (owner):** `openssl rand -hex 24 | pbcopy`, then `~/.claude/bin/secret-save usehourly-staging-swarm-token`, then `~/.claude/bin/secret-get usehourly-staging-swarm-token | npx wrangler secret put SWARM_TOKEN --config wrangler.staging.jsonc`. To switch it off: `npx wrangler secret delete SWARM_TOKEN --config wrangler.staging.jsonc`.
- Each run adds a few 15-minute "perf check" entries and some invoices to the stress accounts (staging test data). 50 people means 50 browser tabs on this machine: close other heavy work first.

## After a deploy: the smoke test and the urgent issue (2026-12-22)
- **What runs:** the `deploy` job in `ci.yml`, after the deploy on `main`. It waits for `/api/health`, then waits (up to 5 minutes) until the public pages ask for this build's script files and each answers 200 (step "Wait for the new version's script files", which logs whether a 404 came from an old page or a new file not served yet), then runs `e2e/smoke/production.spec.ts` in a real browser (desktop and phone) against the live site: the public pages and the health check, then a throwaway **sample account** (the app deletes it within 24 hours): Month, add an entry, edit it, delete it (the question opens in its card), Invoices, Clients, Year summary, then Month again (a picked day opens beside the calendar, and Whole month lists the month). The phone runs only the public pages test (about 5 s added) and skips the sample account test (about 28 s on the desktop), so that the walk stays under 60 s. An uncaught error, a console error or an HTTP 5xx anywhere fails it. Each reported console error names its source address (without the query string); console errors from `https://challenges.cloudflare.com/` (Cloudflare's robot check) are left out. It touches nobody's data.
- **If it fails:** when the health check or the smoke test fails, the smoke test runs once more after 60 s (`scripts/live-walk.mjs`). That second walk repeats only the tests that failed, or all of them when the health check failed or the first walk names no failed test. A pass then is a green job with a warning. A second failure is a real one: the `deploy` job **stays red** and the job `Report the broken live site` opens one issue `Live site broken after deploy <short sha>`, labelled `urgent` and assigned to dzontak, with the failed tests, the first error line of each, the released commit and the run (its artifact `smoke-report` has the traces). A re-run of the same commit that fails again comments on that issue, and reopens it if it was closed. **What to do:** fix the fault and deploy again (merge the fix into `next`; the release ships it), then close the issue. Nothing rolls back automatically: a Worker rollback does not undo a migration, so old code could run on a new schema. The sample-account limit (5 an hour per connection) skips the test only when it has not failed before, because the limit alone says nothing about the deploy. On a retry or in the second walk the limit is a failure: the earlier failure could not be checked again, so it is reported. The issue then names the limit as the error; the first failure is in the log of the run.
- **The database restore point:** before any migration, the `deploy` job runs the step "Record the database restore point (D1 Time Travel bookmark)", which prints the D1 Time Travel bookmark of the database as it was before this release. If wrangler cannot read it, the release stops before the migrations. A Worker rollback never undoes a migration, so if a migration damaged data: find the bookmark in that step of the run's log (`gh run view <id> --log`), take the `d1 export` backup first (see "2. The database" below), then `npx wrangler d1 time-travel restore hourly-db --bookmark=<bookmark>`.
- **By hand:** `npm run smoke:prod` runs the same test against production; `node scripts/rollback-previous.mjs --dry-run` shows which version a manual rollback would go to, and without `--dry-run` it goes there (check first that the old code fits the new schema). A rollback leaves the Worker on the older version until the next deploy to `main`.
- **Adding to it:** keep it short (a few minutes) and read-only for real users; anything it needs must work with a sample account. When a screen it clicks changes, update the spec in the same pull request (a stale smoke test would open an urgent issue for a good deploy).

## Going back when a deploy goes wrong

The default is to fix the fault and deploy again. Going back is a manual tool; the code and the database undo differently.

### 1. The code (fast: seconds)

```bash
# Versions that have been live, newest last:
npx wrangler deployments list --name hourly

# Put an earlier version back (no build, no CI). Use the Version ID from the list:
npx wrangler rollback <version-id> --name hourly --message "why"
```

Then fix forward: `git revert <bad commit>` and push, so `main` and production agree again. A rollback done with
Wrangler is undone by the next successful deploy from `main`, so revert before pushing anything else.

### 2. The database (slow, and it loses data written since)

Rolling the code back does **not** roll the database back. That is why migrations follow one rule:

> **A migration must work with both the old and the new code.** Add a column that is nullable or has a default; add a
> table; add an index. Never drop or rename something in the same release that stops using it. Remove it in a later
> release, once the old code can no longer be rolled back to.

Following the rule, a code rollback is always safe and the database never needs touching. If data itself is damaged:

```bash
npx wrangler d1 time-travel info hourly-db          # shows the restorable window (30 days)
npx wrangler d1 export hourly-db --remote --output=backups/before-restore.sql   # keep what exists now first
npx wrangler d1 time-travel restore hourly-db --timestamp=<ISO time>            # overwrites live data
npx wrangler d1 time-travel restore hourly-db --bookmark=<bookmark>             # or the exact point before a release
```

The bookmark of the moment before each release's migrations is in that run's `deploy` job log, step
"Record the database restore point (D1 Time Travel bookmark)" (`gh run view <id> --log`).

`npm run d1:backup` writes a full SQL dump to `backups/` (git-ignored: it holds everyone's data).

### Rehearsal status

The `wrangler deployments list` and `wrangler rollback --help` commands were run on 2026-10-18 and work with this
account. **A rollback has not been rehearsed on production**, because there is no staging Worker and the live site
has real users. Rehearse it once during a quiet moment: note the current Version ID, roll back to the previous one,
check `/api/health` and a sign-in, then deploy `main` again and record the time it took here.

## If something is on fire

1. Is it the app (`/api/health` not 200)? Check Cloudflare's status page and the D1 dashboard first.
2. Did a deploy just happen? If yes and it looks related, fix forward: fix the fault and deploy again. Roll back by hand (above) only when the fix takes too long and the old code fits the new schema.
3. Read the error logs for the last 15 minutes (`wrangler tail ... --status error`).
4. A leaked secret: rotate it first (`npx wrangler secret put NAME`), then investigate. Changing `AUTH_SECRET` signs
   everyone out and invalidates one-click email links, which is the correct outcome.
5. Write down what happened and the fix in the issue tracker.

## How the landing page `/` is served

`/` is a static file. Cloudflare Workers static assets serve `.open-next/assets/index.html` for `/` and apply
`.open-next/assets/_headers` before any Worker code runs, so a first visit never waits for an idle Worker to start.
Every other page still goes through the Worker and `src/proxy.ts` (per-request nonce CSP, sign-in check). So does an
unknown address: its 404 is `src/app/global-not-found.tsx` (`experimental.globalNotFound` in `next.config.mjs`), which
reads the proxy's nonce. `npm run build` fails if that 404 (`/_not-found`) or any page but `/` is built static. A signed-out visitor gets the same 404: the proxy rewrites an address not in `src/lib/route-access.ts` to `NOT_FOUND_PATH`, which no route serves.

- **The post-build step:** `npm run landing:static` (`scripts/landing-static.mjs`) runs right after
  `opennextjs-cloudflare build`. It writes the prerendered `.next/server/app/index.html` to `.open-next/assets/index.html`
  with neighbouring `self.__next_f` scripts joined (same order and text; one hash per run), and adds a `/` rule to
  `.open-next/assets/_headers`, keeping the rules already there. The rule holds a Content-Security-Policy that allows the
  page's inline scripts by sha256 hash (the theme boot script and Next.js's own; JSON-LD needs none; no nonce, no
  `'unsafe-inline'`), plus the security headers `next.config.mjs` sets on every other page (HSTS, X-Frame-Options and the
  rest, X-Robots-Tag on staging), both from `src/lib/security-policy.mjs`. Each build computes its own hashes.
- **Its three callers:** `npm run deploy` (the GitHub Actions `deploy` job in `ci.yml`), `npm run preview` and
  `scripts/staging-deploy.mjs` (`npm run staging:deploy`). `src/__tests__/landing-static-callers.test.ts` fails if one of them loses the step.
- **When it fails the deploy:** the prerendered page is missing (`/` is no longer static), the page's canonical origin
  is not `NEXT_PUBLIC_APP_URL` (a page from the other build), an inline script's hash is not in the written `_headers`,
  `script-src` has `'unsafe-inline'`, the `/` rule is already there (run the build again first), or a `_headers` line is
  over Cloudflare's 2,000 characters. It never ships a page whose scripts the browser would block.
- **If the step is skipped** (for example `npx opennextjs-cloudflare build && npx opennextjs-cloudflare deploy` by
  hand): no `index.html` ships, so the Worker serves `/` as before, but with no Content-Security-Policy at all, because
  the proxy no longer runs on `/`. The other security headers still come from `next.config.mjs`. Never deploy by hand.
- **Signed-in visitors:** the page's `SignedInRedirect` asks `/api/auth/session` after it paints and goes to
  `/dashboard/month` when there is a user. That call starts the Worker, but after the first paint. The service worker
  (`public/sw.js`) never caches `/`, so an old copy cannot stall the redirect.
- **Keep these Cloudflare features off for the zone:** Rocket Loader and Email Address Obfuscation. Both inject inline
  scripts that the hash policy blocks. Web Analytics is fine: its beacon is an external script from
  `static.cloudflareinsights.com`, which the policy allows.
- **Check it after a release:** leave staging idle for 15 minutes or more, then run
  `npm run measure:speed -- https://staging.usehourly.app`; the `/` row's "first" should be under 200 ms. Time the HTML response, not the redirect. `curl -sI https://usehourly.app/` should
  show the hash CSP (`'sha256-`, no `'unsafe-inline'` in `script-src`) with HSTS and X-Frame-Options.

## Why is a page slow?
D1 charges a network round trip for every query, so look at how many queries a page runs one after another, not at how
big they are.
1. `PRISMA_QUERY_LOG=1 npm run dev` prints a `QRY <ms> <sql>` line for every query (local only; never set it on the
   Worker). Load the page with an account that has a few thousand entries and count the lines.
2. In the browser's network tab a page should make ONE request to `/api/trpc/...` when it opens (`e2e/request-batches.spec.ts`
   checks this). A second request means a component asked for something late.
3. `npx wrangler d1 execute DB --local --command "EXPLAIN QUERY PLAN <sql>"` shows whether an index is used; the sums
   should say COVERING INDEX.
4. In production, Smart Placement runs the Worker next to the database; the Cloudflare dashboard's D1 metrics show query
   duration and rows read.

## Dependency audit policy

**When the audit runs.** The `audit` job of `.github/workflows/security.yml` runs `npm run audit:prod` (`npm audit --omit=dev --audit-level=high`) weekly, by hand and on pull requests, and must pass there. It is skipped on a pull request into `main` and on this repository's own `release-sync/<N>` pull request into `next`; the same branch name from a fork runs it.

**What holds a release, and what does not.** A new advisory against a package that is already live does not hold a release or the sync after it: holding protects nobody. `Review new dependencies` (job `dependency-review`) does, when the release brings in a new dependency version with a high or critical advisory. It runs on every pull request. Do not start Security by hand on `next` while a release waits: a red run on that commit counts as its newest result and holds the release.

**Who repairs.** The nightly audit watch (`.github/workflows/audit-watch.yml`, 07:00 UTC, `scripts/audit-watch.mjs`) runs the same audit on `next`. For each high or critical package it opens one issue labelled `security` and `hold`, assigned to dzontak, with the advisories, the fix and the `npm ls` chain. Forge does not build it, because the repair needs a new `package-lock.json`: Flow repairs it by hand in a pull request into `next`.
The watch comments (and updates the issue's marker) only when the advisories change, and comments and closes the issue the first night the audit no longer reports the package. Parents that only depend on a vulnerable package get no issue of their own.
A failed audit or GitHub call fails the run and closes nothing.
The nightly run starts once `audit-watch.yml` is on main (the default branch); until then nothing runs.
Known and accepted on 2026-10-18:

- `effect`, `uuid` and `mysql2` are forced to fixed versions through `overrides` in `package.json`, because
  `@prisma/config` pins `effect` 3.20.0, `exceljs` pins `uuid@8` and the Prisma CLI pins `mysql2` 3.24.4. Remove each override once its parent package ships a fixed version.
- Findings only in development tooling (the `shadcn` CLI, `glob`, `mysql2` inside the Prisma CLI) do not ship in the
  Worker; they are cleared by upgrading those tools when fixed versions appear (Dependabot opens the pull requests).

## Load check

`node scripts/load-check.mjs http://localhost:3029` hits the public pages and the health endpoint with a small amount
of concurrency and prints latency percentiles and error counts. It refuses to run against `usehourly.app` unless you
pass `--i-own-this-site`: do not load-test production without telling Cloudflare-side alerting first.

## Speed measure (production)

`npm run measure:speed` (`scripts/measure-speed.mjs`, no dependencies) shows how fast production answers. For
`/api/health`, `/auth/v2/login` and the landing page `/` it waits a pause, sends one first request, then a few more one
after another, and prints a table: endpoint, status, first, median and p90, in ms. The median and p90 cover only the
requests after the first. A time runs from sending the request to the end of the body. Redirects are not followed, so
a `307` (a bad or expired cookie on a signed-in page) shows in the status column. It exits 1 when a path got no answer
or a status of 500 and up.

```
npm run measure:speed -- [base url] [--runs=10] [--pause=10] [--path=/dashboard/month] [--cookie=USEHOURLY_COOKIE]
```

- The base URL defaults to `https://usehourly.app`; give a local or staging URL to measure that instead.
- `--runs` (1 to 50, default 10) requests per path after the first; `--pause` (0 to 120 s, default 10) before each path.
- `--path=` (repeatable) adds a path, for example a signed-in page.
- `--cookie=NAME` reads the Cookie header from the environment variable `NAME`. The value is never printed. To keep it
  out of shell history, copy the `Cookie` header of a signed-in request from the browser's network panel, then run
  `read -s USEHOURLY_COOKIE`, paste, press Enter, and `export USEHOURLY_COOKIE`.

It is safe on production: with the defaults it sends 33 GETs, one at a time, over about 35 seconds, and it never signs
in (it only GETs the login page, so it cannot trip the sign-in limit). "First" means the first request after a pause,
not a guaranteed cold Worker: Cloudflare may answer the landing page from its edge cache.
