// The check of the live site after a production deploy (ci.yml, docs/operations.md "After a deploy") and the text of
// the urgent issue a real failure opens. scripts/release-issue.sh posts that issue and keeps it to one per title.
//   node scripts/live-walk.mjs walk          runs the smoke test, once more after 60 s when it or the health check
//                                            failed. The second walk repeats only the tests that failed in the
//                                            first (all when there was no first walk or it names none). Reads
//                                            APP_URL and HEALTH_OUTCOME. A second failure writes live_broken and
//                                            failures to GITHUB_OUTPUT and exits 1
//   node scripts/live-walk.mjs issue-title   prints the issue's title. Reads GITHUB_SHA
//   node scripts/live-walk.mjs issue-body    prints the issue's body. Reads FAILURES and the GITHUB_* variables
// Node built-ins only: the two issue commands run without `npm ci`.
import { failuresIn, listOf, plainLine, REPORT_PATH, textOf } from "./playwright-report.mjs";
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SECOND_TRY_WAIT_MS = 60_000;
/** Written by Playwright itself in the config's outputDir; `--last-failed` reads it. */
const LAST_RUN_PATH = "e2e/report/artifacts/.last-run.json";
const WALK_ARGS = ["playwright", "test", "e2e/smoke", "--project=desktop", "--project=phone"];
const SHORT_SHA_LENGTH = 7;

/** @typedef {{ test: string, error: string }} Failure */

/**
 * Walks the live site, and once more after SECOND_TRY_WAIT_MS when the health check or the first walk failed. The
 * site is broken when the second try fails too. A report that cannot be read never hides that: `failures` is then
 * empty and `reportError` has the cause.
 * @param {{ isHealthy: boolean, walk: (options: { isRepeat: boolean }) => Promise<boolean>, readReport: () => string,
 *   sleep: (ms: number) => Promise<void> }} options `walk` answers whether the smoke test passed; `isRepeat` tells it
 *   that a walk failed before it (after a failed health check none ran). `readReport` gives the text of the last
 *   walk's Playwright report, and is called only when the site is broken
 * @returns {Promise<{ isBroken: boolean, tries: number, failures: Failure[], reportError?: string }>}
 */
export async function walkLive({ isHealthy, walk, readReport, sleep }) {
  if (isHealthy && (await walk({ isRepeat: false }))) return { isBroken: false, tries: 1, failures: [] };
  await sleep(SECOND_TRY_WAIT_MS);
  // Healthy here means that the first walk ran and failed.
  if (await walk({ isRepeat: isHealthy })) return { isBroken: false, tries: 2, failures: [] };
  try {
    const failures = failuresIn(readReport()).map(({ test, error }) => ({ test, error }));
    return { isBroken: true, tries: 2, failures };
  } catch (error) {
    const reportError = `Could not read ${REPORT_PATH}: ${plainLine(String(error?.message ?? error))}`;
    return { isBroken: true, tries: 2, failures: [], reportError };
  }
}

/** The title of the urgent issue. A re-run of the same commit gives the same title, so it finds the same issue. */
export function issueTitle(sha) {
  return `Live site broken after deploy ${sha.slice(0, SHORT_SHA_LENGTH)}`;
}

/**
 * The body of the urgent issue; release-issue.sh adds the run's link under it. No failures means that the test
 * details could not be read.
 * @param {{ failures: Failure[], sha: string, repositoryUrl: string }} deploy
 */
export function issueBody({ failures, sha, repositoryUrl }) {
  const details =
    failures.length > 0
      ? ["Failed tests:", "", ...failures.map(({ test, error }) => `- ${test}: \`${error}\``)]
      : ["The test details could not be read: see the log of the run."];
  return [
    "The deploy went out, but the check of the live site failed, and failed again 60 s later.",
    "",
    `Released commit: ${repositoryUrl}/commit/${sha}`,
    "",
    ...details,
    "",
    'Nothing was rolled back. Fix the fault and deploy again (docs/operations.md, "After a deploy").',
    "The run below keeps the Playwright report as the artifact `smoke-report`.",
  ].join("\n");
}

/** The value of the environment variable `name`; throws when it is not set or empty. */
export function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`The environment variable ${name} is not set`);
  return value;
}

