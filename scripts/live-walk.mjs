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
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

const SECOND_TRY_WAIT_MS = 60_000;
/** Written by the json reporter in playwright.config.ts. */
const REPORT_PATH = "e2e/report/results.json";
/** Written by Playwright itself in the config's outputDir; `--last-failed` reads it. */
const LAST_RUN_PATH = "e2e/report/artifacts/.last-run.json";
const WALK_ARGS = ["playwright", "test", "e2e/smoke", "--project=desktop", "--project=phone"];
const MAX_ERROR_LENGTH = 200;
const SHORT_SHA_LENGTH = 7;

/** @typedef {{ test: string, error: string }} Failure */

/**
 * The first non-empty line of an error, safe to put in a public issue: no colour codes, no query strings (they can
 * hold a token), no backticks, and at most MAX_ERROR_LENGTH characters. Empty when the text has no such line.
 */
function plainLine(text) {
  const lines = stripVTControlCharacters(text).split(/\r?\n/);
  const line = (lines.find((candidate) => candidate.trim() !== "") ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(\/[^\s?#]*)[?#]\S*/g, "$1")
    .replaceAll("`", "'");
  return line.length > MAX_ERROR_LENGTH ? `${line.slice(0, MAX_ERROR_LENGTH - 1)}…` : line;
}

function listOf(value, field) {
  if (!Array.isArray(value)) throw new Error(`"${field}" is not a list`);
  return value;
}

function textOf(value, field) {
  if (typeof value !== "string") throw new Error(`"${field}" is not a text`);
  return value;
}

/** The first usable error line of Playwright error objects; `message` is optional in Playwright's own type. */
function firstErrorLine(errors) {
  const lines = errors.map((error) => (typeof error?.message === "string" ? plainLine(error.message) : ""));
  return lines.find((line) => line !== "") ?? "no error message in the report";
}

/** Every test under a suite of the report, with the title of its spec. Suites nest (a file, then its describes). */
function testsOf(suite) {
  const own = listOf(suite?.specs, "specs").flatMap((spec) =>
    listOf(spec?.tests, "tests").map((test) => ({ title: textOf(spec.title, "title"), test })),
  );
  return [...own, ...listOf(suite.suites ?? [], "suites").flatMap(testsOf)];
}

function errorsOf(test) {
  return listOf(test.results, "results").flatMap((result) => [
    ...listOf(result?.errors ?? [], "errors"),
    result?.error,
  ]);
}

/** The failures in the text of a Playwright JSON report. Throws when it is invalid or names no failure. */
function failuresIn(reportText) {
  const report = JSON.parse(reportText);
  const failedTests = listOf(report?.suites, "suites")
    .flatMap(testsOf)
    .filter(({ test }) => textOf(test?.status, "status") === "unexpected")
    .map(({ title, test }) => ({
      test: plainLine(`${title} (${textOf(test.projectName, "projectName")})`),
      error: firstErrorLine(errorsOf(test)),
    }));
  // Errors outside any test, for example a spec file that does not load.
  const otherErrors = listOf(report.errors ?? [], "errors").map((error) => ({
    test: "Outside any test",
    error: firstErrorLine([error]),
  }));
  const failures = [...failedTests, ...otherErrors];
  if (failures.length === 0) throw new Error("it names no failed test");
  return failures;
}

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
    return { isBroken: true, tries: 2, failures: failuresIn(readReport()) };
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

function requiredEnv(name) {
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
