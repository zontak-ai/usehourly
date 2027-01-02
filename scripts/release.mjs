// The decisions behind the release (.github/workflows/release.yml). The workflow runs git, gh and wrangler
// and asks this module what to do, so every rule here is unit-tested (src/__tests__/release.test.ts).
//   node scripts/release.mjs <command> [arg] < input
//     added-migrations         stdin: `git diff --name-status` lines   prints the added migration files, one per line
//     action                   stdin: JSON { hasChanges }   prints skip | release
//     verdict                  stdin: JSON statusCheckRollup (from `gh pr view`)   prints green | red | pending
//                              for the newest entry of each check
//     release-verdict          stdin: JSON { checks, runs, workflows }: statusCheckRollup, the runs of `gh run list` and
//                              the names in release-pr-workflows.json   prints { verdict, awaitedWorkflows }: green | red
//                              | pending for the release PR, and the workflows whose own run is missing or not ended
//     body                     stdin: JSON { files, commits }   prints the release PR body
//     sync-message <pr>        prints the commit message of the sync that follows release PR <pr>
//     sync-hand-fix <pr>       prints the one-line hand fix for a sync that failed
//     unplanned-issue          stdin: JSON { issueTitle, outcomes, mergeOutput }   prints the ISSUE_TITLE and ISSUE_BODY
//                              lines for a failed run, or nothing when a step already set its own title
//     resolved-issues          stdin: JSON { issues, syncSha }   prints the numbers of the issues a live release closes
//     failed-browser-jobs      stdin: JSON statusCheckRollup   prints `<run id> <job id>`, one line per failed browser job
//     browser-jobs             stdin: JSON statusCheckRollup   prints the same for every browser job, failed or not
//     report-artifact <job id> stdin: JSON { checks, artifacts }   prints the id of the artifact with the test report of
//                              that browser job, or nothing when the run has none of that attempt
//     held-body                stdin: JSON { reason, nextSha, prUrl, checks, reports, lastReleasePr, secondTry,
//                              awaitedWorkflows }   prints the body of the issue of a held release. `reason` is
//                              failed-check, conflict or timeout; `prUrl` is empty when no release PR is open; `reports`
//                              maps a job id to the text of its results.json; lastReleasePr is read for a conflict only;
//                              secondTry ({ code, why }, may be null) says why there was no second try;
//                              awaitedWorkflows (may be absent) is what release-verdict answered at the time limit
//     hold-changed             stdin: JSON { openBody, body }   prints true when `body` has facts that the open issue's
//                              body lacks, otherwise false
//     run-state <attempt>      stdin: JSON run of `gh run list` ({ databaseId, attempt, status, conclusion }) or null
//                              prints missing | pending | green | cancelled | red; an earlier attempt is pending
//     run-checks               stdin: JSON { jobs } of `gh run view`   prints them in the statusCheckRollup shape
//     second-try               stdin: JSON { attempt, checks, reports, openIssueTitles, nextSha, branchSha }   prints
//                              { retry: true }, or { retry: false, isHeld, code, why } for the first broken condition
//     wavering-issues          stdin: JSON { sha, firstChecks, newestChecks, reports }   prints a JSON list of
//                              { title, body, endedAt, sha, projects }: one per test that failed first and passed
//                              later, or that passed at Playwright's own retry; `projects` are those it wavered on
//     new-wavering-issues      stdin: JSON { issues, wavering }   prints the entries of `wavering` that need an issue
// No disk or network: it only reads stdin and prints.
import { SHARD_JOBS } from "./e2e-proof.mjs";
import { failuresIn, flakyTestsIn, plainLine } from "./playwright-report.mjs";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

/** More commit subjects than this make the PR body unreadable; the changed-file list is the full truth anyway. */
export const MAX_LISTED_COMMITS = 50;

/**
 * The browser spec files (e2e/<name>.spec.ts) whose failure never gets a second try. A new spec file is not guarded
 * until its name is added here: whoever adds a test of sign-in, money or access adds it (docs/operations.md).
 */
export const GUARDED_SPECS = [
  // Sign-in
  "auth-error",
  "login-captcha",
  "oauth-consent",
  "claim-demo",
  "confirm-email-claim",
  "public",
  "proxy-file-ending",
  "first-day-1-start",
  "user-menu",
  "offline-app",
  // Amounts of money
  "invoice-credits",
  "invoice-tax",
  "invoice-running-timer",
  "invoice-schedule",
  "client-list-rate",
  "client-currency",
  "currency",
  "first-day-2-rate",
  "first-day-3-invoice",
  "ready-to-bill",
  "expenses",
  "nonbillable-check",
  "inbox",
  "clients-split",
  "invoices-all",
  "persona-fixes",
  // Access of others and account deletion
  "agents",
  "team",
  "share-panels",
  "first-day-4-share-delete",
  "slide-to-delete",
  "timesheet-data",
  "invoice-mail-app",
];

const MIGRATIONS_FOLDER = "migrations/";
const GREEN_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);
const PENDING_STATES = new Set(["pending", "expected"]);

/**
 * The migration files a release would add, from `git diff --name-status` lines (`A\tmigrations/0042_x.sql`).
 * Only added files count: a migration that already shipped is on main, so it shows as unchanged or modified.
 * Returns an empty array when there are none.
 */
export function addedMigrations(nameStatusLines) {
  return nameStatusLines
    .map((line) => line.split("\t"))
    .filter(([status, path]) => status === "A" && path?.startsWith(MIGRATIONS_FOLDER))
    .map(([, path]) => path);
}

/**
 * What this run does: `skip` when next has nothing main lacks, otherwise `release`. A migration does not hold the
 * release back: the workflow saves a D1 Time Travel bookmark before the merge, so the list is accepted but unused.
 * @param {{ hasChanges: boolean, addedMigrations?: string[] }} plan
 */
export function releaseAction({ hasChanges }) {
  return hasChanges ? "release" : "skip";
}

const isCommitStatus = (check) => check?.state !== undefined;

