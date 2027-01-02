// The 20 runs of a wavering browser test (docs/operations.md, "The issues of wavering tests").
//   node scripts/waver-repeat.mjs target   reads the issues that PR_BODY closes (job waver-target of ci.yml) and writes
//                                          `titles=<JSON list>` to GITHUB_OUTPUT when one is of a wavering test.
//                                          Reads GITHUB_REPOSITORY and, for gh, GH_TOKEN
//   node scripts/waver-repeat.mjs check    runs each test of WAVER_TITLES 20 times on every screen that has it (job
//                                          waver-repeat); exits 1 unless each of these runs passed
//   node scripts/waver-repeat.mjs count    stdin: JSON { title, sha, projects }   runs the test 20 times per project in
//                                          a worktree of `sha` and prints the markdown for its issue (release.yml). A
//                                          count that cannot be made is printed as `not counted: <reason>`, with exit 0.
//                                          Reads RUNNER_TEMP, WAVER_COUNT_TIMEOUT_MINUTES and WAVER_COUNT_UNTIL
// Node built-ins only: `target` runs without `npm ci`.
import { requiredEnv } from "./live-walk.mjs";
import { plainLine, REPORT_PATH, runsOf } from "./playwright-report.mjs";
import { isName, isNameList, isSha, parseFields, readStdin, waveringTestOf } from "./release.mjs";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPEATS = 20;
const REPEAT_ARGS = [`--repeat-each=${REPEATS}`, "--retries=0"];
/** Playwright stops itself at --global-timeout; it is killed only when it has not ended this much later. */
const KILL_AFTER_LIMIT_MS = 60_000;
const CONFIG_SCRIPT = fileURLToPath(new URL("./e2e-local-config.sh", import.meta.url));
const CLOSES = /\bcloses\s+#(\d+)/gi;

/**
 * The `-g` pattern of a test title as an issue holds it (after plainLine). Playwright reads it as a regular expression
 * and matches it against "<project> <file> <describes> <title> <tags>". It allows for what plainLine changed: a ' may
 * have been a backtick, a space more white space, and a path or a long title may have lost its end.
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

function testOf(issueTitle) {
  const test = waveringTestOf(issueTitle);
  if (!test) throw new Error(`Not the title of a wavering test: ${issueTitle}`);
  return test;
}

/** The title of issue `number`, or undefined when there is no such issue. Every other failure of gh is thrown. */
function issueTitleOf(repository, number) {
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
  const { title } = JSON.parse(stdout);
  if (!isName(title)) throw new Error(`target: issue #${number} of ${repository} has no title`);
  return title;
}

function target() {
  const repository = requiredEnv("GITHUB_REPOSITORY");
  const output = requiredEnv("GITHUB_OUTPUT");
  // A pull request without a text has an empty PR_BODY.
  const numbers = new Set([...(process.env.PR_BODY ?? "").matchAll(CLOSES)].map(([, number]) => number));
  const titles = [...numbers]
    .map((number) => issueTitleOf(repository, number))
    .filter((title) => title !== undefined && waveringTestOf(title) !== undefined);
  if (titles.length === 0) return console.log("The pull request closes no issue of a wavering test.");
  appendFileSync(output, `titles=${JSON.stringify(titles)}\n`);
  console.log(titles.join("\n"));
}

/** Runs one test of WAVER_TITLES on every screen that has it. Whether every screen that ran it passed 20 of 20. */
function checkTest(issueTitle) {
  console.log(issueTitle);
  try {
    const test = testOf(issueTitle);
    // Playwright writes no report when it crashes: the report of the test before must not count for this one.
    rmSync(REPORT_PATH, { force: true });
    const { error, status } = spawnSync("npx", [...playwrightArgs(test), ...REPEAT_ARGS], { stdio: "inherit" });
    if (error) throw new Error(`Could not start Playwright: ${error.message}`);
    const { projects, outside } = runsOf(readFileSync(REPORT_PATH, "utf8"), test);
    for (const [project, { runs, failures, errors }] of projects) {
      console.log(`${project}: ${runs - failures} of ${Math.max(runs, REPEATS)} passed`);
      for (const line of errors) console.log(`  ${line}`);
    }
    for (const line of outside) console.log(`Outside any test: ${line}`);
    const isEveryScreenGreen = [...projects.values()].every(({ runs, failures }) => runs >= REPEATS && failures === 0);
    const isProven = status === 0 && projects.size > 0 && isEveryScreenGreen;
    if (!isProven)
      console.log(`::error::Not ${REPEATS} of ${REPEATS} passed (Playwright ended with status ${status}).`);
    return isProven;
  } catch (error) {
    console.log(`::error::${plainLine(String(error?.message ?? error))}`);
    return false;
  }
}

function check() {
  const titles = JSON.parse(requiredEnv("WAVER_TITLES"));
  if (!isNameList(titles) || titles.length === 0) throw new Error("WAVER_TITLES is not a list of titles");
  if (titles.map(checkTest).includes(false)) process.exitCode = 1;
}

