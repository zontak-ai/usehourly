// The decisions behind the release (.github/workflows/release.yml). The workflow runs git, gh and wrangler
// and asks this module what to do, so every rule here is unit-tested (src/__tests__/release.test.ts).
//   node scripts/release.mjs <command> [arg] < input
//     added-migrations         stdin: `git diff --name-status` lines   prints the added migration files, one per line
//     action                   stdin: JSON { hasChanges }   prints skip | release
//     verdict                  stdin: JSON statusCheckRollup (from `gh pr view`)   prints green | red | pending
//                              for the newest entry of each check
//     body                     stdin: JSON { files, commits }   prints the release PR body
//     sync-message <pr>        prints the commit message of the sync that follows release PR <pr>
//     sync-hand-fix <pr>       prints the one-line hand fix for a sync that failed
//     unplanned-issue          stdin: JSON { issueTitle, outcomes, mergeOutput }   prints the ISSUE_TITLE and ISSUE_BODY
//                              lines for a failed run, or nothing when a step already set its own title
//     resolved-issues          stdin: JSON { issues, syncSha }   prints the numbers of the issues a live release closes
//     failed-browser-jobs      stdin: JSON statusCheckRollup   prints `<run id> <job id>`, one line per failed browser job
//     report-artifact <job id> stdin: JSON { checks, artifacts }   prints the id of the artifact with that job's test
//                              report, or nothing when the run has none of that attempt
//     held-body                stdin: JSON { reason, nextSha, prUrl, checks, reports, lastReleasePr }   prints the body
//                              of the issue of a held release. `reason` is failed-check, conflict or timeout; `reports`
//                              maps a job id to the text of its results.json; lastReleasePr is read for a conflict only
//     hold-changed             stdin: JSON { openBody, body }   prints true when `body` has facts that the open issue's
//                              body lacks, otherwise false
// No disk or network: it only reads stdin and prints.
import { SHARD_JOBS } from "./e2e-proof.mjs";
import { failuresIn, plainLine } from "./playwright-report.mjs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

/** More commit subjects than this make the PR body unreadable; the changed-file list is the full truth anyway. */
export const MAX_LISTED_COMMITS = 50;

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

/** The failed jobs of ci.yml's browser suite, with the ids from their link (undefined when the link names none). */
function failedBrowserJobs(checks) {
  return failedChecks(checks)
    .filter((check) => !isCommitStatus(check) && check.workflowName === "CI" && SHARD_JOBS.includes(check.name))
    .map((check) => {
      const [, runId, jobId] = JOB_LINK.exec(check.detailsUrl ?? "") ?? [];
      return { check, shard: SHARD_JOBS.indexOf(check.name) + 1, runId, jobId };
    });
}

/**
 * The id of the artifact with the test report of the failed browser job `jobId`: the newest one of its shard that was
 * made after the job started (every attempt of a run keeps its own, under one name). Undefined when there is none.
 */
function reportArtifact(jobId, { checks, artifacts }) {
  const job = failedBrowserJobs(checks).find((failed) => failed.jobId === jobId);
  if (!job) throw new Error(`report-artifact: ${jobId} is not the id of a failed browser job in "checks"`);
  const name = `e2e-timings-${job.shard}`;
  // Without a start time, startOf gives NaN and no artifact is new enough.
  const usable = artifacts
    .filter((artifact) => artifact.name === name && !artifact.expired)
    .filter((artifact) => Date.parse(artifact.created_at) >= startOf(job.check));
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

/** The failed tests in a job's report, or the sentence that says why they are not known. */
function testsIn(reportText) {
  if (reportText === undefined) return { problem: "the report is missing" };
  try {
    return { failures: failuresIn(reportText) };
  } catch (error) {
    return { problem: `the report could not be read (\`${plainLine(String(error?.message ?? error))}\`)` };
  }
}

/**
 * The hidden last line of the held issue: what a later hold compares to know whether the facts changed. A new run link
 * or error text is no new fact, so neither is in it.
 */
function heldMarker({ reason, nextSha, failed, jobs }) {
  const state = hashOf([nextSha, reason, failed.map(checkId).sort()]);
  const tests = jobs.map(({ shard, failures }) => {
    if (!failures) return `${shard}:${UNREAD}`;
    const names = failures.map(({ file, test }) => JSON.stringify([file ?? "", test]));
    return `${shard}:${hashOf([...new Set(names)].sort())}`;
  });
  return `<!-- release-held state=${state} tests=${tests.sort().join(",")} -->`;
}

const HELD_MARKER = /<!-- release-held state=([0-9a-f]+) tests=([0-9a-z:,]*) -->/g;

/** The facts in the last marker of a body, or undefined when it has none. */
function markerIn(body) {
  const marker = [...body.matchAll(HELD_MARKER)].at(-1);
  if (!marker) return undefined;
  const tests = marker[2].split(",").filter(Boolean);
  return { state: marker[1], tests: new Map(tests.map((entry) => entry.split(":"))) };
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
  return `Cut for length, not listed here (see the release PR): ${parts.join(", ")}.`;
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
 *   reports: Record<string, string>, lastReleasePr?: number }} hold `checks` is the statusCheckRollup, `reports` maps a
 *   job id to the text of its results.json
 */