/** One check as green, red or pending. Check runs carry status/conclusion; older commit statuses carry state. */
function checkState(check) {
  if (isCommitStatus(check)) {
    const state = String(check.state).toLowerCase();
    if (state === "success") return "green";
    return PENDING_STATES.has(state) ? "pending" : "red";
  }
  if (String(check?.status).toLowerCase() !== "completed") return "pending";
  return GREEN_CONCLUSIONS.has(String(check.conclusion).toLowerCase()) ? "green" : "red";
}

/** What makes two entries results of the same check: workflow and name of a check run, context of a commit status. */
const checkId = (check) =>
  JSON.stringify(isCommitStatus(check) ? [check.context] : [check.workflowName ?? "", check.name]);

/**
 * When an entry started, as a number. A time not after 1970 is no start time (tools print a zero time for it). Without
 * one, an unfinished entry is the newest (Infinity); a finished one cannot be ordered (NaN compares as neither).
 */
function startOf(check) {
  const started = Date.parse(check.startedAt ?? "");
  if (started > 0) return started;
  return checkState(check) === "pending" ? Number.POSITIVE_INFINITY : Number.NaN;
}

/** The entries that no later start of the same check has replaced. Entries with an equal start all stay. */
function newestEntries(checks) {
  return checks.filter(
    (check) => !checks.some((other) => checkId(other) === checkId(check) && startOf(other) > startOf(check)),
  );
}

/**
 * The verdict on the newest entry of each of a pull request's checks (the head commit can have a push run and a pull
 * request run, so an old result of a check can stand beside its newer one): `red` when any failed (failure, cancelled,
 * timed_out, or any other unhappy end), `pending` while any is still queued or running, `green` only when every one
 * ended success, neutral or skipped. An empty list is `pending`, never `green`: the checks may not have started yet.
 */
export function checksVerdict(checkRuns) {
  const states = newestEntries(checkRuns).map(checkState);
  if (states.includes("red")) return "red";
  if (states.length === 0 || states.includes("pending")) return "pending";
  return "green";
}

/**
 * The verdict on the release PR. Its commit already carries the checks of the push run of `next`, so a green check list
 * does not show that the PR's own checks exist yet: each of `workflows` also needs a run of the event `pull_request`
 * among `runs` (the answer of `gh run list` for that commit), and only its newest one counts. `awaitedWorkflows` are
 * those whose own run is missing or has not ended.
 */
function releaseVerdict({ checks, runs, workflows }) {
  const ownRuns = runs
    .filter((run) => run.event === "pull_request")
    .map(({ workflowName, status, conclusion, createdAt }) => {
      return { workflowName, name: workflowName, status, conclusion, startedAt: createdAt };
    });
  // Each in a call of its own, never in one list with `checks`: a run and a job with the same name stay apart.
  const own = workflows.map((workflow) => ({
    workflow,
    verdict: checksVerdict(ownRuns.filter((run) => run.workflowName === workflow)),
  }));
  const verdicts = [checksVerdict(checks), ...own.map(({ verdict }) => verdict)];
  return {
    verdict: ["red", "pending"].find((state) => verdicts.includes(state)) ?? "green",
    awaitedWorkflows: own.filter(({ verdict }) => verdict === "pending").map(({ workflow }) => workflow),
  };
}

/** The release PR body: the changed files, then the commit subjects (newest first, at most MAX_LISTED_COMMITS). */
export function releaseBody({ files, commits }) {
  const listed = commits.slice(0, MAX_LISTED_COMMITS);
  const hidden = commits.length - listed.length;
  const lines = [
    "Release of `next` to `main`. The changed files are the full truth; squash releases keep commits that already shipped in the list below.",
    "",
    "## Changed files",
    ...files.map((file) => `- \`${file}\``),
    "",
    "## Commits",
    ...listed.map((subject) => `- ${subject}`),
    ...(hidden > 0 ? [`(and ${hidden} more)`] : []),
  ];
  return `${lines.join("\n")}\n`;
}

/** The commit message (and sync PR title) of the merge that brings main's squash commit into next, for release PR `prNumber`. */
export function syncMessage(prNumber) {
  return `Sync next with main after release #${prNumber} (keeps next's content exactly)`;
}

/**
 * The one-line hand fix for a failed sync. The message is in double quotes: the apostrophe in `next's` breaks single quotes.
 * Returns the line; run it in a clone, then open a PR into next and merge it with a merge commit once the checks are green.
 */
export function syncHandFix(prNumber) {
  const make = `sha=$(git commit-tree origin/next^{tree} -p origin/next -p origin/main -m "${syncMessage(prNumber)}")`;
  const push = `git push origin $sha:refs/heads/release-sync/${prNumber}`;
  return `git fetch && ${make} && git diff --quiet origin/next $sha && ${push}; then open a PR from release-sync/${prNumber} into next and, once its checks are green, merge it with a merge commit (never a squash)`;
}

const nonEmptyLines = (text) => text.split("\n").filter((line) => line.trim() !== "");

const UNPLANNED_TITLE = "Release: a step failed";
const HELD_TITLE = "Release held: checks on next are not green";
const NOT_SYNCED_TITLE = "Release: next not synced with main";

/**
 * Every issue title the release writes (release.yml and release-sync-fail.sh). Exact titles, not a prefix: an issue
 * that a person wrote is never closed.
 */
export const RELEASE_ISSUE_TITLES = [
  "Release skipped: RELEASE_TOKEN is not set",
  HELD_TITLE,
  "Release held: D1 Time Travel bookmark unknown",
  "Release: deploy run not found",
  "Release: deploy run failed",
  "Release: site or health check failed",
  NOT_SYNCED_TITLE,
  UNPLANNED_TITLE,
];

const MERGE_STEP = "Merge the release PR";
/** GitHub's own words when it refuses to merge a branch that is behind its base. */
const BEHIND_BASE = "not up to date with the base branch";
/** An empty outcome is a step that never started. */
const OUTCOME_LINE = /^(.+)=(success|failure|cancelled|skipped|)$/;