/** Linux: the processes whose working folder is in `folder`, also those that left their parent's process group. */
function processesIn(folder) {
  if (!existsSync("/proc") || !existsSync(folder)) return [];
  const root = realpathSync(folder);
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((pid) => {
      try {
        const cwd = readlinkSync(`/proc/${pid}/cwd`);
        return cwd === root || cwd.startsWith(`${root}/`);
      } catch (error) {
        // The process has ended, or it is another user's: not one that this count can end.
        if (["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code)) return false;
        throw error;
      }
    })
    .map(Number);
}

function killProcessesIn(folder) {
  for (const pid of processesIn(folder)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

/**
 * One command of a count, its output in the log. It gets no token of the job and no GITHUB_ENV, and no process stays in
 * the worktree after it: the later steps of the release job run on the same machine.
 */
function runCounted(command, args, { folder, cwd = folder, timeoutMs }) {
  const { PATH, HOME, CI, TMPDIR } = process.env;
  try {
    return spawnSync(command, args, {
      cwd,
      env: { PATH, HOME, CI, TMPDIR },
      stdio: ["ignore", 2, 2],
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
  } finally {
    killProcessesIn(folder);
  }
}

/** Why a command did not end by itself, or undefined when it did. */
function breakOf({ error, signal }) {
  if (error?.code === "ETIMEDOUT") return "passed its time limit";
  if (error) return `could not start: ${error.message}`;
  return signal ? `was ended by ${signal}` : undefined;
}

function positiveEnv(name) {
  const value = Number(requiredEnv(name));
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} is not a positive whole number`);
  return value;
}

/** The milliseconds that this release run still has for counting; throws when there are none. */
function timeLeft(untilMs) {
  const left = untilMs - Date.now();
  if (left <= 0) throw new Error("the time that this release run has for counting is used up");
  return left;
}

/** The worktree of `sha` with its packages, browser and local config: made once per release run, then reused. */
function worktreeOf(sha, untilMs) {
  const folder = join(requiredEnv("RUNNER_TEMP"), `waver-${sha}`);
  // Written after the last set-up command, so a set-up that stopped halfway is done again.
  const ready = `${folder}.ready`;
  if (existsSync(ready)) return folder;
  const setUp = (label, command, args, cwd) => {
    const run = runCounted(command, args, { folder, cwd, timeoutMs: timeLeft(untilMs) });
    const problem = breakOf(run) ?? (run.status !== 0 ? `failed with status ${run.status}` : undefined);
    if (problem) throw new Error(`${label} ${problem}`);
  };
  if (!existsSync(folder)) {
    setUp("git worktree add", "git", ["worktree", "add", "--detach", folder, sha], process.cwd());
  }
  setUp("npm ci", "npm", ["ci"]);
  setUp("the browser install", "npx", ["playwright", "install", "--with-deps", "chromium"]);
  // By its own path: the commit that is counted may not have the script.
  setUp("the local config", "bash", [CONFIG_SCRIPT]);
  writeFileSync(ready, "");
  return folder;
}

/** The runs of one test on one project in the worktree; throws when they are not a full count. */
function countOn(project, { test, folder, untilMs, limitMs }) {
  const globalMs = Math.min(limitMs, timeLeft(untilMs));
  const report = join(folder, REPORT_PATH);
  rmSync(report, { force: true });
  const args = [...playwrightArgs(test), `--project=${project}`, ...REPEAT_ARGS, `--global-timeout=${globalMs}`];
  const run = runCounted("npx", args, { folder, timeoutMs: globalMs + KILL_AFTER_LIMIT_MS });
  const problem = breakOf(run);
  if (problem) throw new Error(`Playwright ${problem}`);
  if (!existsSync(report)) throw new Error(`Playwright ended with status ${run.status} and wrote no report`);
  const { projects, outside } = runsOf(readFileSync(report, "utf8"), test);
  // The app's server did not start, or the run reached its time limit.
  if (outside.length > 0) throw new Error(outside[0]);
  const counted = projects.get(project) ?? { runs: 0, failures: 0, errors: [] };
  if (counted.runs < REPEATS) throw new Error(`only ${counted.runs} of ${REPEATS} runs ended`);
  if (run.status !== 0 && counted.failures === 0) {
    throw new Error(`Playwright ended with status ${run.status}, but no run failed`);
  }
  return counted;
}

const notCounted = (project, error) => `- \`${project}\`: not counted: ${plainLine(String(error?.message ?? error))}`;

const countedLines = (project, { runs, failures, errors }) => [
  `- \`${project}\`: ${runs} runs, ${failures} failed`,
  ...(errors.length > 0 ? ["", ...errors.map((line) => `      ${line}`), ""] : []),
];

/** One entry of the list per project. Nothing that stops a count stops the issue. */
function countLines({ title, sha, projects }) {
  let setUp;
  try {
    const test = testOf(title);
    const limitMs = positiveEnv("WAVER_COUNT_TIMEOUT_MINUTES") * 60_000;
    const untilMs = positiveEnv("WAVER_COUNT_UNTIL") * 1000;
    timeLeft(untilMs);
    setUp = { test, limitMs, untilMs, folder: worktreeOf(sha, untilMs) };
  } catch (error) {
    return projects.map((project) => notCounted(project, error));
  }
  return projects.flatMap((project) => {
    try {
      return countedLines(project, countOn(project, setUp));
    } catch (error) {
      return [notCounted(project, error)];
    }
  });
}

async function count() {
  const entry = parseFields("count", await readStdin(), {
    title: isName,
    sha: isSha,
    projects: (value) => isNameList(value) && value.length > 0,
  });
  const heading = `Repeated on this commit, ${REPEATS} times on each screen, without retries:`;
  console.log([heading, "", ...countLines(entry)].join("\n").trimEnd());
}

const COMMANDS = { target, check, count };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2] ?? "";
  if (!Object.hasOwn(COMMANDS, command)) {
    console.error(`Unknown command "${command}". Commands: ${Object.keys(COMMANDS).join(", ")}`);
    process.exit(1);
  }
  await COMMANDS[command]();
}
