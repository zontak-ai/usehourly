// Decides whether ci.yml's browser suite (`e2e`, 4 shards) must run, or whether a finished green push run already tested
// exactly this code (the same git tree). Job `e2e-proof` runs it before the shards start:
//
//   GH_TOKEN=... GITHUB_REPOSITORY=owner/name GITHUB_OUTPUT=<file> node scripts/e2e-proof.mjs
//
// It appends `reuse=true` or `reuse=false` to $GITHUB_OUTPUT. A lookup error is a warning and `reuse=false`: the suite runs.
// Only push runs of this repository are proof. A pull request run tests the merge commit but records the branch head's
// tree, and a fork can create pull request runs, never a push run here.
// The job installs no packages: this file uses only Node, git and gh. Tested by src/__tests__/e2e-proof.test.ts.
import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

// The `e2e` job's name for each shard in ci.yml, in shard order. scripts/release.mjs knows a browser job by it too.
export const SHARD_JOBS = ["e2e 1/4", "e2e 2/4", "e2e 3/4", "e2e 4/4"];
const COMMAND_TIMEOUT_MS = 30_000;
// A page of 100 runs can be larger than Node's default of 1 MiB; Node would then stop `gh` and every lookup would fail.
const COMMAND_OUTPUT_LIMIT = 20 * 1024 * 1024;

const isObject = (value) => typeof value === "object" && value !== null;
const isText = (value) => typeof value === "string";
const isTextOrNull = (value) => value === null || isText(value);

const isRun = (run) =>
  isObject(run) &&
  Number.isInteger(run.id) &&
  isText(run.html_url) &&
  isText(run.event) &&
  isTextOrNull(run.status) &&
  isTextOrNull(run.conclusion) &&
  (run.head_repository === null || isText(run.head_repository?.full_name)) &&
  (run.head_commit === null || isText(run.head_commit?.tree_id));

const isJob = (job) => isObject(job) && isText(job.name) && isText(job.status) && isTextOrNull(job.conclusion);

/** Reads one GitHub list and checks each item; throws an error that names the call when the response has another shape. */
async function readList({ readApi, path, key, isItem }) {
  const items = (await readApi(path))?.[key];
  if (!Array.isArray(items)) throw new Error(`GET ${path}: the response has no list "${key}"`);
  const badIndex = items.findIndex((item) => !isItem(item));
  if (badIndex >= 0) throw new Error(`GET ${path}: ${key}[${badIndex}] has a missing field or one of the wrong type`);
  return items;
}

const isGreen = ({ status, conclusion }) => status === "completed" && conclusion === "success";

/**
 * The newest green push run of ci.yml in `repo` that ran all 4 browser-test shards on the git tree `tree`, as
 * `{ id, url }`, or undefined when there is none. `readApi(path)` returns the parsed answer of a GitHub REST GET.
 * Throws when a call fails or its response is malformed.
 */
export async function findE2eProof({ tree, repo, readApi }) {
  const runsPath = `repos/${repo}/actions/workflows/ci.yml/runs?event=push&status=success&per_page=100`;
  const runs = await readList({ readApi, path: runsPath, key: "workflow_runs", isItem: isRun });
  const candidates = runs
    .filter((run) => run.event === "push" && isGreen(run))
    .filter((run) => run.head_repository?.full_name === repo && run.head_commit?.tree_id === tree)
    .sort((a, b) => b.id - a.id);
  for (const run of candidates) {
    const jobsPath = `repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`;
    const jobs = await readList({ readApi, path: jobsPath, key: "jobs", isItem: isJob });
    // A run that itself reused a result has no such jobs, so the search goes on to an older run.
    const ranEveryShard = SHARD_JOBS.every((name) => jobs.some((job) => job.name === name && isGreen(job)));
    if (ranEveryShard) return { id: run.id, url: run.html_url };
  }
  return undefined;
}

/** The stdout of a command; throws with the command and the cause when it fails, times out or prints too much. */
async function outputOf(command, args) {
  try {
    const options = { encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, maxBuffer: COMMAND_OUTPUT_LIMIT };
    return (await promisify(execFile)(command, args, options)).stdout;
  } catch (error) {
    // After a timeout Node's own message does not name the cause: the process was killed and has no exit code.
    const timedOut = error.killed && error.code === null;
    const cause = timedOut ? `no answer in ${COMMAND_TIMEOUT_MS / 1000} s` : error.message;
    throw new Error(`${command} ${args.join(" ")}: ${cause}`, { cause: error });
  }
}

async function readGithub(path) {
  const text = await outputOf("gh", ["api", path]);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`GET ${path}: the response is not JSON (${error.message})`, { cause: error });
  }
}

/** Looks the checked-out tree up, logs the decision, and returns whether the shards can be skipped. */
async function canReuse() {
  try {
    const repo = process.env.GITHUB_REPOSITORY;
    if (!repo) throw new Error("GITHUB_REPOSITORY is not set");
    const tree = (await outputOf("git", ["rev-parse", "HEAD^{tree}"])).trim();
    const proof = await findE2eProof({ tree, repo, readApi: readGithub });
    console.log(
      proof
        ? `e2e-proof: the browser suite is skipped, run ${proof.id} was green on the same tree ${tree}: ${proof.url}`
        : `e2e-proof: the browser suite runs, no finished green push run tested tree ${tree}`,
    );
    return proof !== undefined;
  } catch (error) {
    // A workflow command ends at the first line break, so the cause goes on one line.
    const cause = error.message.replaceAll(/\s+/g, " ").trim();
    console.log(`::warning::e2e-proof: the browser suite runs, the lookup failed: ${cause}`);
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outputFile = process.env.GITHUB_OUTPUT;
  if (!outputFile) {
    console.error("e2e-proof: GITHUB_OUTPUT must be set.");
    process.exit(1);
  }
  appendFileSync(outputFile, `reuse=${await canReuse()}\n`);
}