/** One `<step name>=<outcome>` line. */
function parseOutcome(line) {
  const match = OUTCOME_LINE.exec(line.trim());
  if (!match) throw new Error(`Cannot read the step outcome "${line}": expected <step name>=<outcome>`);
  return { step: match[1], outcome: match[2] };
}

/**
 * The GITHUB_ENV lines (ISSUE_TITLE, ISSUE_BODY) for a run that failed or was cancelled at a step without an issue of
 * its own. Empty when `issueTitle` is set: that step already described its failure.
 * @param {{ issueTitle: string, outcomes: string, mergeOutput: string }} run `outcomes` has one
 *   `<step name>=<outcome>` line per step; `mergeOutput` is what `gh pr merge` printed.
 */
export function unplannedIssue({ issueTitle, outcomes, mergeOutput }) {
  if (issueTitle !== "") return "";
  const ended = nonEmptyLines(outcomes)
    .map(parseOutcome)
    .find(({ outcome }) => outcome === "failure" || outcome === "cancelled");
  let body = "The release run failed or was cancelled, but the step is not known.";
  if (ended?.outcome === "failure") body = `The release run failed at the step \`${ended.step}\`.`;
  if (ended?.outcome === "cancelled") {
    body = `The release run was cancelled (by hand or by a timeout) at the step \`${ended.step}\`.`;
  }
  if (ended?.step === MERGE_STEP && mergeOutput.includes(BEHIND_BASE)) {
    body +=
      " Cause: `next` is behind `main`. Remedy: merge `main` into `next` through a PR with a merge commit, never a squash.";
  }
  return `ISSUE_TITLE=${UNPLANNED_TITLE}\nISSUE_BODY=${body}`;
}

/** The failed checks: the newest entry of each check that ended red, one per check. */
function failedChecks(checks) {
  const red = newestEntries(checks).filter((check) => checkState(check) === "red");
  return [...new Map(red.map((check) => [checkId(check), check])).values()];
}

const checkName = (check) => (isCommitStatus(check) ? check.context : check.name);
const JOB_LINK = /\/actions\/runs\/(\d+)\/job\/(\d+)$/;

const isBrowserJob = (check) =>
  !isCommitStatus(check) && check.workflowName === "CI" && SHARD_JOBS.includes(check.name);

/** The jobs of ci.yml's browser suite, with the ids from their link (undefined when the link names none). */
function browserJobs(checks) {
  return checks.filter(isBrowserJob).map((check) => {
    const [, runId, jobId] = JOB_LINK.exec(check.detailsUrl ?? "") ?? [];
    return { check, shard: SHARD_JOBS.indexOf(check.name) + 1, runId, jobId };
  });
}

/** The browser jobs that failed. */
const failedBrowserJobs = (checks) => browserJobs(failedChecks(checks));

/**
 * The id of the artifact with the test report of the browser job `jobId`: the newest one of its shard that was
 * made between the start and the end of the job (every attempt of a run keeps its own, under one name). Without an end
 * time there is no upper bound. Undefined when there is none.
 */
function reportArtifact(jobId, { checks, artifacts }) {
  // Not only the newest entry of each check: the list can hold the jobs of two attempts.
  const job = browserJobs(checks).find((listed) => listed.jobId === jobId);
  if (!job) throw new Error(`report-artifact: ${jobId} is not the id of a browser job in "checks"`);
  const name = `e2e-timings-${job.shard}`;
  // Without a start time, startOf gives NaN and no artifact is new enough. As for a start, a zero time is no end time.
  const completed = Date.parse(job.check.completedAt ?? "");
  const end = completed > 0 ? completed : Number.POSITIVE_INFINITY;
  const usable = artifacts
    .filter((artifact) => artifact.name === name && !artifact.expired)
    .filter((artifact) => Date.parse(artifact.created_at) >= startOf(job.check))
    .filter((artifact) => Date.parse(artifact.created_at) <= end);
  return usable.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.id;
}

/** Title and body of the held issue stay under this many characters; the lines that do not fit are counted as cut. */
const MAX_ISSUE_LENGTH = 4000;
const HASH_LENGTH = 16;
const UNREAD = "unread";

const HELD_REASONS = {
  "failed-check": "a check failed",
  conflict: "the release PR conflicts with main",
  timeout: "timeout, the checks did not all finish green in time",
};

const REPAIR_ORDER =
  "Find and repair the cause in a pull request into `next`; the release then starts by itself. Do not merge, start or skip a release by hand. Never delete, skip or loosen a test or a check to make it pass.";

/** What a person does about a conflict with main; `lastReleasePr` is the last merged release PR. */
function conflictOrder(lastReleasePr) {
  return [
    "A person does this, with a merge commit: a squash merge would bring the conflict back.",
    "",
    `1. When a pull request from \`release-sync/${lastReleasePr}\` into \`next\` is still open, a person merges that one with a merge commit once its checks are green; then the conflict is gone and the steps below are not needed.`,
    "2. Run `git fetch && git log --oneline origin/next..origin/main`: each commit that is not a release (`Release ... UTC (#N)`) was merged into main directly.",
    "3. Bring each of these into `next` through a pull request and merge it first, because step 4 keeps the content of `next` exactly.",
    "4. Run this line:",
    "",
    "```",
    syncHandFix(lastReleasePr),
    "```",
  ].join("\n");
}

const hashOf = (facts) => createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, HASH_LENGTH);

/**
 * The tests that `read` finds in a job's report (by default the failed ones), or the sentence that says why they are not
 * known.
 */
function testsIn(reportText, read = failuresIn) {
  if (reportText === undefined) return { problem: "the report is missing" };
  try {
    return { failures: read(reportText) };
  } catch (error) {
    return { problem: `the report could not be read (\`${plainLine(String(error?.message ?? error))}\`)` };
  }
}

/**
 * The hidden last line of the held issue: what a later hold compares to know whether the facts changed. A new run link
 * or error text is no new fact, so neither is in it.
 */
