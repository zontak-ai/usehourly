// The 20 runs of a wavering browser test (docs/operations.md, "The issues of wavering tests").
//   node scripts/waver-repeat.mjs target   reads the issues that PR_BODY closes (job waver-target of ci.yml) and writes
//                                          `tests=<JSON list of { title, screens }>` to GITHUB_OUTPUT when one is of a
//                                          wavering test; `screens` are those that the issue names in its test lines.
//                                          Reads GITHUB_REPOSITORY and, for gh, GH_TOKEN
//   node scripts/waver-repeat.mjs check    runs each test of WAVER_TESTS 20 times on every screen that has it (job
//                                          waver-repeat); exits 1 unless all the runs that it needs passed
// Node built-ins only: `target` runs without `npm ci`.
import { requiredEnv } from "./live-walk.mjs";
import { listOf, plainLine, REPORT_PATH, runsOf, textOf } from "./playwright-report.mjs";
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";

const REPEATS = 20;
const REPEAT_ARGS = [`--repeat-each=${REPEATS}`, "--retries=0"];
/** GitHub's closing words, each with an optional colon, before `#N`. */
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)/gi;

// scripts/release.mjs writes the title of a wavering test's issue (waveringTitle) and its test lines (testLine) in the
// forms that testOf and screensOf read. A test ties the two.
const WAVERING_PREFIX = "Wavering test:";
const TITLE_SEPARATOR = " › ";
/** A spec or setup file below e2e/: Playwright gets it as `e2e/<file>`. */
const TEST_FILE = /^[\w./-]+\.(spec|setup)\.ts$/;
/** ``- `<job>`: `<file>`, `<title> (<screen>)`: `<error>` ``: no part between two backticks holds one. */
const TEST_LINE = /^- `[^`]*`: `([^`]*)`, `([^`]*)`: `[^`]*`$/;
const SCREEN = /^[\w-]+$/;

/**
 * The file and test title in the title of a wavering test's issue, or undefined for the title of another issue. Throws
 * when it starts like one but does not name a test file below e2e/ and a title.
 */
function testOf(issueTitle) {
  if (!issueTitle.startsWith(WAVERING_PREFIX)) return undefined;
  const [file, ...rest] = issueTitle.slice(WAVERING_PREFIX.length).trim().split(TITLE_SEPARATOR);
  const title = rest.join(TITLE_SEPARATOR);
  if (!TEST_FILE.test(file) || file.includes("..") || title === "") {
    throw new Error(`Cannot read the test file and title of the issue title: ${plainLine(issueTitle)}`);
  }
  return { file, title };
}

/** The screens that the test lines of an issue body name for this test, sorted; empty when none can be read. */
function screensOf(body, { file, title }) {
  const screens = body.split(/\r?\n/).flatMap((line) => {
    const [, lineFile, named = ""] = TEST_LINE.exec(line) ?? [];
    if (lineFile !== file || !named.startsWith(`${title} (`) || !named.endsWith(")")) return [];
    const screen = named.slice(`${title} (`.length, -1);
    return SCREEN.test(screen) ? [screen] : [];
  });
  return [...new Set(screens)].sort();
}

/**
 * The `-g` pattern of a test title as an issue holds it (after plainLine). Playwright reads it as a regular expression
 * and matches it against "<project> <file> <describes> <title> <tags>". It allows for what plainLine changed: a ' may
 * have been a backtick, a space more white space, and a path or a long title may have lost its end.
 * Limit: it also selects a test of the same file whose title only ends in this one (`saves` selects `quickly saves`).
 * runsOf does not count that test, but its failure makes Playwright end badly: `check` then fails, without naming it.
 */
function titlePattern(title) {
  const isCut = title.endsWith("…");
  const words = (isCut ? title.slice(0, -1) : title).split(" ").map((word) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("'", "['`]");
    return word.includes("/") ? `${escaped}(?:[?#]\\S*)?` : escaped;
  });
  return `(?:^|\\s)${words.join("\\s+")}${isCut ? "" : "(?=\\s*(?:$|@))"}`;
}

const playwrightArgs = ({ file, title }) => ["playwright", "test", `e2e/${file}`, "-g", titlePattern(title)];

/** The title and body of issue `number`, or undefined when there is no such issue. Other failures of gh are thrown. */
function issueOf(repository, number) {
  const path = `repos/${repository}/issues/${number}`;
  const { error, status, stdout, stderr } = spawnSync("gh", ["api", path], { encoding: "utf8" });
  if (!error && status !== 0 && /\(HTTP (404|410)\)/.test(stderr)) {
    console.log(`#${number} is not an issue of ${repository}`);
    return undefined;
  }
  if (error || status !== 0) {
    const cause = error?.message ?? stderr.trim();
    throw new Error(`target: could not read issue #${number} of ${repository}: ${cause}`);
  }
  const { title, body } = JSON.parse(stdout);
  const issue = `target: issue #${number} of ${repository}`;
  if (typeof title !== "string" || title === "") throw new Error(`${issue} has no title`);
  // An issue without a text has the body null.
  const text = body ?? "";
  if (typeof text !== "string") throw new Error(`${issue} has a body that is not a text`);
  return { title, body: text };
}