function releasedSha() {
  const sha = requiredEnv("GITHUB_SHA");
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`GITHUB_SHA is not a full commit SHA: "${sha}"`);
  return sha;
}

function isHealthyFromEnv() {
  const outcome = requiredEnv("HEALTH_OUTCOME");
  if (outcome !== "success" && outcome !== "failure") {
    throw new Error(`HEALTH_OUTCOME must be success or failure, not "${outcome}"`);
  }
  return outcome === "success";
}

/** The failures the walk wrote. GitHub drops a job output that contains a masked secret: the issue must open anyway. */
function failuresFromEnv() {
  try {
    return listOf(JSON.parse(requiredEnv("FAILURES")), "FAILURES").map((failure) => ({
      test: textOf(failure?.test, "test"),
      error: textOf(failure?.error, "error"),
    }));
  } catch (error) {
    console.error(`Could not read FAILURES, so the issue has no test details: ${error.message}`);
    return [];
  }
}

/**
 * The extra argument that repeats only the first walk's failed tests, so that a project that passed takes no sample
 * account. None when no failed test is known: Playwright answers an empty list with "No tests found", a false alarm.
 */
function lastFailedArgs() {
  try {
    const lastRun = JSON.parse(readFileSync(LAST_RUN_PATH, "utf8"));
    const failedTests = listOf(lastRun?.failedTests, "failedTests").map((id) => textOf(id, "failedTests"));
    if (failedTests.length > 0) return ["--last-failed"];
    console.log(`${LAST_RUN_PATH} names no failed test, so the second walk repeats every test`);
  } catch (error) {
    const cause = plainLine(String(error?.message ?? error));
    console.log(`Could not read ${LAST_RUN_PATH}, so the second walk repeats every test: ${cause}`);
  }
  return [];
}

/** One run of the smoke test, its output in the log. Whether it passed. */
function runSmokeTest(baseUrl, { isRepeat }) {
  // A walk that crashes writes no report: without this, the previous walk's failures would be reported or repeated.
  rmSync(REPORT_PATH, { force: true });
  if (!isRepeat) rmSync(LAST_RUN_PATH, { force: true });
  const { error, status } = spawnSync("npx", [...WALK_ARGS, ...(isRepeat ? lastFailedArgs() : [])], {
    stdio: "inherit",
    // E2E_SMOKE_REPEAT=1: the sample-account limit then fails the test (production.spec.ts). Undefined removes it.
    env: { ...process.env, E2E_BASE_URL: baseUrl, E2E_SMOKE_REPEAT: isRepeat ? "1" : undefined },
  });
  if (error) throw new Error(`Could not start the smoke test: ${error.message}`);
  return status === 0;
}

async function walkCommand() {
  const baseUrl = requiredEnv("APP_URL");
  const outputPath = requiredEnv("GITHUB_OUTPUT");
  const result = await walkLive({
    isHealthy: isHealthyFromEnv(),
    walk: async (options) => runSmokeTest(baseUrl, options),
    readReport: () => {
      // First, so that the issue opens whatever happens to the report.
      appendFileSync(outputPath, "live_broken=true\n");
      return readFileSync(REPORT_PATH, "utf8");
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  if (!result.isBroken) {
    if (result.tries > 1) console.log("::warning::The first check of the live site failed; the second try passed");
    return;
  }
  if (result.reportError) console.log(`::warning::${result.reportError}`);
  appendFileSync(outputPath, `failures=${JSON.stringify(result.failures)}\n`);
  console.log("::error::The live site failed its check twice: fix the fault and deploy again");
  process.exitCode = 1;
}

const COMMANDS = {
  walk: walkCommand,
  "issue-title": () => console.log(issueTitle(releasedSha())),
  "issue-body": () => {
    const repositoryUrl = `${requiredEnv("GITHUB_SERVER_URL")}/${requiredEnv("GITHUB_REPOSITORY")}`;
    console.log(issueBody({ failures: failuresFromEnv(), sha: releasedSha(), repositoryUrl }));
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2] ?? "";
  if (!Object.hasOwn(COMMANDS, command)) {
    console.error(`Unknown command "${command}". Commands: ${Object.keys(COMMANDS).join(", ")}`);
    process.exit(1);
  }
  await COMMANDS[command]();
}