function heldMarker({ reason, nextSha, failed, jobs, code, awaitedWorkflows }) {
  // Added only when there are any, so the markers of open issues without them still compare as equal.
  const awaited = awaitedWorkflows.length > 0 ? [[...awaitedWorkflows].sort()] : [];
  const state = hashOf([nextSha, reason, failed.map(checkId).sort(), ...awaited]);
  const tests = jobs.map(({ shard, failures }) => {
    if (!failures) return `${shard}:${UNREAD}`;
    const names = failures.map(({ file, test }) => JSON.stringify([file ?? "", test]));
    return `${shard}:${hashOf([...new Set(names)].sort())}`;
  });
  const secondTry = code ? ` try=${code}` : "";
  return `<!-- release-held state=${state} tests=${tests.sort().join(",")}${secondTry} -->`;
}

/** `try=` is absent when no second try was decided, and on issues that were written before there was one. */
const HELD_MARKER = /<!-- release-held state=([0-9a-f]+) tests=([0-9a-z:,]*)(?: try=([a-z-]+))? -->/g;

/** The facts in the last marker of a body, or undefined when it has none. */
function markerIn(body) {
  const marker = [...body.matchAll(HELD_MARKER)].at(-1);
  if (!marker) return undefined;
  const tests = marker[2].split(",").filter(Boolean);
  return { state: marker[1], tests: new Map(tests.map((entry) => entry.split(":"))), code: marker[3] };
}

/**
 * Whether the body of a new hold replaces the open issue's body. Tests that cannot be read this time never replace
 * tests that were read, so a short GitHub fault changes nothing.
 */
function hasNewFacts({ openBody, body }) {
  const next = markerIn(body);
  if (!next) throw new Error('hold-changed: "body" on stdin has no release-held marker');
  const open = markerIn(openBody);
  if (open?.state !== next.state) return true;
  // The reason for no second try follows from the reports, so a report that was read before and cannot be read now
  // changes the reason without a new fact.
  const isReportLost = [...next.tests].some(
    ([shard, tests]) => tests === UNREAD && open.tests.has(shard) && open.tests.get(shard) !== UNREAD,
  );
  if (open.code !== next.code && !isReportLost) return true;
  return [...next.tests].some(([shard, tests]) => {
    const openTests = open.tests.get(shard);
    return openTests === undefined || (tests !== UNREAD && tests !== openTests);
  });
}

const checkLine = (check) => {
  const link = isCommitStatus(check) ? "" : (check.detailsUrl ?? "");
  return `- \`${plainLine(checkName(check))}\`${link && `: ${link}`}`;
};

const testLine = (jobName, { file, test, error }) => {
  const where = file ? `\`${plainLine(file)}\`, ` : "";
  return `- \`${jobName}\`: ${where}\`${test}\`: \`${error}\``;
};

/** The line that says how much was left out. */
function cutLine(checks, tests) {
  const parts = [checks > 0 && `failed checks: ${checks}`, tests > 0 && `failed tests: ${tests}`].filter(Boolean);
  return `Cut for length, not listed here (see the checks of the commit): ${parts.join(", ")}.`;
}

/** The first `lines` that fit into `room` characters, each with its line break. */
function fitting(lines, room) {
  let used = 0;
  const tooLong = lines.findIndex((line) => {
    used += line.length + 1;
    return used > room;
  });
  return tooLong < 0 ? lines : lines.slice(0, tooLong);
}

/**
 * The body of the issue of a held release: the reason, the commit of next, the release PR, each failed check with its
 * link, for each failed browser job its failed tests, and the order. Everything from a report or a check is shown as
 * inert code. With the title it stays under MAX_ISSUE_LENGTH.
 * @param {{ reason: "failed-check" | "conflict" | "timeout", nextSha: string, prUrl: string, checks: object[],
 *   reports: Record<string, string>, lastReleasePr?: number, secondTry?: { code: string, why: string } | null,
 *   awaitedWorkflows?: string[] }} hold
 *   `checks` is the statusCheckRollup, `reports` maps a job id to the text of its results.json
 */
export function heldIssueBody(hold) {
  const { reason, nextSha, prUrl, checks, reports, lastReleasePr, secondTry, awaitedWorkflows = [] } = hold;
  const failed = failedChecks(checks);
  const jobs = failedBrowserJobs(checks).map((job) => ({ ...job, ...testsIn(reports[job.jobId]) }));
  const checkLines = failed.map(checkLine);
  const testLines = jobs.flatMap(({ check, failures = [] }) => failures.map((test) => testLine(check.name, test)));
  const notes = jobs
    .filter(({ problem }) => problem)
    .map(({ check, problem }) => `- \`${check.name}\`: ${problem}, so its failed tests are not known.`);

  const awaitedNames = awaitedWorkflows.map((name) => `\`${plainLine(name)}\``).join(", ");
  const head = [
    `Not merged: ${HELD_REASONS[reason]}.`,
    ...(awaitedNames ? [`The release PR's own run is missing or has not ended: ${awaitedNames}.`] : []),
    ...(secondTry ? [`No second try: ${secondTry.why}.`] : []),
    "",
    `Commit of \`next\`: ${nextSha}`,
    `Release PR: ${prUrl || "none is open yet."}`,
  ];
  const order = reason === "conflict" ? conflictOrder(lastReleasePr) : REPAIR_ORDER;
  const marker = heldMarker({ reason, nextSha, failed, jobs, code: secondTry?.code, awaitedWorkflows });
  const bodyWith = ({ checks: listedChecks, tests: listedTests, cut }) =>
    [
      ...head,
      ...(failed.length > 0 ? ["", "Failed checks:", ...listedChecks] : []),
      ...(jobs.length > 0 ? ["", "Failed tests:", ...notes, ...listedTests] : []),
      ...(cut ? ["", cut] : []),
      "",
      order,
      "",
      marker,
    ].join("\n");

  // The room for the lists is what the rest leaves, with the longest possible cut line. The 2 are the newline that
  // ends the body and the one character that keeps title and body under the limit.
  const reserved = bodyWith({ checks: [], tests: [], cut: cutLine(checkLines.length, testLines.length) });
  const room = MAX_ISSUE_LENGTH - HELD_TITLE.length - reserved.length - 2;
  const listedChecks = fitting(checkLines, room);
  const usedByChecks = listedChecks.reduce((used, line) => used + line.length + 1, 0);
  const isCheckCut = listedChecks.length < checkLines.length;
  const listedTests = isCheckCut ? [] : fitting(testLines, room - usedByChecks);
  const hiddenChecks = checkLines.length - listedChecks.length;
  const hiddenTests = testLines.length - listedTests.length;
  const cut = hiddenChecks + hiddenTests > 0 ? cutLine(hiddenChecks, hiddenTests) : "";
  return bodyWith({ checks: listedChecks, tests: listedTests, cut });
}