export function heldIssueBody({ reason, nextSha, prUrl, checks, reports, lastReleasePr }) {
  const failed = failedChecks(checks);
  const jobs = failedBrowserJobs(checks).map((job) => ({ ...job, ...testsIn(reports[job.jobId]) }));
  const checkLines = failed.map(checkLine);
  const testLines = jobs.flatMap(({ check, failures = [] }) => failures.map((test) => testLine(check.name, test)));
  const notes = jobs
    .filter(({ problem }) => problem)
    .map(({ check, problem }) => `- \`${check.name}\`: ${problem}, so its failed tests are not known.`);

  const head = [`Not merged: ${HELD_REASONS[reason]}.`, "", `Commit of \`next\`: ${nextSha}`, `Release PR: ${prUrl}`];
  const order = reason === "conflict" ? conflictOrder(lastReleasePr) : REPAIR_ORDER;
  const marker = heldMarker({ reason, nextSha, failed, jobs });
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
function parseFields(command, input, checks) {
  const fields = parseJson(command, input);
  for (const [name, isValid] of Object.entries(checks)) {
    if (!isValid(fields?.[name])) throw new Error(`${command}: "${name}" on stdin is missing or has the wrong type`);
  }
  return fields;
}

const isName = (value) => isText(value) && value !== "";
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
  const fields = [...Object.entries(usable), ["startedAt", isStartTime(entry.startedAt)], ...more];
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
const LINK_FIELDS = {
  detailsUrl: (value) => value === undefined || value === null || value === "" || isLink(value),
};
const isPresent = (value) => value !== undefined;
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;
const isArtifact = (artifact) =>
  isPositiveInteger(artifact?.id) &&
  isName(artifact.name) &&
  typeof artifact.expired === "boolean" &&
  isText(artifact.created_at) &&
  !Number.isNaN(Date.parse(artifact.created_at));
const isArtifactList = (value) => Array.isArray(value?.artifacts) && value.artifacts.every(isArtifact);
const isTextMap = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every(isText);

function reportArtifactCommand(input, jobId) {
  const fields = parseFields("report-artifact", input, { checks: isPresent, artifacts: isArtifactList });
  const checks = parseCheckList("report-artifact", fields.checks, LINK_FIELDS);
  return String(reportArtifact(jobId, { checks, artifacts: fields.artifacts.artifacts }) ?? "");
}

function heldBodyCommand(input) {
  const hold = parseFields("held-body", input, {
    reason: (value) => Object.hasOwn(HELD_REASONS, value),
    nextSha: (value) => isText(value) && /^[0-9a-f]{40}$/.test(value),
    prUrl: isLink,
    checks: isPresent,
    reports: isTextMap,
  });
  if (hold.reason === "conflict" && !isPositiveInteger(hold.lastReleasePr)) {
    throw new Error('held-body: "lastReleasePr" on stdin is missing or has the wrong type');
  }
  return heldIssueBody({ ...hold, checks: parseCheckList("held-body", hold.checks, LINK_FIELDS) });
}

const COMMANDS = {
  "added-migrations": (input) => addedMigrations(nonEmptyLines(input)).join("\n"),
  action: (input) => releaseAction(JSON.parse(input)),
  verdict: (input) => checksVerdict(parseCheckList("verdict", parseJson("verdict", input))),
  body: (input) => releaseBody(JSON.parse(input)),
  "sync-message": (_input, prNumber) => syncMessage(prNumber),
  "sync-hand-fix": (_input, prNumber) => syncHandFix(prNumber),
  "unplanned-issue": (input) =>
    unplannedIssue(
      parseFields("unplanned-issue", input, { issueTitle: isText, outcomes: isText, mergeOutput: isText }),
    ),
  "resolved-issues": (input) =>
    resolvedIssues(parseFields("resolved-issues", input, { issues: isIssueList, syncSha: isText })).join("\n"),
  "failed-browser-jobs": (input) => {
    const command = "failed-browser-jobs";
    return failedBrowserJobs(parseCheckList(command, parseJson(command, input), LINK_FIELDS))
      .filter(({ jobId }) => jobId !== undefined)
      .map(({ runId, jobId }) => `${runId} ${jobId}`)
      .join("\n");
  },
  "report-artifact": reportArtifactCommand,
  "held-body": heldBodyCommand,
  "hold-changed": (input) =>
    String(hasNewFacts(parseFields("hold-changed", input, { openBody: isText, body: isText }))),
};
const NEEDS_ARGUMENT = {
  "sync-message": "the release PR number",
  "sync-hand-fix": "the release PR number",
  "report-artifact": "the job id",
};
const NO_STDIN = new Set(["sync-message", "sync-hand-fix"]);

async function readStdin() {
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