function target() {
  const repository = requiredEnv("GITHUB_REPOSITORY");
  const output = requiredEnv("GITHUB_OUTPUT");
  // A pull request without a text has an empty PR_BODY.
  const numbers = new Set([...(process.env.PR_BODY ?? "").matchAll(CLOSES)].map(([, number]) => number));
  const tests = [...numbers].flatMap((number) => {
    const issue = issueOf(repository, number);
    const test = issue && testOf(issue.title);
    return test ? [{ title: issue.title, screens: screensOf(issue.body, test) }] : [];
  });
  if (tests.length === 0) return console.log("The pull request closes no issue of a wavering test.");
  appendFileSync(output, `tests=${JSON.stringify(tests)}\n`);
  for (const { title, screens } of tests) console.log(`${title} (screens named: ${screens.join(", ") || "none"})`);
}

const NO_RUNS = { runs: 0, failures: 0, errors: [] };

/** Prints the runs of each screen. A screen that the issue names and that has no run counts 0 of 20. */
function printScreens(projects, named) {
  for (const screen of new Set([...named, ...projects.keys()])) {
    const { runs, failures, errors } = projects.get(screen) ?? NO_RUNS;
    const name = plainLine(screen);
    if (runs > 0) {
      console.log(`${name}: ${runs - failures} of ${Math.max(runs, REPEATS)} passed`);
      for (const line of errors) console.log(`  ${line}`);
    } else if (named.includes(screen)) {
      const reason = projects.has(screen) ? "the test was skipped there" : "not in the report";
      console.log(`${name}: 0 of ${REPEATS} passed (${reason})`);
    } else console.log(`${name}: the test was skipped there, and the issue does not name this screen`);
  }
}

/**
 * Whether all needed runs passed: 20 without a failure on each screen that the issue names and on each other screen
 * that ran the test, at least one screen, and a good end of Playwright. It does not show that no rare fault is left.
 */
function haveNeededRunsPassed({ projects, named, status }) {
  const ran = [...projects].filter(([, { runs }]) => runs > 0).map(([screen]) => screen);
  const needed = [...new Set([...named, ...ran])];
  const short = needed.filter((screen) => {
    const { runs, failures } = projects.get(screen) ?? NO_RUNS;
    return runs < REPEATS || failures > 0;
  });
  const isPassed = status === 0 && needed.length > 0 && short.length === 0;
  if (!isPassed) {
    const where = short.length > 0 ? ` on ${plainLine(short.join(", "))}` : "";
    console.log(`::error::Not ${REPEATS} of ${REPEATS} passed${where} (Playwright ended with status ${status}).`);
  }
  return isPassed;
}

/** Runs one test of WAVER_TESTS on every screen that has it. Whether all the runs that it needs passed. */
function checkTest({ title, screens }) {
  console.log(title);
  try {
    const test = testOf(title);
    if (!test) throw new Error(`Not the title of a wavering test: ${title}`);
    // Playwright writes no report when it crashes: the report of the test before must not count for this one.
    rmSync(REPORT_PATH, { force: true });
    const { error, status } = spawnSync("npx", [...playwrightArgs(test), ...REPEAT_ARGS], { stdio: "inherit" });
    if (error) throw new Error(`Could not start Playwright: ${error.message}`);
    const { projects, outside } = runsOf(readFileSync(REPORT_PATH, "utf8"), test);
    printScreens(projects, screens);
    for (const line of outside) console.log(`Outside any test: ${line}`);
    return haveNeededRunsPassed({ projects, named: screens, status });
  } catch (error) {
    console.log(`::error::${plainLine(String(error?.message ?? error))}`);
    return false;
  }
}

/** The tests of WAVER_TESTS, as `target` wrote them. */
function testsToCheck() {
  const text = requiredEnv("WAVER_TESTS");
  try {
    const tests = listOf(JSON.parse(text), "tests").map((entry) => ({
      title: textOf(entry?.title, "title"),
      screens: listOf(entry?.screens, "screens").map((screen) => textOf(screen, "screens")),
    }));
    if (tests.length === 0) throw new Error("the list is empty");
    return tests;
  } catch (cause) {
    throw new Error(`WAVER_TESTS is not a list of tests: ${cause.message}`, { cause });
  }
}

function check() {
  if (testsToCheck().map(checkTest).includes(false)) process.exitCode = 1;
}

const COMMANDS = { target, check };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2] ?? "";
  if (!Object.hasOwn(COMMANDS, command)) {
    console.error(`Unknown command "${command}". Commands: ${Object.keys(COMMANDS).join(", ")}`);
    process.exit(1);
  }
  COMMANDS[command]();
}