/**
 * The state of the newest push run of a commit, seen from attempt `wantedAttempt`. Right after a rerun the run can still
 * show the result of the earlier attempt, which counts as pending.
 */
function runState(run, wantedAttempt) {
  if (run === null) return "missing";
  if (run.attempt < wantedAttempt) return "pending";
  if (run.conclusion === "cancelled") return "cancelled";
  return checkState(run);
}

const andMore = (count) => (count > 1 ? ` (and ${count - 1} more)` : "");
const noSecondTry = (code, why) => ({ retry: false, isHeld: true, code, why });

/** Why the failed tests of these jobs are not all known, or undefined when they are. */
function unknownTests(jobs) {
  if (jobs.length === 0) return "the run is red but names no failed job, so no failed test is known";
  const unread = jobs.find(({ problem }) => problem);
  if (unread) return `the failed tests of \`${unread.check.name}\` are not known: ${unread.problem}`;
  const unnamed = jobs.find(({ failures }) => failures.some(({ file }) => !file));
  return unnamed && `the report of \`${unnamed.check.name}\` has an error that belongs to no spec file`;
}

const SPEC_SUFFIX = /\.spec\.ts$/;
const isGuarded = (file) => GUARDED_SPECS.includes(basename(file).replace(SPEC_SUFFIX, ""));

const WAVERING_PREFIX = "Wavering test:";
const TITLE_SEPARATOR = " › ";
/** A spec or setup file below e2e/: waver-repeat.mjs gives it to Playwright as `e2e/<file>`. */
const TEST_FILE = /^[\w./-]+\.(spec|setup)\.ts$/;

/** The title of the issue of a wavering test: one per test, whichever screen (desktop or phone) it failed on. */
const waveringTitle = ({ file, title }) => `${WAVERING_PREFIX} ${plainLine(file)}${TITLE_SEPARATOR}${title}`;

/**
 * The file and test title in the title of a wavering test's issue, or undefined for the title of another issue. Throws
 * when it starts like one but does not name a test file below e2e/ and a title.
 */
export function waveringTestOf(issueTitle) {
  if (!issueTitle.startsWith(WAVERING_PREFIX)) return undefined;
  const [file, ...rest] = issueTitle.slice(WAVERING_PREFIX.length).trim().split(TITLE_SEPARATOR);
  const title = rest.join(TITLE_SEPARATOR);
  if (!TEST_FILE.test(file) || file.includes("..") || title === "") {
    throw new Error(`Cannot read the test file and title of the issue title: ${plainLine(issueTitle)}`);
  }
  return { file, title };
}

/**
 * Whether a red push run of next gets its second try: `{ retry: true }`, or the first of the six conditions that is
 * broken. `isHeld` false means that the release run only ends: next has moved, and the newer commit's run decides.
 * @param {{ attempt: number, checks: object[], reports: Record<string, string>, openIssueTitles: string[],
 *   nextSha: string, branchSha: string }} run `checks` are the jobs of the newest attempt in the statusCheckRollup shape,
 *   `branchSha` is where next points now
 */
export function secondTryDecision({ attempt, checks, reports, openIssueTitles, nextSha, branchSha }) {
  if (attempt !== 1) return noSecondTry("not-first-attempt", `the run already had its second try (attempt ${attempt})`);
  const others = failedChecks(checks).filter((check) => !isBrowserJob(check));
  if (others.length > 0) {
    const name = `\`${plainLine(checkName(others[0]))}\`${andMore(others.length)}`;
    return noSecondTry("other-job", `a job that is not a browser test failed: ${name}`);
  }
  const jobs = failedBrowserJobs(checks).map((job) => ({ ...job, ...testsIn(reports[job.jobId]) }));
  const unknown = unknownTests(jobs);
  if (unknown) return noSecondTry("tests-unknown", unknown);
  const tests = jobs.flatMap(({ failures }) => failures);
  const guarded = [...new Set(tests.map(({ file }) => file).filter(isGuarded))];
  if (guarded.length > 0) {
    return noSecondTry("guarded", `\`${plainLine(guarded[0])}\` is a guarded spec file${andMore(guarded.length)}`);
  }
  const reported = [...new Set(tests.map(waveringTitle))].filter((title) => openIssueTitles.includes(title));
  if (reported.length > 0) {
    return noSecondTry("open-issue", `an issue is still open: \`${reported[0]}\`${andMore(reported.length)}`);
  }
  if (branchSha !== nextSha) {
    const why = "`next` no longer points to the commit of this release";
    return { retry: false, isHeld: false, code: "next-moved", why };
  }
  return { retry: true };
}

const WAVERING_ORDER =
  "The pull request's check `waver-repeat` runs this test 20 times on the head commit and must show 20 of 20 passed. The fault can be in the page as well as in the test. Never delete, skip or loosen the test to make it pass.";
const WAVERING_MARKER = /<!-- release-wavering run=(\d+) -->/g;
const runIn = (body) => [...body.matchAll(WAVERING_MARKER)].at(-1)?.[1];

/** When a job ended; throws an error that names the job when it has no readable end time. */
function endOf(job, where = "") {
  if (!(Date.parse(job.completedAt ?? "") > 0)) {
    throw new Error(`wavering-issues: "completedAt" of job "${job.name}"${where} is missing`);
  }
  return job.completedAt;
}

