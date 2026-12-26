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
// No disk or network: it only reads stdin and prints.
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
const NOT_SYNCED_TITLE = "Release: next not synced with main";

/**
 * Every issue title the release writes (release.yml and release-sync-fail.sh). Exact titles, not a prefix: an issue
 * that a person wrote is never closed.
 */
export const RELEASE_ISSUE_TITLES = [
  "Release skipped: RELEASE_TOKEN is not set",
  "Release held: checks on next are not green",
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

/** The first field of a statusCheckRollup entry that the verdict cannot use, or undefined when all are usable. */
function wrongCheckField(entry) {
  const usable = isCommitStatus(entry)
    ? { state: isText(entry.state), context: isName(entry.context) }
    : {
        status: isText(entry.status),
        name: isName(entry.name),
        workflowName: isText(entry.workflowName ?? ""),
      };
  return Object.entries({ ...usable, startedAt: isStartTime(entry.startedAt) }).find(([, isUsable]) => !isUsable)?.[0];
}

/** The statusCheckRollup list that `verdict` reads from stdin; `null` (no checks on the pull request) is empty. */
function parseCheckList(input) {
  const list = parseJson("verdict", input) ?? [];
  if (!Array.isArray(list)) throw new Error("verdict: statusCheckRollup on stdin is not a list");
  for (const [index, entry] of list.entries()) {
    const at = `verdict: statusCheckRollup on stdin, entry ${index + 1}`;
    if (typeof entry !== "object" || entry === null) throw new Error(`${at} is not an object`);
    const field = wrongCheckField(entry);
    if (field) throw new Error(`${at}: "${field}" is missing or has the wrong type`);
  }
  return list;
}

const COMMANDS = {
  "added-migrations": (input) => addedMigrations(nonEmptyLines(input)).join("\n"),
  action: (input) => releaseAction(JSON.parse(input)),
  verdict: (input) => checksVerdict(parseCheckList(input)),
  body: (input) => releaseBody(JSON.parse(input)),
  "sync-message": (_input, prNumber) => syncMessage(prNumber),
  "sync-hand-fix": (_input, prNumber) => syncHandFix(prNumber),
  "unplanned-issue": (input) =>
    unplannedIssue(
      parseFields("unplanned-issue", input, { issueTitle: isText, outcomes: isText, mergeOutput: isText }),
    ),
  "resolved-issues": (input) =>
    resolvedIssues(parseFields("resolved-issues", input, { issues: isIssueList, syncSha: isText })).join("\n"),
};
const NEEDS_ARGUMENT = {
  "sync-message": "the release PR number",
  "sync-hand-fix": "the release PR number",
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