const laterTime = (first, second) => (Date.parse(second) > Date.parse(first) ? second : first);

/** The job of the newest attempt that has the name of a failed job of the first one, with a readable end time. */
function sameJob(newestChecks, name) {
  const job = newestChecks.find((check) => check.name === name);
  if (!job) throw new Error(`wavering-issues: the newest attempt has no job "${name}"`);
  endOf(job, " in the newest attempt");
  return job;
}

/** The browser jobs of the first and of the newest attempt, each job id once. */
function jobsOfBoth(firstChecks, newestChecks) {
  const jobs = browserJobs([...firstChecks, ...newestChecks]);
  return [...new Map(jobs.map((job) => [job.jobId, job])).values()];
}

/** The body of a wavering test's issue. `lead` holds its first lines: how the test wavered, and on which commit. */
function waveringBody({ lead, runId, errors, links }) {
  return [...lead, "", ...errors, "", ...links, "", WAVERING_ORDER, "", `<!-- release-wavering run=${runId} -->`].join(
    "\n",
  );
}

/** The issues of the tests whose job failed in the first attempt, by title. */
function failedJobIssues({ sha, firstChecks, newestChecks, reports }) {
  const lead = [
    "This browser test failed in the first attempt of the CI run of a commit of `next` and passed when its job ran again.",
    "",
    `Commit of \`next\`: ${sha}`,
  ];
  const found = new Map();
  for (const { check, runId, jobId } of failedBrowserJobs(firstChecks)) {
    const newest = sameJob(newestChecks, check.name);
    const { failures = [] } = testsIn(reports[jobId]);
    for (const failure of failures.filter(({ file }) => file)) {
      const title = waveringTitle(failure);
      const test = found.get(title) ?? {
        lead,
        runId,
        endedAt: newest.completedAt,
        errors: [],
        links: new Set(),
        projects: new Set(),
      };
      test.endedAt = laterTime(test.endedAt, newest.completedAt);
      test.projects.add(failure.project);
      test.errors.push(testLine(check.name, failure));
      test.links.add(`Failed attempt of \`${check.name}\`: ${check.detailsUrl}`);
      test.links.add(`Green attempt of \`${check.name}\`: ${newest.detailsUrl}`);
      found.set(title, test);
    }
  }
  return found;
}

/** The issues of the tests that passed at Playwright's own retry, in any browser job of the run, by title. */
function retriedTestIssues({ sha, firstChecks, newestChecks, reports }) {
  const found = new Map();
  for (const { check, runId, jobId } of jobsOfBoth(firstChecks, newestChecks)) {
    const { failures: retried = [] } = testsIn(reports[jobId], flakyTestsIn);
    for (const test of retried.filter(({ file }) => file)) {
      const title = waveringTitle(test);
      const lead = [
        "This browser test failed and then passed at Playwright's own retry, inside the same job of the CI run of a commit of `next`.",
        "",
        `Commit of \`next\`: ${sha}`,
        `Guarded spec file (\`GUARDED_SPECS\` in \`scripts/release.mjs\`): ${isGuarded(test.file) ? "yes" : "no"}`,
      ];
      const endedAt = endOf(check);
      const issue = found.get(title) ?? {
        lead,
        runId,
        endedAt,
        errors: new Set(),
        links: new Set(),
        projects: new Set(),
      };
      issue.endedAt = laterTime(issue.endedAt, endedAt);
      issue.projects.add(test.project);
      issue.errors.add(testLine(check.name, test));
      issue.links.add(`Job \`${check.name}\`: ${check.detailsUrl}`);
      found.set(title, issue);
    }
  }
  return found;
}

/**
 * The issues for the wavering tests of a run that is green now, one per file and test title: the tests that failed in a
 * job of the first attempt, and the tests that passed at Playwright's own retry. A test that is both gets the issue of
 * the failed job. `endedAt` is when the newest attempt of the failed job ended, or else when the job that reported the
 * retry ended (the latest one, for several jobs). A job whose report is missing or unreadable names no test.
 * @param {{ sha: string, firstChecks: object[], newestChecks: object[], reports: Record<string, string> }} run the two
 *   check lists are the jobs of the first and of the newest attempt
 */
export function waveringIssues(run) {
  const failed = failedJobIssues(run);
  const retried = [...retriedTestIssues(run)].filter(([title]) => !failed.has(title));
  return [...failed, ...retried].map(([title, { endedAt, errors, links, projects, ...issue }]) => ({
    title,
    body: waveringBody({ ...issue, errors: [...errors], links: [...links] }),
    endedAt,
    sha: run.sha,
    projects: [...projects].sort(),
  }));
}

/**
 * The entries of `wavering` that still need an issue. An issue with the same title covers an entry when it is open, when
 * it was closed after the entry's run ended (the test was repaired since), or when it was opened for the same run.
 * @param {{ issues: { title: string, state: "OPEN" | "CLOSED", body: string, closedAt?: string }[],
 *   wavering: { title: string, body: string, endedAt: string, sha: string, projects: string[] }[] }} lists
 */
export function newWaveringIssues({ issues, wavering }) {
  const covers = (issue, { title, body, endedAt }) => {
    if (issue.title !== title) return false;
    if (issue.state === "OPEN") return true;
    const isSameRun = runIn(body) !== undefined && runIn(issue.body) === runIn(body);
    return isSameRun || Date.parse(issue.closedAt) >= Date.parse(endedAt);
  };
  return wavering.filter((entry) => !issues.some((issue) => covers(issue, entry)));
}

/**
 * The numbers of the open issues that a live release resolves. Without `syncSha` this run could not open its own sync
 * PR, so the issue about the sync is current and stays open.
 * @param {{ issues: { number: number, title: string }[], syncSha: string }} open
 */
export function resolvedIssues({ issues, syncSha }) {
  return issues
    .filter(({ title }) => RELEASE_ISSUE_TITLES.includes(title))
    .filter(({ title }) => syncSha !== "" || title !== NOT_SYNCED_TITLE)
    .map(({ number }) => number);
}

const isText = (value) => typeof value === "string";
const isIssueList = (value) =>
  Array.isArray(value) && value.every((issue) => Number.isInteger(issue?.number) && isText(issue.title));

/** The JSON value that `command` reads from stdin. */
function parseJson(command, input) {
  try {
    return JSON.parse(input);
  } catch (cause) {
    throw new Error(`${command}: stdin is not JSON`, { cause });
  }
}

/** The JSON object that `command` reads from stdin, with each field in `checks` checked. */
export function parseFields(command, input, checks) {
  const fields = parseJson(command, input);
  for (const [name, isValid] of Object.entries(checks)) {
    if (!isValid(fields?.[name])) throw new Error(`${command}: "${name}" on stdin is missing or has the wrong type`);
  }
  return fields;
}

/** A text that is not empty. */
export const isName = (value) => isText(value) && value !== "";
const isStartTime = (value) =>
  value === undefined || value === null || value === "" || (isText(value) && !Number.isNaN(Date.parse(value)));

/**
 * The first unusable field of a statusCheckRollup entry, or undefined when all are usable. `moreFields` holds the
 * checks of the fields that only some commands read.
 */
function wrongCheckField(entry, moreFields) {
  const usable = isCommitStatus(entry)
    ? { state: isText(entry.state), context: isName(entry.context) }
    : {
        status: isText(entry.status),
        name: isName(entry.name),
        workflowName: isText(entry.workflowName ?? ""),
      };
  const more = Object.entries(moreFields).map(([name, isValid]) => [name, isValid(entry[name])]);
  const times = ["startedAt", "completedAt"].map((name) => [name, isStartTime(entry[name])]);
  const fields = [...Object.entries(usable), ...times, ...more];
  return fields.find(([, isUsable]) => !isUsable)?.[0];
}

/** The statusCheckRollup list that `command` got on stdin; `null` (no checks on the pull request) is empty. */
function parseCheckList(command, parsed, moreFields = {}) {
  const list = parsed ?? [];
  if (!Array.isArray(list)) throw new Error(`${command}: statusCheckRollup on stdin is not a list`);
  for (const [index, entry] of list.entries()) {
    const at = `${command}: statusCheckRollup on stdin, entry ${index + 1}`;
    if (typeof entry !== "object" || entry === null) throw new Error(`${at} is not an object`);
    const field = wrongCheckField(entry, moreFields);
    if (field) throw new Error(`${at}: "${field}" is missing or has the wrong type`);
  }
  return list;
}

const isLink = (value) => isText(value) && value.startsWith("https://");
const isOptionalLink = (value) => value === undefined || value === null || value === "" || isLink(value);
const LINK_FIELDS = { detailsUrl: isOptionalLink };
/** A full commit SHA. */
export const isSha = (value) => isText(value) && /^[0-9a-f]{40}$/.test(value);
const isReadableTime = (value) => isText(value) && !Number.isNaN(Date.parse(value));
const isTextList = (value) => Array.isArray(value) && value.every(isText);
/** A list of texts that are not empty. */
export const isNameList = (value) => Array.isArray(value) && value.every(isName);
/** A code of the second-try decision, as the held marker can hold it. */
const isCode = (value) => isText(value) && /^[a-z-]+$/.test(value);
const isPresent = (value) => value !== undefined;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isArtifact = (artifact) =>
  isPositiveInteger(artifact?.id) &&
  isName(artifact.name) &&
  typeof artifact.expired === "boolean" &&
  isReadableTime(artifact.created_at);
const isArtifactList = (value) => Array.isArray(value?.artifacts) && value.artifacts.every(isArtifact);
const isTextMap = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every(isText);

/** `<run id> <job id>`, one line for each job that `jobsOf` finds in the check list and that has a link. */
function jobLinesCommand(command, input, jobsOf) {
  const lines = jobsOf(parseCheckList(command, parseJson(command, input), LINK_FIELDS))
    .filter(({ jobId }) => jobId !== undefined)
    .map(({ runId, jobId }) => `${runId} ${jobId}`);
  return [...new Set(lines)].join("\n");
}

function reportArtifactCommand(input, jobId) {
  const fields = parseFields("report-artifact", input, { checks: isPresent, artifacts: isArtifactList });
  const checks = parseCheckList("report-artifact", fields.checks, LINK_FIELDS);
  return String(reportArtifact(jobId, { checks, artifacts: fields.artifacts.artifacts }) ?? "");
}

function heldBodyCommand(input) {
  const hold = parseFields("held-body", input, {
    reason: (value) => Object.hasOwn(HELD_REASONS, value),
    nextSha: isSha,
    prUrl: (value) => value === "" || isLink(value),
    checks: isPresent,
    reports: isTextMap,
    secondTry: (value) => value === undefined || value === null || (isCode(value.code) && isName(value.why)),
    awaitedWorkflows: (value) => value === undefined || isNameList(value),
  });
  if (hold.reason === "conflict" && !isPositiveInteger(hold.lastReleasePr)) {
    throw new Error('held-body: "lastReleasePr" on stdin is missing or has the wrong type');
  }
  return heldIssueBody({ ...hold, checks: parseCheckList("held-body", hold.checks, LINK_FIELDS) });
}

/** Throws an error that names `command`, the entry and the first field of `list` that `rules` refuses. */
function checkEntries(command, list, rules) {
  for (const [index, entry] of list.entries()) {
    const wrong = Object.entries(rules).find(([name, isValid]) => !isValid(entry?.[name], entry));
    if (wrong) {
      throw new Error(`${command}: entry ${index + 1} on stdin: "${wrong[0]}" is missing or has the wrong type`);
    }
  }
}

const RUN_FIELDS = {
  workflowName: isName,
  event: isName,
  status: isName,
  conclusion: isText,
  createdAt: isReadableTime,
};

function releaseVerdictCommand(input) {
  const command = "release-verdict";
  const fields = parseFields(command, input, {
    checks: isPresent,
    runs: Array.isArray,
    workflows: (value) => isNameList(value) && value.length > 0,
  });
  checkEntries(command, fields.runs, RUN_FIELDS);
  const checks = parseCheckList(command, fields.checks);
  return JSON.stringify(releaseVerdict({ ...fields, checks }));
}

function runStateCommand(input, attempt) {
  const wantedAttempt = Number(attempt);
  if (!isPositiveInteger(wantedAttempt)) throw new Error(`run-state: the attempt "${attempt}" is not a number from 1`);
  const run = parseJson("run-state", input);
  if (run !== null) {
    parseFields("run-state", input, {
      databaseId: isPositiveInteger,
      attempt: isPositiveInteger,
      status: isName,
      conclusion: isText,
    });
  }
  return runState(run, wantedAttempt);
}

const JOB_FIELDS = {
  name: isName,
  status: isText,
  conclusion: isText,
  startedAt: isStartTime,
  completedAt: isStartTime,
  url: isOptionalLink,
};

function runChecksCommand(input) {
  const { jobs } = parseFields("run-checks", input, { jobs: Array.isArray });
  checkEntries("run-checks", jobs, JOB_FIELDS);
  const checks = jobs.map(({ url, name, status, conclusion, startedAt, completedAt }) => ({
    workflowName: "CI",
    name,
    status,
    conclusion,
    startedAt,
    completedAt,
    detailsUrl: url,
  }));
  return JSON.stringify(checks);
}

function secondTryCommand(input) {
  const run = parseFields("second-try", input, {
    attempt: isPositiveInteger,
    checks: isPresent,
    reports: isTextMap,
    openIssueTitles: isTextList,
    nextSha: isSha,
    branchSha: isSha,
  });
  const checks = parseCheckList("second-try", run.checks, LINK_FIELDS);
  return JSON.stringify(secondTryDecision({ ...run, checks }));
}

function waveringIssuesCommand(input) {
  const command = "wavering-issues";
  const run = parseFields(command, input, {
    sha: isSha,
    firstChecks: isPresent,
    newestChecks: isPresent,
    reports: isTextMap,
  });
  const firstChecks = parseCheckList(command, run.firstChecks, LINK_FIELDS);
  const newestChecks = parseCheckList(command, run.newestChecks, LINK_FIELDS);
  // A missing report was already warned about when it was fetched; one that cannot be read is named here.
  const failedIds = new Set(failedBrowserJobs(firstChecks).map(({ jobId }) => jobId));
  for (const { check, jobId } of jobsOfBoth(firstChecks, newestChecks)) {
    // A failed job's report has to name a failed test; the report of any other job only has to be readable.
    const { problem } = testsIn(run.reports[jobId], failedIds.has(jobId) ? failuresIn : flakyTestsIn);
    if (problem && run.reports[jobId] !== undefined) {
      console.error(`::warning::${command}: no test of ${check.name} at ${run.sha} is known: ${problem}.`);
    }
  }
  return JSON.stringify(waveringIssues({ sha: run.sha, firstChecks, newestChecks, reports: run.reports }));
}

function newWaveringIssuesCommand(input) {
  const command = "new-wavering-issues";
  const lists = parseFields(command, input, { issues: Array.isArray, wavering: Array.isArray });
  checkEntries(command, lists.issues, {
    title: isText,
    state: (value) => value === "OPEN" || value === "CLOSED",
    body: isText,
    closedAt: (value, issue) => issue.state === "OPEN" || isReadableTime(value),
  });
  checkEntries(command, lists.wavering, {
    title: isName,
    body: isText,
    endedAt: isReadableTime,
    sha: isSha,
    projects: (value) => isNameList(value) && value.length > 0,
  });
  return JSON.stringify(newWaveringIssues(lists));
}

const COMMANDS = {
  "added-migrations": (input) => addedMigrations(nonEmptyLines(input)).join("\n"),
  action: (input) => releaseAction(JSON.parse(input)),
  verdict: (input) => checksVerdict(parseCheckList("verdict", parseJson("verdict", input))),
  "release-verdict": releaseVerdictCommand,
  body: (input) => releaseBody(JSON.parse(input)),
  "sync-message": (_input, prNumber) => syncMessage(prNumber),
  "sync-hand-fix": (_input, prNumber) => syncHandFix(prNumber),
  "unplanned-issue": (input) =>
    unplannedIssue(
      parseFields("unplanned-issue", input, { issueTitle: isText, outcomes: isText, mergeOutput: isText }),
    ),
  "resolved-issues": (input) =>
    resolvedIssues(parseFields("resolved-issues", input, { issues: isIssueList, syncSha: isText })).join("\n"),
  "failed-browser-jobs": (input) => jobLinesCommand("failed-browser-jobs", input, failedBrowserJobs),
  "browser-jobs": (input) => jobLinesCommand("browser-jobs", input, browserJobs),
  "report-artifact": reportArtifactCommand,
  "held-body": heldBodyCommand,
  "hold-changed": (input) =>
    String(hasNewFacts(parseFields("hold-changed", input, { openBody: isText, body: isText }))),
  "run-state": runStateCommand,
  "run-checks": runChecksCommand,
  "second-try": secondTryCommand,
  "wavering-issues": waveringIssuesCommand,
  "new-wavering-issues": newWaveringIssuesCommand,
};
const NEEDS_ARGUMENT = {
  "sync-message": "the release PR number",
  "sync-hand-fix": "the release PR number",
  "report-artifact": "the job id",
  "run-state": "the attempt",
};
const NO_STDIN = new Set(["sync-message", "sync-hand-fix"]);

/** All of stdin as one text. */
export async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, argument] = process.argv.slice(2);
  const run = COMMANDS[command];
  if (!run) {
    console.error(`Unknown command "${command}". Commands: ${Object.keys(COMMANDS).join(", ")}`);
    process.exit(1);
  }
  if (command in NEEDS_ARGUMENT && !argument) {
    console.error(`${command} needs ${NEEDS_ARGUMENT[command]}`);
    process.exit(1);
  }
  const output = run(NO_STDIN.has(command) ? "" : await readStdin(), argument);
  if (output) console.log(output.trimEnd());
}
