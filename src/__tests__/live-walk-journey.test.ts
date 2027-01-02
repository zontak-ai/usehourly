import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { issueBody, issueTitle, walkLive } from "../../scripts/live-walk.mjs";
import { RELEASE_ISSUE_TITLES } from "../../scripts/release.mjs";
import { expectEnded } from "./helpers/fake-waver";
import {
  checkRun,
  ECONNRESET_LINE,
  FAILED_TITLE,
  JOB_ID,
  jobUrl,
  PR_1234_OWN_RUNS,
  PR_1234_PUSH_CHECKS,
  PR_1234_PUSH_RUN,
  playwrightReport,
  RUN_ID,
  runJob,
} from "./helpers/held-release";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// After a production deploy: the walk of the live site, its second try, and the one urgent issue a real failure opens.
const ROOT = join(__dirname, "../..");
const LIVE_WALK = join(ROOT, "scripts/live-walk.mjs");
const SHA = "abcdef1234567890abcdef1234567890abcdef12";
const TITLE = "Live site broken after deploy abcdef1";
const GITHUB = {
  GITHUB_SHA: SHA,
  GITHUB_SERVER_URL: "https://github.example",
  GITHUB_REPOSITORY: "acme/app",
  GITHUB_RUN_ID: "77",
};

const ESC = "\u001b";
const UGLY_ERROR = [
  "",
  `${ESC}[31mError: page.goto: \`net::ERR_FAILED\` at https://app.example/dashboard?token=abc123&x=1${ESC}[39m`,
  "Call log:",
  "    at /work/e2e/smoke/production.spec.ts:23:28",
].join("\n");
const CLEAN_ERROR = "Error: page.goto: 'net::ERR_FAILED' at https://app.example/dashboard";

const testResult = (projectName: string, status: string, ...messages: string[]) => ({
  projectName,
  status,
  results: [{ errors: messages.map((message) => ({ message })) }],
});
/** A Playwright JSON report: a file suite with one spec, and a describe inside it with another. */
const reportOf = (message: string) =>
  JSON.stringify({
    suites: [
      {
        specs: [{ title: "public pages answer", tests: [testResult("desktop", "expected")] }],
        suites: [{ specs: [{ title: "sample account", tests: [testResult("phone", "unexpected", message)] }] }],
      },
    ],
    errors: [],
  });

/** A live site whose walks end as listed, in order. */
function fakeSite(options: { isHealthy?: boolean; walks: boolean[]; report?: string }) {
  const sleeps: number[] = [];
  const repeats: boolean[] = [];
  const walks = [...options.walks];
  const run = walkLive({
    isHealthy: options.isHealthy ?? true,
    walk: async ({ isRepeat }) => {
      repeats.push(isRepeat);
      return walks.shift() ?? false;
    },
    readReport: () => {
      if (options.report === undefined) throw new Error("ENOENT: no such file");
      return options.report;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { run, sleeps, walks, repeats };
}

describe("the walk of the live site", () => {
  it("does not wait or walk again when the first walk passes after a good health check", async () => {
    const site = fakeSite({ walks: [true, true] });
    expect(await site.run).toEqual({ isBroken: false, tries: 1, failures: [] });
    expect(site.sleeps).toEqual([]);
    expect(site.walks).toHaveLength(1);
    expect(site.repeats).toEqual([false]);
  });

  it("waits 60 s and walks once more after a failed walk; a pass then is good", async () => {
    const site = fakeSite({ walks: [false, true] });
    expect(await site.run).toEqual({ isBroken: false, tries: 2, failures: [] });
    expect(site.sleeps).toEqual([60_000]);
    expect(site.repeats).toEqual([false, true]);
  });

  it("counts a failed health check as the first failure, so only one walk follows", async () => {
    const site = fakeSite({ isHealthy: false, walks: [true, true] });
    expect(await site.run).toEqual({ isBroken: false, tries: 2, failures: [] });
    expect(site.sleeps).toEqual([60_000]);
    expect(site.walks).toHaveLength(1);
    expect(site.repeats).toEqual([false]);
  });

  it("is broken when the second try fails too, with each failed test and one plain error line", async () => {
    const site = fakeSite({ walks: [false, false, true], report: reportOf(UGLY_ERROR) });
    expect(await site.run).toEqual({
      isBroken: true,
      tries: 2,
      failures: [{ test: "sample account (phone)", error: CLEAN_ERROR }],
    });
    expect(site.sleeps).toEqual([60_000]);
    expect(site.walks).toHaveLength(1);
  });

  it("shortens a long error, and reports an error outside any test", async () => {
    const long = await fakeSite({ walks: [], report: reportOf(`Error: ${"x".repeat(500)}`) }).run;
    expect(long.failures[0].error).toHaveLength(200);
    const report = JSON.stringify({ suites: [], errors: [{ message: "SyntaxError: bad spec\n  at a.ts" }] });
    const outside = await fakeSite({ walks: [], report }).run;
    expect(outside.failures).toEqual([{ test: "Outside any test", error: "SyntaxError: bad spec" }]);
  });

  it.each([
    ["missing", undefined, "ENOENT"],
    ["not JSON", "<html>", "JSON"],
    ["of another shape", JSON.stringify({ suites: [{ specs: "none" }] }), '"specs" is not a list'],
    ["without a failed test", JSON.stringify({ suites: [], errors: [] }), "it names no failed test"],
  ])("is still broken when the report is %s, and says why it could not be read", async (_case, report, cause) => {
    const result = await fakeSite({ walks: [false, false], report }).run;
    expect(result).toMatchObject({ isBroken: true, failures: [] });
    expect(result.reportError).toContain("e2e/report/results.json");
    expect(result.reportError).toContain(cause);
  });
});

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "live-walk-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** Puts a fake command, written in Node, first on the PATH of what the test runs. */
const fakeCommand = (name: string, code: string) =>
  writeFileSync(join(folder, name), `#!/usr/bin/env node\n${code}`, { mode: 0o755 });

function run(command: string, args: string[], options: { cwd: string; env: Record<string, string> }) {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", ...options.env, PATH: `${folder}:${process.env.PATH}` };
  return spawnSync(command, args, { cwd: options.cwd, env, encoding: "utf8" });
}

/** How the fake Playwright ends one walk. */
interface FakeWalk {
  status: number;
  report?: string;
  /** Written to .last-run.json, as Playwright does for the tests that are not ok. */
  failedTests?: string[];
  /**
   * The phone reaches the sample-account limit: that fails the walk only when it repeats the failed tests alone and the
   * spec knows it is a repeat. Otherwise Playwright counts the skipped test as passed.
   */
  isLimited?: boolean;
}

describe("the walk command of the deploy job", () => {
  const FIRST_WALK = "https://app.example repeat=no playwright test e2e/smoke --project=desktop --project=phone";
  const FULL_REPEAT = FIRST_WALK.replace("repeat=no", "repeat=1");
  const REPEAT_OF_FAILED = `${FULL_REPEAT} --last-failed`;

  /** Runs the command with a fake Playwright: each walk ends as listed, and writes the files it has. */
  function walkCommand(walks: FakeWalk[], healthOutcome = "success") {
    writeFileSync(join(folder, "walks.json"), JSON.stringify(walks));
    fakeCommand(
      "npx",
      `const fs = require("node:fs");
       const args = process.argv.slice(2);
       const repeat = process.env.E2E_SMOKE_REPEAT;
       fs.appendFileSync("calls.txt", [process.env.E2E_BASE_URL, "repeat=" + (repeat ?? "no"), ...args].join(" ") + "\\n");
       const [walk, ...rest] = JSON.parse(fs.readFileSync("walks.json", "utf8"));
       fs.writeFileSync("walks.json", JSON.stringify(rest));
       fs.mkdirSync("e2e/report/artifacts", { recursive: true });
       if (walk.report) fs.writeFileSync("e2e/report/results.json", walk.report);
       if (walk.failedTests) {
         const lastRun = JSON.stringify({ status: "failed", failedTests: walk.failedTests });
         fs.writeFileSync("e2e/report/artifacts/.last-run.json", lastRun);
       }
       const isSkipped = walk.isLimited && !(args.includes("--last-failed") && repeat === "1");
       process.exit(isSkipped ? 0 : walk.status);`,
    );
    // The wait itself is measured above; here it must not take a minute.
    const noWait = join(folder, "no-wait.mjs");
    writeFileSync(noWait, "const real = setTimeout; globalThis.setTimeout = (callback) => real(callback, 0);");
    const output = join(folder, "output.txt");
    const env = {
      APP_URL: "https://app.example",
      HEALTH_OUTCOME: healthOutcome,
      GITHUB_OUTPUT: output,
      E2E_SMOKE_REPEAT: "1", // inherited: a first walk must not pass it on
    };
    const result = run(process.execPath, ["--import", noWait, LIVE_WALK, "walk"], { cwd: folder, env });
    const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");
    const calls = read(join(folder, "calls.txt")).trimEnd().split("\n");
    return { status: result.status, log: result.stdout, output: read(output), calls };
  }

  it("runs the smoke test against the live site, and writes nothing when the second try passes", () => {
    const first = { status: 1, report: reportOf("Error: slow"), failedTests: ["sample-phone"] };
    const result = walkCommand([first, { status: 0 }]);
    expect(result.status).toBe(0);
    expect(result.output).toBe("");
    expect(result.log).toContain("::warning::The first check of the live site failed");
    expect(result.calls).toEqual([FIRST_WALK, REPEAT_OF_FAILED]);
  });

  it("is broken when the phone failed in walk 1 and reaches the sample-account limit in walk 2", () => {
    const limit = "Error: This test failed before, and the sample-account limit prevents a new check";
    // The desktop passed on its retry, so only the phone's test is listed as failed.
    const result = walkCommand([
      { status: 1, report: reportOf("Error: broken on the phone"), failedTests: ["sample-phone"] },
      { status: 1, report: reportOf(limit), isLimited: true },
    ]);
    expect(result.calls).toEqual([FIRST_WALK, REPEAT_OF_FAILED]);
    expect(result.status).toBe(1);
    const failures = JSON.stringify([{ test: "sample account (phone)", error: limit }]);
    expect(result.output).toBe(`live_broken=true\nfailures=${failures}\n`);
  });

  it.each([
    ["names no failed test", [], "names no failed test"],
    ["left no list of failed tests", undefined, "Could not read e2e/report/artifacts/.last-run.json"],
  ])("repeats every test when the first walk %s, and says why", (_case, failedTests, reason) => {
    const result = walkCommand([{ status: 1, failedTests }, { status: 0 }]);
    expect(result.status).toBe(0);
    expect(result.calls).toEqual([FIRST_WALK, FULL_REPEAT]);
    expect(result.log).toContain(reason);
  });

  it("stays red after a second failure and hands the failures on as one line", () => {
    const result = walkCommand([{ status: 1, report: reportOf(UGLY_ERROR) }], "failure");
    expect(result.status).toBe(1);
    const failures = JSON.stringify([{ test: "sample account (phone)", error: CLEAN_ERROR }]);
    expect(result.output).toBe(`live_broken=true\nfailures=${failures}\n`);
    expect(result.calls).toEqual([FIRST_WALK]);
  });

  it("never reports the first walk's failures when the second walk crashes without a report", () => {
    const result = walkCommand([{ status: 1, report: reportOf("Error: first walk") }, { status: 1 }]);
    expect(result.status).toBe(1);
    expect(result.output).toBe("live_broken=true\nfailures=[]\n");
    expect(result.log).toContain("::warning::Could not read e2e/report/results.json");
  });

  it("fails without a verdict on the site when the health outcome is unknown", () => {
    const result = walkCommand([{ status: 0 }], "skipped");
    expect(result.status).toBe(1);
    expect(result.output).toBe("");
  });

  /** The smoke tests the real Playwright would run, as "[project] title". `--list` opens no page. */
  function listedSmokeTests(env: Record<string, string>) {
    const args = "playwright test e2e/smoke --project=desktop --project=phone --list --reporter=list".split(" ");
    // Playwright keeps its compiled files in the temporary folder: use this test's own, not one shared on the machine.
    const { stdout, stderr } = run("npx", args, { cwd: ROOT, env: { ...env, TMPDIR: folder } });
    const lines = [...stdout.matchAll(/^\s*(\[\w+\]) › .*production\.spec\.ts:\d+:\d+ › (.*)$/gm)];
    expect(lines, `${stdout}${stderr}`).not.toHaveLength(0);
    return lines.map(([, project, title]) => `${project} ${title}`).sort();
  }
  const SMOKE_TITLES = [
    "public pages and the health check answer",
    "sample account: every main page loads, and an entry can be added, edited and deleted",
  ];
  const LIST_TIMEOUT_MS = 60_000;

  it("walks the live site on the desktop and on the phone", { timeout: LIST_TIMEOUT_MS }, () => {
    expect(listedSmokeTests({ E2E_BASE_URL: "https://app.example" })).toEqual([
      ...SMOKE_TITLES.map((title) => `[desktop] ${title}`),
      ...SMOKE_TITLES.map((title) => `[phone] ${title}`),
    ]);
  });

  it("leaves the smoke test out of the phone's normal run on the test copy", { timeout: LIST_TIMEOUT_MS }, () => {
    expect(listedSmokeTests({})).toEqual(SMOKE_TITLES.map((title) => `[desktop] ${title}`));
  });
});

describe("the sample account test in the smoke test: its limit, and the phone", () => {
  type TestBody = (fixtures: { page: unknown; isPhone: boolean }) => Promise<void>;
  const SKIPPED = "skipped by Playwright";
  const LIMIT_FAILURE = "the sample-account limit prevents a new check";
  const LIVE_SITE = "https://app.example";
  interface Attempt {
    retry: number;
    repeat?: string;
    isPhone?: boolean;
    baseUrl?: string;
  }

  afterEach(() => {
    vi.doUnmock("../../e2e/helpers");
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  /** Runs the real sample account test, with Playwright's `test` and a page that only shows the limit faked. */
  async function reachLimit({ retry, repeat, isPhone = false, baseUrl }: Attempt) {
    vi.stubEnv("E2E_SMOKE_REPEAT", repeat);
    vi.stubEnv("E2E_BASE_URL", baseUrl);
    const bodies = new Map<string, TestBody>();
    const fakeTest = Object.assign((title: string, body: TestBody) => void bodies.set(title, body), {
      describe: { configure: () => undefined },
      setTimeout: () => undefined,
      info: () => ({ retry }),
      // Like Playwright's, it ends the test by throwing.
      skip: (isSkipped: boolean) => {
        if (isSkipped) throw new Error(SKIPPED);
      },
    });
    vi.resetModules();
    vi.doMock("../../e2e/helpers", () => ({ test: fakeTest, expect: { configure: () => undefined } }));
    await import("../../e2e/smoke/production.spec");

    const done = async () => undefined;
    const never = () => new Promise(() => undefined);
    const locator = { first: () => locator, filter: () => locator, click: done, waitFor: done };
    const page = { goto: done, getByRole: () => locator, waitForURL: never };
    const body = [...bodies].find(([title]) => title.startsWith("sample account"))?.[1];
    if (!body) throw new Error("The smoke spec has no sample account test");
    return body({ page, isPhone });
  }

  it("skips the test on a first try of a first walk", async () => {
    await expect(reachLimit({ retry: 0 })).rejects.toThrow(SKIPPED);
  });

  it.each([
    ["on a retry", { retry: 1 }],
    ["in the second walk", { retry: 0, repeat: "1" }],
    ["on a retry in the second walk", { retry: 1, repeat: "1" }],
  ])("fails the test %s, because it failed before", async (_case, attempt) => {
    await expect(reachLimit(attempt)).rejects.toThrow(LIMIT_FAILURE);
  });

  // On a retry the limit fails the test, so "skipped" here can only come from the phone's own rule.
  it("does not run on the phone against a live site, only on the desktop", async () => {
    await expect(reachLimit({ retry: 1, isPhone: true, baseUrl: LIVE_SITE })).rejects.toThrow(SKIPPED);
    await expect(reachLimit({ retry: 1, isPhone: false, baseUrl: LIVE_SITE })).rejects.toThrow(LIMIT_FAILURE);
  });

  it("runs on the phone against the test copy", async () => {
    await expect(reachLimit({ retry: 1, isPhone: true })).rejects.toThrow(LIMIT_FAILURE);
  });
});

/** The squash commit on main of the last live release, as the fake GitHub and git name it. */
const LIVE_MAIN = "9".repeat(40);

const ciWorkflow = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
/** Each job of ci.yml by its key, as text. */
const ciJobs = new Map(
  ciWorkflow
    .slice(ciWorkflow.indexOf("\njobs:\n") + "\njobs:".length)
    .split(/\n(?= {2}[\w-]+:\n)/)
    .slice(1)
    .map((job) => [job.trim().split(":")[0], job]),
);
const reportJob = ciJobs.get("report-live-failure") ?? "";

interface FakeIssue {
  number: number;
  title: string;
  state: "OPEN" | "CLOSED";
  body: string;
  labels: string[];
  assignee: string;
  comments: string[];
  /** Set by a test that closes the issue by hand. */
  closedAt?: string;
}

const releaseSteps = new Map(
  readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8")
    .split(/\n {6}- name: /)
    .slice(1)
    .map((step) => [step.split("\n")[0], step]),
);
/** The script of a step of release.yml, exactly as written there. */
function releaseScript(name: string) {
  const script = releaseSteps.get(name)?.split("\n        run: ")[1];
  if (!script) throw new Error(`release.yml has no step "${name}" with a script`);
  return script.startsWith("|\n") ? script.slice(2).replace(/^ {10}/gm, "") : script.split("\n")[0];
}

describe("the urgent issue of a broken live site, and the issues of a release", () => {
  const issues = (): FakeIssue[] => JSON.parse(readFileSync(join(folder, "issues.json"), "utf8"));
  const labels = (): string[] => JSON.parse(readFileSync(join(folder, "labels.json"), "utf8"));
  const saveIssues = (list: FakeIssue[]) => writeFileSync(join(folder, "issues.json"), JSON.stringify(list));

  /** The gh calls that changed something, one `<group> <action> <arguments>` line each. */
  const writes = () =>
    existsSync(join(folder, "writes.txt")) ? readFileSync(join(folder, "writes.txt"), "utf8").trim().split("\n") : [];

  beforeEach(() => {
    saveIssues([]);
    writeFileSync(join(folder, "labels.json"), JSON.stringify(["security"]));
    fakeCommand(
      "gh",
      `const fs = require("node:fs");
       const [group, action, ...args] = process.argv.slice(2);
       const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : "");
       const path = (file) => ${JSON.stringify(folder)} + "/" + file;
       const load = (file) => JSON.parse(fs.readFileSync(path(file), "utf8"));
       const save = (file, value) => fs.writeFileSync(path(file), JSON.stringify(value));
       const issues = load("issues.json");
       const labels = load("labels.json");
       const issue = issues.find(({ number }) => String(number) === args[0]);
       const body = () => (option("--body-file") ? fs.readFileSync(option("--body-file"), "utf8") : option("--body"));
       const requireLabel = (label) => {
         if (!labels.includes(label)) throw new Error("label not found: " + label);
         return label;
       };
       // gh api <path>: the run's artifacts, or the zip of one. The fake zip is the report itself.
       const api = () => {
         const zip = action.match(/^repos\\/acme\\/app\\/actions\\/artifacts\\/(\\d+)\\/zip$/);
         const list = action.match(/^repos\\/acme\\/app\\/actions\\/runs\\/(\\d+)\\/artifacts\\?per_page=100$/);
         if (process.env.GH_FAILS === (zip ? "api zip" : "api artifacts")) throw new Error("HTTP 502");
         if (zip) process.stdout.write(load("reports.json")[zip[1]]);
         else if (list) console.log(JSON.stringify(load("artifacts.json")[list[1]]));
         else throw new Error("unknown api path: " + action);
       };
       if (group === "api") { api(); process.exit(0); }
       // ci.json: per commit its push run, with the states \`run list\` answers one after the other (the last one stays),
       // the jobs per attempt, and what a rerun brings.
       const runById = (runs) => Object.values(runs).find(({ id }) => String(id) === args[0]);
       // pr-runs.json: what \`run list\` without --event answers (the wait step), one after the other; the last one
       // stays, and null is a failed call.
       const listPrRuns = () => {
         const answers = load("pr-runs.json");
         const answer = answers.length > 1 ? answers.shift() : answers[0];
         save("pr-runs.json", answers);
         if (answer === null) throw new Error("HTTP 502");
         console.log(JSON.stringify(answer));
       };
       const commands = {
         "run list": () => {
           if (!option("--event")) return listPrRuns();
           // The newest green push run of main: there is one when the test names what it released.
           if (option("--branch") === "main") {
             const { released } = fs.existsSync(path("git.json")) ? load("git.json") : {};
             return console.log(JSON.stringify(released ? [{ headSha: "${LIVE_MAIN}" }] : []));
           }
           const runs = load("ci.json");
           const run = runs[option("--commit")];
           if (!run) return console.log("[]");
           const state = run.states.length > 1 ? run.states.shift() : run.states[0];
           save("ci.json", runs);
           console.log(JSON.stringify([{ databaseId: run.id, url: "https://github.com/a/b/runs/" + run.id, ...state }]));
         },
         "run view": () => {
           const run = runById(load("ci.json"));
           const attempt = option("--attempt") || Math.max(...Object.keys(run.jobs).map(Number));
           console.log(JSON.stringify({ jobs: run.jobs[attempt] }));
         },
         "run rerun": () => {
           const runs = load("ci.json");
           const run = runById(runs);
           run.states = run.rerun.states;
           run.jobs["2"] = run.rerun.jobs;
           save("ci.json", runs);
         },
         "issue list": () => {
           const isListed = ({ state }) => option("--state") === "all" || state === "OPEN";
           const listed = issues.filter(isListed).reverse().map((entry) => ({ ...entry,
             labels: entry.labels.map((name) => ({ name })),
             assignees: entry.assignee ? [{ login: entry.assignee }] : [] }));
           console.log(JSON.stringify(listed));
         },
         "issue edit": () => {
           if (option("--body-file")) issue.body = body();
           if (option("--add-label")) issue.labels.push(requireLabel(option("--add-label")));
           if (option("--add-assignee")) issue.assignee = option("--add-assignee");
         },
         "pr view": () => console.log(fs.readFileSync(path("pr.json"), "utf8")),
         "pr list": () => console.log(JSON.stringify([{ number: 1208 }, { number: 1210 }, { number: 1190 }])),
         "issue comment": () => issue.comments.push(option("--body")),
         "issue reopen": () => { issue.state = "OPEN"; },
         "issue close": () => { issue.state = "CLOSED"; },
         "issue create": () => {
           const label = option("--label");
           if (label) requireLabel(label);
           issues.push({ number: issues.length + 1, title: option("--title"), state: "OPEN", body: body(),
             labels: label ? [label] : [], assignee: option("--assignee"), comments: [] });
         },
         "label list": () => console.log(JSON.stringify(labels.map((name) => ({ name })))),
         "label create": () => {
           if (labels.includes(args[0])) throw new Error("label exists: " + args[0]);
           labels.push(args[0]);
         },
         // merge-answers.json: what \`pr merge\` answers, one after the other; the last one stays. null accepts the
         // merge. { refusal, pr } refuses it with that text, and \`pr\`, when given, is what the next look shows.
         // Without the file the merge is refused as not up to date.
         "pr merge": () => {
           const answers = fs.existsSync(path("merge-answers.json"))
             ? load("merge-answers.json")
             : [{ refusal: "Pull request #1169 is not mergeable: the head branch is not up to date with the base branch" }];
           const answer = answers.length > 1 ? answers.shift() : answers[0];
           if (fs.existsSync(path("merge-answers.json"))) save("merge-answers.json", answers);
           if (answer === null) return;
           if (answer.pr) save("pr.json", answer.pr);
           console.error(answer.refusal);
           process.exit(1);
         },
       };
       if (process.env.GH_FAILS === group + " " + action) throw new Error("HTTP 502");
       commands[group + " " + action]();
       const isRead = ["list", "view"].includes(action);
       if (!isRead) fs.appendFileSync(path("writes.txt"), [group, action, ...args].join(" ").split("\\n")[0] + "\\n");
       save("issues.json", issues);
       save("labels.json", labels);`,
    );
    // \`unzip -p <zip> results.json\`; the fake zip holds the report's text.
    fakeCommand(
      "unzip",
      `if (process.env.UNZIP_FAILS) process.exit(9);
       process.stdout.write(require("node:fs").readFileSync(process.argv[3], "utf8"));`,
    );
  });

  /** Runs the issue step of ci.yml exactly as written there. */
  function reportFailure(failures: string) {
    const script = (reportJob.split("\n        run: |\n")[1] ?? "").replace(/^ {10}/gm, "");
    return run("bash", ["-e", "-c", script], { cwd: ROOT, env: { ...GITHUB, FAILURES: failures } });
  }
  const FAILURES = JSON.stringify([{ test: "sample account (phone)", error: CLEAN_ERROR }]);

  it("opens on the first failure, labelled and assigned, with the tests, the commit, the run and the artifact", () => {
    expect(reportFailure(FAILURES).status).toBe(0);
    expect(issues()).toHaveLength(1);
    const [issue] = issues();
    expect(issue).toMatchObject({ title: TITLE, labels: ["urgent"], assignee: "dzontak", state: "OPEN" });
    expect(issue.body).toContain(`- sample account (phone): \`${CLEAN_ERROR}\``);
    expect(issue.body).toContain(`https://github.example/acme/app/commit/${SHA}`);
    expect(issue.body).toContain("https://github.example/acme/app/actions/runs/77");
    expect(issue.body).toContain("`smoke-report`");
    expect(labels()).toEqual(["security", "urgent"]);
  });

  it("only comments on a repeated failure, and reopens a closed issue instead of opening a second one", () => {
    reportFailure(FAILURES);
    expect(reportFailure(FAILURES).status).toBe(0);
    expect(issues()).toHaveLength(1);
    expect(issues()[0].comments).toHaveLength(1);

    saveIssues(issues().map((issue) => ({ ...issue, state: "CLOSED" })));
    expect(reportFailure(FAILURES).status).toBe(0);
    expect(issues()).toHaveLength(1);
    expect(issues()[0].state).toBe("OPEN");
    expect(issues()[0].comments).toHaveLength(2);
  });

  it.each([
    ["empty", ""],
    ["not JSON", "{"],
    ["of another shape", '[{"test":1}]'],
  ])("still opens when the failures are %s, and says that the details could not be read", (_case, failures) => {
    expect(reportFailure(failures).status).toBe(0);
    expect(issues()[0].body).toContain("The test details could not be read");
  });

  it("is not labelled or reopened without --urgent: a closed issue is ignored", () => {
    const post = () => run("bash", ["scripts/release-issue.sh", "Release held", "Why"], { cwd: ROOT, env: GITHUB });
    expect(post().status).toBe(0);
    expect(post().status).toBe(0);
    expect(issues()).toHaveLength(1);
    expect(issues()[0]).toMatchObject({ labels: [], assignee: "" });
    expect(issues()[0].comments).toHaveLength(1);

    saveIssues(issues().map((issue) => ({ ...issue, state: "CLOSED" })));
    expect(post().status).toBe(0);
    expect(issues().map(({ state }) => state)).toEqual(["CLOSED", "OPEN"]);
  });

  const GENERAL_TITLE = "Release: a step failed";
  const NOT_SYNCED = "Release: next not synced with main";
  const RUN_LINK = "https://github.example/acme/app/actions/runs/77";

  /** Runs a step's script as GitHub does: with bash's pipefail, and with what earlier steps wrote to GITHUB_ENV. */
  function releaseStep(name: string, env: Record<string, string> = {}) {
    const envFile = join(folder, "github-env");
    const written = existsSync(envFile) ? readFileSync(envFile, "utf8").trimEnd().split("\n") : [];
    const earlier = Object.fromEntries(
      written.filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    const stepEnv = { ...GITHUB, RUNNER_TEMP: folder, GITHUB_ENV: envFile, ...earlier, ...env };
    return run("bash", ["-eo", "pipefail", "-c", releaseScript(name)], { cwd: ROOT, env: stepEnv });
  }

  /** The end of a failed run: the two issue steps, with the OUTCOMES of release.yml filled in (not listed: skipped). */
  function endFailedRun(outcomes: Record<string, string>) {
    const lines = [
      ...(releaseSteps.get("Describe an unplanned failure") ?? "").matchAll(/^ {12}(.+)=\$\{\{ steps\.\w+\.outcome/gm),
    ];
    const OUTCOMES = lines.map(([, name]) => `${name}=${outcomes[name] ?? "skipped"}\n`).join("");
    const described = releaseStep("Describe an unplanned failure", { OUTCOMES });
    expect(described.status, described.stderr).toBe(0);
    const posted = releaseStep("Open the issue, or comment on the open one with the same title");
    expect(posted.status, posted.stderr).toBe(0);
    rmSync(join(folder, "github-env"));
  }

  it("#1181: a refused merge of the release PR opens one issue with the step, the cause and the remedy", () => {
    const refusedRun = () => {
      const env = { PR_NUMBER: "1169", NEXT_SHA: SHA };
      expect(releaseStep("Merge the release PR", env).status).toBe(1);
      endFailedRun({ "Check out the code": "success", "Merge the release PR": "failure" });
    };
    refusedRun();
    expect(issues()).toHaveLength(1);
    const [{ title, body }] = issues();
    expect(title).toBe(GENERAL_TITLE);
    expect(body).toContain("failed at the step `Merge the release PR`");
    expect(body).toContain("`next` is behind `main`");
    expect(body).toContain("merge `main` into `next`");
    expect(body).toContain(RUN_LINK);
    expect(issues()[0].comments).toEqual([]);

    refusedRun();
    expect(issues()).toHaveLength(1);
    expect(issues()[0].comments).toEqual([body]);
  });

  it.each([
    ["Read the merge commit", "failure", "failed at"],
    ["Open the release PR", "failure", "failed at"],
    ["Wait for the deploy run", "cancelled", "was cancelled"],
    ["Check out the code", "cancelled", "was cancelled"],
  ])("#1181: the step %s with the outcome %s opens one general issue that names it", (step, outcome, words) => {
    endFailedRun({ [step]: outcome });
    expect(issues()).toHaveLength(1);
    expect(issues()[0].title).toBe(GENERAL_TITLE);
    expect(issues()[0].body).toContain(`\`${step}\``);
    expect(issues()[0].body).toContain(words);
    expect(issues()[0].body).toContain(RUN_LINK);
    expect(issues()[0].body).not.toContain("behind");
  });

  it("#1181: a planned failure keeps its own title and body, and opens no second issue", () => {
    writeFileSync(join(folder, "migrations.txt"), "");
    const env = { PR_URL: "https://github.example/pull/9", RUN_URL: "https://github.example/runs/7" };
    expect(releaseStep("Report a failed live check", env).status).toBe(1);
    endFailedRun({ "Report a failed live check": "failure" });
    expect(issues().map(({ title }) => title)).toEqual(["Release: site or health check failed"]);
    expect(issues()[0].body).toContain("fix the fault and deploy again");
  });

  // Each test in the two blocks below runs several release steps one after the other, and each step starts many
  // processes (a release run asks GitHub about up to 20 commits). On a slow machine that can take longer than
  // Vitest's default 5 seconds.
  const RELEASE_STEPS_TIMEOUT_MS = 60_000;

  /** The answers of the wait step's `gh run list`, and the list of workflows that the plan step wrote. */
  function answerPrRuns(answers: (object[] | null)[]) {
    writeFileSync(join(folder, "pr-runs.json"), JSON.stringify(answers));
    copyFileSync(join(ROOT, "scripts/release-pr-workflows.json"), join(folder, "workflows.json"));
  }

  /** A clock that moves 25 seconds each time it is read, so the 1-minute limit is reached after two looks. */
  function fastClock() {
    const clock = JSON.stringify(join(folder, "clock"));
    fakeCommand(
      "date",
      `const fs = require("node:fs");
       const now = fs.existsSync(${clock}) ? Number(fs.readFileSync(${clock}, "utf8")) + 25 : 0;
       fs.writeFileSync(${clock}, String(now));
       console.log(now);`,
    );
  }

  describe("#1237: the wait step needs the release PR's own runs", { timeout: RELEASE_STEPS_TIMEOUT_MS }, () => {
    const WAIT_STEP = "Wait for the release PR's checks to be green";
    const NEXT = "e9301a0".padEnd(40, "0");
    const env = {
      GH_REPO: "acme/app",
      PR_NUMBER: "1234",
      PR_URL: "https://github.example/acme/app/pull/1234",
      NEXT_SHA: NEXT,
      POLL_SECONDS: "0",
      CHECKS_TIMEOUT_MINUTES: "1",
    };
    const PUSH_ONLY = [PR_1234_PUSH_RUN];
    const RUNNING = [
      ...PR_1234_OWN_RUNS.map((run) => ({ ...run, status: "in_progress", conclusion: "" })),
      PR_1234_PUSH_RUN,
    ];
    const ENDED = [...PR_1234_OWN_RUNS, PR_1234_PUSH_RUN];

    /** The wait step with the push run's green checks and a mergeable PR from the first look on. */
    function waitWith(answers: (object[] | null)[]) {
      const pr = { headRefOid: NEXT, mergeable: "MERGEABLE", statusCheckRollup: PR_1234_PUSH_CHECKS };
      writeFileSync(join(folder, "pr.json"), JSON.stringify(pr));
      answerPrRuns(answers);
      const waited = releaseStep(WAIT_STEP, env);
      expect(waited.status, waited.stderr).toBe(0);
      const looks = [...waited.stdout.matchAll(/^Checks: (\w+),/gm)].map(([, verdict]) => verdict);
      const written = existsSync(join(folder, "github-env")) ? readFileSync(join(folder, "github-env"), "utf8") : "";
      return { looks, written, log: waited.stdout };
    }

    it("is pending until the PR's own runs have ended, then green", () => {
      const { looks, written } = waitWith([PUSH_ONLY, RUNNING, ENDED]);
      expect(looks).toEqual(["pending", "pending", "green"]);
      expect(written).toBe("");
    });

    it("is green at the first look for an open PR whose own runs of the commit had ended before", () => {
      expect(waitWith([ENDED]).looks).toEqual(["green"]);
    });

    it("warns about a failed `gh run list`, counts the look as pending and goes on", () => {
      const { looks, written, log } = waitWith([null, ENDED]);
      expect(log).toContain(`::warning::Could not read the runs of ${NEXT}.`);
      expect(looks).toEqual(["pending", "green"]);
      expect(written).toBe("");
    });

    it("holds the release at the limit when every `gh run list` fails", () => {
      fastClock();
      const { looks, written } = waitWith([null]);
      expect(looks).toEqual(["pending", "pending"]);
      expect(written).toBe("HELD_REASON=timeout\nSTOP=1\n");
    });

    it("names the workflow without an ended own run in the log and the held issue at the limit", () => {
      fastClock();
      const { written, log } = waitWith([ENDED.filter((run) => run.workflowName !== "Security")]);
      expect(written).toBe("HELD_REASON=timeout\nSTOP=1\n");
      expect(log).toContain("::warning::The release PR's own run is missing or has not ended: Security.");
      rmSync(join(folder, "date"));
      const held = releaseStep("Open or update the issue of the held release", env);
      expect(held.status, held.stderr).toBe(0);
      expect(issues()[0].body).toContain("Not merged: timeout");
      expect(issues()[0].body).toContain("The release PR's own run is missing or has not ended: `Security`.");
    });
  });

  describe("#1256: the merge of the sync PR", { timeout: RELEASE_STEPS_TIMEOUT_MS }, () => {
    const SYNC_SHA = "50db483".padEnd(40, "0");
    const SYNC_PR_URL = "https://github.example/acme/app/pull/1254";
    const BASE_MODIFIED = "GraphQL: Base branch was modified. Review and try the merge again.";
    const CONFLICT = "Pull request #1254 is not mergeable: the merge commit cannot be cleanly created.";
    const env = {
      GH_REPO: "acme/app",
      PR_NUMBER: "1251",
      MERGE_SHA: SHA,
      SYNC_SHA,
      SYNC_PR_NUMBER: "1254",
      SYNC_PR_URL,
      RELEASE_TOKEN: "invented-test-token",
      POLL_SECONDS: "0",
      SYNC_CHECKS_TIMEOUT_MINUTES: "1",
      SYNC_MERGE_RETRIES: "5",
      SYNC_MERGE_RETRY_SECONDS: "0",
    };

    const syncPr = (head = SYNC_SHA, conclusion = "SUCCESS") => ({
      headRefOid: head,
      statusCheckRollup: [checkRun("check", { conclusion })],
    });

    /** The sync step with a green sync PR at the first look, and `gh pr merge` answering as given. */
    function mergeWith(answers: ({ refusal: string; pr?: object } | null)[]) {
      writeFileSync(join(folder, "pr.json"), JSON.stringify(syncPr()));
      writeFileSync(join(folder, "merge-answers.json"), JSON.stringify(answers));
      const merged = releaseStep("Merge the sync PR into next", env);
      expect(merged.status, merged.stderr).toBe(0);
      return {
        log: merged.stdout,
        refusals: (answer: string) => merged.stdout.split(answer).length - 1,
        merges: writes().filter((line) => line.startsWith("pr merge ")),
      };
    }

    function expectSyncIssue(reason: string) {
      expect(issues().map(({ title }) => title)).toEqual([NOT_SYNCED]);
      expect(issues()[0].body).toContain(`next was not synced with main (${reason})`);
      expect(issues()[0].body).toContain(`Sync PR: ${SYNC_PR_URL}, commit ${SYNC_SHA}.`);
    }

    it("tries again while next changes in the same moment, and syncs next with no issue", () => {
      const { log, refusals, merges } = mergeWith([{ refusal: BASE_MODIFIED }, { refusal: BASE_MODIFIED }, null]);
      expect(refusals(BASE_MODIFIED)).toBe(2);
      expect(log).toContain("Synced next with main");
      expect(merges).toEqual([`pr merge 1254 --merge --match-head-commit ${SYNC_SHA}`]);
      expect(issues()).toEqual([]);
    });

    it("stops after the first try and 5 more, and opens the sync issue", () => {
      const { refusals, merges } = mergeWith([{ refusal: BASE_MODIFIED }]);
      expect(refusals(BASE_MODIFIED)).toBe(6);
      expect(merges).toEqual([]);
      expectSyncIssue("the sync PR could not be merged into next");
    });

    it("does not try another refusal again, such as a conflict", () => {
      const { refusals, merges } = mergeWith([{ refusal: CONFLICT }, null]);
      expect(refusals(CONFLICT)).toBe(1);
      expect(merges).toEqual([]);
      expectSyncIssue("the sync PR could not be merged into next");
    });

    it.each([
      ["its head is another commit", syncPr("1255abc".padEnd(40, "0")), "the sync PR head is not the sync commit"],
      ["one of its checks is red", syncPr(SYNC_SHA, "FAILURE"), "a check on the sync PR failed"],
    ])("looks at the PR again before the next try, and does not merge when %s", (_case, pr, reason) => {
      const { refusals, merges } = mergeWith([{ refusal: BASE_MODIFIED, pr }, null]);
      expect(refusals(BASE_MODIFIED)).toBe(1);
      expect(merges).toEqual([]);
      expectSyncIssue(reason);
    });

    it("names the refused merge, not the checks, when the time limit is reached between tries", () => {
      fastClock();
      const { refusals } = mergeWith([{ refusal: BASE_MODIFIED }]);
      expect(refusals(BASE_MODIFIED)).toBe(2);
      expectSyncIssue("the sync PR could not be merged into next");
    });
  });

  describe("#1218: a held release", { timeout: RELEASE_STEPS_TIMEOUT_MS }, () => {
    const HELD_TITLE = "Release held: checks on next are not green";
    const HELD_STEP = "Open or update the issue of the held release";
    const WAIT_STEP = "Wait for the release PR's checks to be green";
    const NEXT = "49997b9".padEnd(40, "0");
    const PR_URL = "https://github.example/acme/app/pull/1210";

    interface Hold {
      sha?: string;
      mergeable?: string;
      checks?: object[];
      report?: string;
      env?: Record<string, string>;
    }

    /** One held run: the wait step and the issue step of release.yml, with GitHub answering as given. */
    function hold({ sha = NEXT, mergeable = "MERGEABLE", checks = [checkRun("e2e 1/4")], report, env }: Hold = {}) {
      const pr = { headRefOid: sha, mergeable, statusCheckRollup: checks };
      writeFileSync(join(folder, "pr.json"), JSON.stringify(pr));
      answerPrRuns([PR_1234_OWN_RUNS]);
      const artifact = { id: 5, name: "e2e-timings-1", expired: false, created_at: "2026-12-26T14:59:00Z" };
      writeFileSync(join(folder, "artifacts.json"), JSON.stringify({ [RUN_ID]: { artifacts: [artifact] } }));
      writeFileSync(join(folder, "reports.json"), JSON.stringify({ 5: report ?? playwrightReport({}) }));
      rmSync(join(folder, "github-env"), { force: true });
      rmSync(join(folder, "writes.txt"), { force: true });
      const waitEnv = {
        GH_REPO: "acme/app",
        PR_NUMBER: "1210",
        PR_URL,
        NEXT_SHA: sha,
        POLL_SECONDS: "0",
        CHECKS_TIMEOUT_MINUTES: "1",
      };
      const waited = releaseStep(WAIT_STEP, waitEnv);
      expect(waited.status, waited.stderr).toBe(0);
      return releaseStep(HELD_STEP, { ...waitEnv, ...env });
    }

    function holdOk(options: Hold = {}) {
      const result = hold(options);
      expect(result.status, result.stderr).toBe(0);
      return result;
    }

    const heldIssue = (overrides: Partial<FakeIssue> = {}): FakeIssue => ({
      number: 1,
      title: HELD_TITLE,
      state: "OPEN",
      body: "Not merged: a check failed.",
      labels: [],
      assignee: "",
      comments: [],
      ...overrides,
    });

    it("opens one issue, labelled and assigned, that names the commit, the PR, the check and the failed test", () => {
      holdOk();
      expect(issues()).toHaveLength(1);
      const [issue] = issues();
      expect(issue).toMatchObject({ title: HELD_TITLE, labels: ["urgent"], assignee: "dzontak", state: "OPEN" });
      for (const part of [
        NEXT,
        PR_URL,
        `\`e2e 1/4\`: ${jobUrl(JOB_ID)}`,
        "`persona-fixes.spec.ts`",
        `\`${FAILED_TITLE} (phone)\``,
        `\`${ECONNRESET_LINE}\``,
      ]) {
        expect(issue.body).toContain(part);
      }
      expect(issue.body).not.toContain("\u001b");
      expect(issue.body).not.toContain("Run: ");
    });

    it("gives an open issue without them the new body, the label and the assignee in one edit", () => {
      saveIssues([heldIssue()]);
      holdOk();
      expect(issues()).toHaveLength(1);
      expect(issues()[0]).toMatchObject({ labels: ["urgent"], assignee: "dzontak", comments: [] });
      expect(issues()[0].body).toContain(NEXT);
      expect(writes().filter((line) => line.startsWith("issue "))).toEqual([
        expect.stringMatching(/^issue edit 1 --body-file \S+ --add-label urgent --add-assignee dzontak$/),
      ]);
    });

    it.each([
      ["label", { assignee: "dzontak" }, "issue edit 1 --add-label urgent"],
      ["assignee", { labels: ["urgent"] }, "issue edit 1 --add-assignee dzontak"],
    ])("adds only the missing %s, and leaves the body", (_missing, present, edit) => {
      holdOk();
      const { body } = issues()[0];
      saveIssues([heldIssue({ body, ...present })]);
      holdOk();
      expect(writes().filter((line) => line.startsWith("issue "))).toEqual([edit]);
      expect(issues()[0]).toMatchObject({ body, labels: ["urgent"], assignee: "dzontak" });
    });

    it("writes nothing the second time, also when only the run link or the error text differs", () => {
      holdOk();
      holdOk();
      expect(writes()).toEqual([]);
      holdOk({
        checks: [checkRun("e2e 1/4", { detailsUrl: jobUrl("999") })],
        report: playwrightReport({ message: "Error: another text" }),
      });
      expect(writes()).toEqual([]);
    });

    it.each([
      ["commit", { sha: "f".repeat(40) }],
      ["reason", { mergeable: "CONFLICTING" }],
      ["failed check", { checks: [checkRun("e2e 1/4"), checkRun("check", { detailsUrl: jobUrl("1") })] }],
      ["failed test", { report: playwrightReport({}, { title: "another test" }) }],
    ])("replaces the body for another %s, without a comment", (_what, change) => {
      holdOk();
      const { body } = issues()[0];
      holdOk(change);
      expect(issues()).toHaveLength(1);
      expect(issues()[0].body).not.toBe(body);
      expect(issues()[0].comments).toEqual([]);
      expect(writes()).toEqual([expect.stringMatching(/^issue edit 1 --body-file \S+$/)]);
    });

    it("replaces the body for a new failed test that is only in the cut part", () => {
      const many = Array.from({ length: 60 }, (_, i) => ({ title: `test number ${i} ${"x".repeat(80)}` }));
      holdOk({ report: playwrightReport(...many) });
      holdOk({ report: playwrightReport(...many, { title: "one more" }) });
      expect(issues()[0].body).not.toContain("one more");
      expect(writes()).toEqual([expect.stringMatching(/^issue edit 1 --body-file /)]);
    });

    it("tells a person the steps for a conflict, with the last merged release PR", () => {
      holdOk({ mergeable: "CONFLICTING" });
      expect(issues()[0].body).toContain("Not merged: the release PR conflicts with main.");
      expect(issues()[0].body).toContain("`release-sync/1210`");
    });

    it.each([
      ["the artifacts call", { GH_FAILS: "api artifacts" }, "listing the artifacts"],
      ["the download", { GH_FAILS: "api zip" }, "downloading the artifact"],
      ["unzip", { UNZIP_FAILS: "1" }, "unzip"],
    ])("still opens the issue when %s fails, warns, and says that the report is missing", (_what, env, failed) => {
      const result = holdOk({ env });
      expect(result.stdout).toContain(`::warning::No test report for job ${JOB_ID}: ${failed} failed.`);
      expect(issues()).toHaveLength(1);
      expect(issues()[0].body).toContain("the report is missing");
      expect(issues()[0].body).toContain(jobUrl(JOB_ID));
    });

    it("keeps the known tests when a later report cannot be read, and replaces an unread body", () => {
      holdOk();
      holdOk({ env: { GH_FAILS: "api zip" } });
      expect(writes()).toEqual([]);
      expect(issues()[0].body).toContain(FAILED_TITLE);

      saveIssues([]);
      holdOk({ env: { GH_FAILS: "api zip" } });
      holdOk();
      expect(issues()[0].body).toContain(FAILED_TITLE);
      expect(writes()).toEqual([expect.stringMatching(/^issue edit 1 --body-file /)]);
    });

    it("shows the text of a report as inert code, and runs none of it", () => {
      const pwned = join(folder, "pwned");
      const title = `$(touch ${pwned}) \`touch ${pwned}\` @name <!--`;
      holdOk({ report: playwrightReport({ title, message: title }) });
      const inert = `$(touch ${pwned}) 'touch ${pwned}' @name <!--`;
      expect(issues()[0].body).toContain(`\`${inert} (phone)\`: \`${inert}\``);
      expect(existsSync(pwned)).toBe(false);
    });

    it("is closed by a live release; the next hold opens a new one and leaves the closed one closed", () => {
      holdOk();
      const live = releaseStep("Release is live", { PR_URL, MERGE_SHA: SHA });
      expect(live.status, live.stderr).toBe(0);
      expect(issues().map(({ state }) => state)).toEqual(["CLOSED"]);
      holdOk();
      expect(issues().map(({ state }) => state)).toEqual(["CLOSED", "OPEN"]);
    });

    it.each(["issue create", "issue edit"])("fails the step when `gh %s` fails, and names the step", (GH_FAILS) => {
      if (GH_FAILS === "issue edit") saveIssues([heldIssue()]);
      expect(hold({ env: { GH_FAILS } }).status).not.toBe(0);
      endFailedRun({ [HELD_STEP]: "failure" });
      const general = issues().find(({ title }) => title === GENERAL_TITLE);
      expect(general?.body).toContain(`\`${HELD_STEP}\``);
    });
  });

  describe("#1215: a second try for a wavering browser test", { timeout: RELEASE_STEPS_TIMEOUT_MS }, () => {
    const HELD_TITLE = "Release held: checks on next are not green";
    const SECOND_STEP = "Give the browser tests of next a second try";
    const HELD_STEP = "Open or update the issue of the held release";
    const COLLECT_STEP = "Collect the wavering tests that need an issue";
    const COUNT_STEP = "Count the wavering tests";
    const WAVERING_STEP = "Open the issues of wavering tests";
    const NEXT = "a".repeat(40);
    const LATER = "b".repeat(40);
    const UNGUARDED = "global-search.spec.ts";
    const WAVERING = `Wavering test: ${UNGUARDED} › ${FAILED_TITLE}`;
    const ORDER =
      "The pull request's check `waver-repeat` runs this test 20 times on the head commit and must show 20 of 20 passed. The fault can be in the page as well as in the test. Never delete, skip or loosen the test to make it pass.";
    const state = (attempt: number, conclusion: string) => ({
      attempt,
      status: conclusion ? "completed" : "in_progress",
      conclusion,
    });
    const RED = state(1, "failure");
    const RUNNING = state(1, "");
    const GREEN_AGAIN = state(2, "success");

    type FakeTest = NonNullable<Parameters<typeof playwrightReport>[0]>;
    interface Scenario {
      id?: number;
      day?: string;
      tests?: FakeTest[];
      states?: object[];
      /** What the rerun leads to. Right after it, GitHub still shows the old red result. */
      afterRerun?: object[];
      /** The result of `e2e 1/4` in attempt 2. */
      second?: "success" | "failure";
      /** More browser jobs of attempt 1, green: `e2e 2/4` and on, each with the report of these tests. */
      shards?: FakeTest[][];
    }

    const jobLink = (runId: number, jobId: number) => jobUrl(String(jobId), String(runId));

    /**
     * A CI push run with its jobs, artifacts and reports. `e2e 1/4` of attempt 1 failed, unless the scenario's first
     * attempt ends green.
     */
    function ciRun(scenario: Scenario = {}) {
      const { id = 5, day = "26", tests = [{}], second = "success", shards = [] } = scenario;
      const { states = [RED], afterRerun = [RED, state(2, ""), state(2, second)] } = scenario;
      const at = (time: string) => `2026-12-${day}T${time}Z`;
      const job = (name: string, jobId: number, conclusion: string, from: string, to: string) =>
        runJob(name, { url: jobLink(id, jobId), conclusion, startedAt: at(from), completedAt: at(to) });
      const check = job("check", 1, "success", "14:51:00", "14:55:00");
      const isGreenAtOnce = states.some(
        (entry) => "attempt" in entry && entry.attempt === 1 && "conclusion" in entry && entry.conclusion === "success",
      );
      const firstResult = isGreenAtOnce ? "success" : "failure";
      const more = shards.map((_, index) =>
        job(`e2e ${index + 2}/4`, id * 10 + 3 + index, "success", "14:51:30", "14:59:50"),
      );
      const first = [check, job("e2e 1/4", id * 10 + 1, firstResult, "14:51:30", "14:59:50"), ...more];
      const again = [check, job("e2e 1/4", id * 10 + 2, second, "15:05:00", "15:12:00"), ...more];
      const reportWith = (list: FakeTest[]) => playwrightReport(...list.map((test) => ({ file: UNGUARDED, ...test })));
      const report = reportWith(tests);
      const artifact = (artifactId: number, time: string, shard = 1) => ({
        id: artifactId,
        name: `e2e-timings-${shard}`,
        expired: false,
        created_at: at(time),
      });
      const moreArtifacts = shards.map((_, index) => artifact(id * 100 + 3 + index, "14:59:00", index + 2));
      const artifacts = [artifact(id * 100 + 1, "14:59:00"), artifact(id * 100 + 2, "15:11:00"), ...moreArtifacts];
      const moreReports = Object.fromEntries(shards.map((list, index) => [id * 100 + 3 + index, reportWith(list)]));
      const hasRerun = states.some((entry) => "attempt" in entry && entry.attempt === 2);
      return {
        run: {
          id,
          states,
          jobs: hasRerun ? { 1: first, 2: again } : { 1: first },
          rerun: { states: afterRerun, jobs: again },
        },
        artifacts,
        reports: { [id * 100 + 1]: report, [id * 100 + 2]: report, ...moreReports },
      };
    }

    const write = (file: string, value: unknown) => writeFileSync(join(folder, file), JSON.stringify(value));

    /**
     * What GitHub and git answer: the run of each commit, the head of next and its commits, newest first. `released` is
     * the commit of next that the last live release has the tree of.
     */
    function github(
      runs: Record<string, ReturnType<typeof ciRun>>,
      commits = [NEXT],
      head = commits[0],
      released?: string,
    ) {
      const all = Object.values(runs);
      write("ci.json", Object.fromEntries(Object.entries(runs).map(([sha, { run }]) => [sha, run])));
      write("artifacts.json", Object.fromEntries(all.map(({ run, artifacts }) => [run.id, { artifacts }])));
      write("reports.json", Object.assign({}, ...all.map(({ reports }) => reports)));
      write("git.json", { head, commits, released });
    }

    beforeEach(() => {
      fakeCommand(
        "git",
        `const fs = require("node:fs");
         const args = process.argv.slice(2);
         const { head, commits, released } = JSON.parse(fs.readFileSync(${JSON.stringify(folder)} + "/git.json", "utf8"));
         const tree = args[0] === "rev-parse" && args[1].replace("^{tree}", "");
         if (args.join(" ") === "ls-remote origin refs/heads/next") console.log(head + "\\trefs/heads/next");
         else if (tree) console.log("tree-of-" + (tree === "${LIVE_MAIN}" ? released : tree));
         else if (args[0] === "worktree" && args[1] === "add") {
           fs.mkdirSync(args[3]);
           fs.writeFileSync(args[3] + "/wrangler.example.jsonc", "{}");
           fs.appendFileSync(${JSON.stringify(folder)} + "/count-calls.txt", "git " + args.join(" ") + "\\n");
         } else if (args[0] === "rev-list" && args[1] === "--first-parent") {
           const from = commits.indexOf(args[3]);
           console.log(commits.slice(from, from + Number(args[2].split("=")[1])).join("\\n"));
         } else throw new Error("unknown git call: " + args.join(" "));`,
      );
      // sudo, npm and npx of the 20 runs: each call is listed with its environment, and Playwright writes the report of
      // count.json. Without that file it writes none, as a Playwright that cannot start.
      for (const name of ["sudo", "npm", "npx"]) {
        fakeCommand(
          name,
          `const fs = require("node:fs");
           const args = process.argv.slice(2);
           const shared = ${JSON.stringify(folder)};
           const call = [${JSON.stringify(name)}, ...args].join(" ");
           fs.appendFileSync(shared + "/count-calls.txt", call + "\\n");
           fs.appendFileSync(shared + "/count-env.txt", Object.keys(process.env).sort().join(",") + "\\n");
           if (args[1] === "test" && fs.existsSync(shared + "/count.json")) {
             fs.mkdirSync("e2e/report", { recursive: true });
             fs.copyFileSync(shared + "/count.json", "e2e/report/results.json");
             const { detach } = JSON.parse(fs.readFileSync(shared + "/count.json", "utf8"));
             // A server that the run leaves behind, in a process group of its own.
             if (detach) {
               const options = { detached: true, stdio: "ignore" };
               const left = require("node:child_process").spawn("sleep", ["60"], options);
               left.unref();
               fs.writeFileSync(shared + "/left.pid", String(left.pid));
             }
           }`,
        );
      }
    });

    const countCalls = () =>
      existsSync(join(folder, "count-calls.txt"))
        ? readFileSync(join(folder, "count-calls.txt"), "utf8").trim().split("\n")
        : [];

    /** What the 20 runs of the test find: one run per entry. */
    const countFinds = (runs: NonNullable<FakeTest["runs"]>, more: object = {}) =>
      write("count.json", { ...JSON.parse(playwrightReport({ file: UNGUARDED, runs })), ...more });
    const runsOn = (projectName: string, failures: string[] = []) =>
      Array.from({ length: 20 }, (_, index) => ({
        projectName,
        status: index < failures.length ? ("unexpected" as const) : ("expected" as const),
        message: failures[index] ?? "",
      }));

    /**
     * One release run over the new steps and the held-issue step, exactly as written in release.yml and under their
     * conditions. Returns what it printed and what it wrote to GITHUB_ENV.
     */
    function releaseRun(overrides: Record<string, string> = {}) {
      for (const path of ["github-env", "writes.txt", "held", "wavering"]) {
        rmSync(join(folder, path), { recursive: true, force: true });
      }
      const env = {
        GH_REPO: "acme/app",
        NEXT_SHA: NEXT,
        PR_URL: "",
        DRY_RUN: "false",
        POLL_SECONDS: "0",
        SECOND_TRY_TIMEOUT_MINUTES: "1",
        WAVERING_LOOKBACK_COMMITS: "20",
        WAVERING_FIRST_ATTEMPT_COMMITS: "5",
        WAVER_COUNT_TIMEOUT_MINUTES: "10",
        WAVER_COUNT_TOTAL_MINUTES: "20",
        ...overrides,
      };
      const written = () =>
        existsSync(join(folder, "github-env")) ? readFileSync(join(folder, "github-env"), "utf8") : "";
      let log = "";
      const step = (name: string, stepLevel: Record<string, string> = {}) => {
        const result = releaseStep(name, { ...env, ...stepLevel });
        expect(result.status, `${name}: ${result.stderr}`).toBe(0);
        log += result.stdout;
      };
      step(SECOND_STEP);
      if (written().includes("HELD_REASON=")) step(HELD_STEP);
      if (!written().includes("STOP=1") && env.DRY_RUN !== "true") {
        step(COLLECT_STEP);
        step(COUNT_STEP, { GH_TOKEN: "" });
        step(WAVERING_STEP);
      }
      return { log, env: written() };
    }

    const reruns = () => writes().filter((line) => line.startsWith("run rerun"));
    const titles = () => issues().map(({ title }) => title);
    const statesLeft = (sha = NEXT) => JSON.parse(readFileSync(join(folder, "ci.json"), "utf8"))[sha].states.length;
    const closeAll = (closedAt: string) =>
      saveIssues(issues().map((issue) => ({ ...issue, state: "CLOSED", closedAt })));

    it("holds at once for a guarded test, also without a release PR, and names the reason", () => {
      github({ [NEXT]: ciRun({ tests: [{ file: "inbox.spec.ts" }] }) });
      const { env } = releaseRun();
      expect(env).toContain("HELD_REASON=failed-check\nSTOP=1\n");
      expect(reruns()).toEqual([]);
      expect(titles()).toEqual([HELD_TITLE]);
      for (const part of [
        NEXT,
        "Release PR: none is open yet.",
        `\`${FAILED_TITLE} (phone)\``,
        "No second try: `inbox.spec.ts` is a guarded spec file.",
        jobLink(5, 51),
      ]) {
        expect(issues()[0].body).toContain(part);
      }
    });

    it("reruns an unguarded test once, waits for attempt 2, and opens the issue of the test when it is green", () => {
      const tests = [
        { projectName: "desktop", message: "Error: on the desktop" },
        { projectName: "phone", message: "Error: on the phone" },
      ];
      github({ [NEXT]: ciRun({ tests }) });
      const { env, log } = releaseRun();
      expect(env).toBe("");
      expect(log).toContain(`The ci.yml push run of ${NEXT}: green.`);
      expect(reruns()).toEqual(["run rerun 5 --failed"]);
      // The old red result of attempt 1 and the running attempt 2 were both waited through.
      expect(statesLeft()).toBe(1);
      expect(titles()).toEqual([WAVERING]);
      expect(issues()[0]).toMatchObject({ assignee: "dzontak", labels: [], comments: [] });
      for (const part of [
        `Commit of \`next\`: ${NEXT}`,
        jobLink(5, 51),
        jobLink(5, 52),
        "`Error: on the desktop`",
        "`Error: on the phone`",
        ORDER,
      ]) {
        expect(issues()[0].body).toContain(part);
      }
    });

    it("#1443: opens the issue of a wavering test with its own 20 runs, and an order that asks nobody to run it", () => {
      github({ [NEXT]: flakyRun({ tests: [{ file: UNGUARDED, status: "flaky" }] }) });
      countFinds(runsOn("phone", ["Error: first", "Error: second", "Error: first"]));
      releaseRun({ GH_TOKEN: "invented-test-token", CI: "true" });
      const [{ body }] = issues();
      expect(body).toContain("- `phone`: 20 runs, 3 failed\n\n      Error: first\n      Error: second");
      for (const error of ["Error: first", "Error: second"]) expect(body.split(error)).toHaveLength(2);
      expect(body).toContain(ORDER);
      expect(body).not.toContain("Run this test 20 times");

      // In a worktree of the commit of the issue, with these commands.
      const [worktree, ci, packages, browser, test, ...rest] = countCalls();
      expect(worktree).toBe(`git worktree add --detach ${join(folder, `waver-${NEXT}`)} ${NEXT}`);
      expect([ci, browser, rest]).toEqual(["npm ci", "npx playwright install chromium", []]);
      expect(packages).toMatch(
        /^sudo -n \S+ \S+\/scripts\/counted-command\.mjs \d+ \S+ \S+\/node_modules\/playwright\/cli\.js install-deps chromium$/,
      );
      expect(test).toMatch(
        /^npx playwright test e2e\/global-search\.spec\.ts -g \S.* --project=phone --repeat-each=20 --retries=0 --global-timeout=600000$/,
      );
      // No token and no GITHUB_ENV, although the step has both.
      for (const names of readFileSync(join(folder, "count-env.txt"), "utf8").trim().split("\n")) {
        expect(names.split(",").filter((name) => !["CI", "HOME", "PATH", "TMPDIR"].includes(name))).toEqual([]);
      }
    });

    it("#1443: counts each screen of one issue, once for each issue that opens", () => {
      const tests = [
        { file: UNGUARDED, status: "flaky" as const, projectName: "desktop" },
        { file: UNGUARDED, status: "flaky" as const, projectName: "phone" },
      ];
      github({ [NEXT]: flakyRun({ tests }) });
      countFinds([...runsOn("desktop"), ...runsOn("phone", ["Error: on the phone"])]);
      releaseRun();
      expect(titles()).toEqual([WAVERING]);
      expect(issues()[0].body).toContain("- `desktop`: 20 runs, 0 failed\n- `phone`: 20 runs, 1 failed");
      expect(countCalls().filter((call) => call.startsWith("npx playwright test "))).toHaveLength(2);

      rmSync(join(folder, "count-calls.txt"));
      releaseRun();
      expect(countCalls()).toEqual([]);
    });

    it("#1443: says why a test was not counted when the time of the release run is used up, and goes on", () => {
      github({ [NEXT]: flakyRun({ tests: [{ file: UNGUARDED, status: "flaky" }] }) });
      countFinds(runsOn("phone"));
      expect(releaseRun({ WAVER_COUNT_TOTAL_MINUTES: "0" }).env).toBe("");
      expect(issues()[0].body).toContain(
        "- `phone`: not counted: the time that this release run has for counting is used up",
      );
      expect(issues()[0].body).not.toContain("0 failed");
      expect(countCalls()).toEqual([]);
    });

    it.skipIf(!existsSync("/proc"))("#1443: leaves no process of the count running for the later steps", async () => {
      github({ [NEXT]: flakyRun({ tests: [{ file: UNGUARDED, status: "flaky" }] }) });
      countFinds(runsOn("phone"), { detach: true });
      releaseRun();
      await expectEnded(join(folder, "left.pid"));
    });

    it("#1443: opens the issue also when the count fails, and says that it was not counted", () => {
      github({ [NEXT]: flakyRun({ tests: [{ file: UNGUARDED, status: "flaky" }] }) });
      const env = { NEXT_SHA: NEXT, WAVERING_LOOKBACK_COMMITS: "20", WAVERING_FIRST_ATTEMPT_COMMITS: "5" };
      expect(releaseStep(COLLECT_STEP, { ...env, GH_REPO: "acme/app" }).status).toBe(0);
      // An entry that the counting command refuses, so that it ends with a failure.
      const queue = join(folder, "wavering/missing.json");
      write("wavering/missing.json", [{ ...JSON.parse(readFileSync(queue, "utf8"))[0], sha: "next" }]);
      const counted = releaseStep(COUNT_STEP, { GH_TOKEN: "" });
      expect(counted.status, counted.stderr).toBe(0);
      expect(counted.stdout).toContain("::warning::Could not count entry 0");
      expect(releaseStep(WAVERING_STEP, { GH_REPO: "acme/app" }).status).toBe(0);
      expect(titles()).toHaveLength(1);
      expect(issues()[0].body).toContain("not counted: the counting step did not count this test");
    });

    it("holds when attempt 2 is red again, never reruns a second time, and then writes nothing", () => {
      github({ [NEXT]: ciRun({ second: "failure" }) });
      const { env } = releaseRun();
      expect(env).toContain("HELD_REASON=failed-check\n");
      expect(reruns()).toHaveLength(1);
      expect(titles()).toEqual([HELD_TITLE]);
      expect(issues()[0].body).toContain("the run already had its second try");
      expect(issues()[0].body).toContain(FAILED_TITLE);

      releaseRun();
      expect(writes()).toEqual([]);
    });

    it("opens the missing issues of a run of an earlier commit, within the last 20", () => {
      const earlier = () => ciRun({ states: [GREEN_AGAIN] });
      const commitsWith = (newer: number) => [
        LATER,
        ...Array.from({ length: newer - 1 }, (_, index) => String(index).padStart(40, "c")),
        NEXT,
      ];
      github({ [NEXT]: earlier() }, commitsWith(20));
      releaseRun({ NEXT_SHA: LATER });
      expect(titles()).toEqual([]);

      github({ [NEXT]: earlier() }, commitsWith(19));
      releaseRun({ NEXT_SHA: LATER });
      expect(titles()).toEqual([WAVERING]);

      releaseRun({ NEXT_SHA: LATER });
      expect(writes()).toEqual([]);
    });

    it("does not report a repaired test again from an older run", () => {
      github({ [NEXT]: ciRun({ states: [GREEN_AGAIN] }) });
      releaseRun();
      expect(titles()).toEqual([WAVERING]);

      const runs = () => ({
        [NEXT]: ciRun({ states: [GREEN_AGAIN] }),
        [LATER]: ciRun({ id: 6, day: "27", states: [GREEN_AGAIN] }),
      });
      github(runs(), [LATER, NEXT]);
      releaseRun({ NEXT_SHA: LATER });
      expect(writes()).toEqual([]);

      closeAll("2026-12-28T09:00:00Z");
      releaseRun({ NEXT_SHA: LATER });
      expect(writes()).toEqual([]);
      expect(issues()).toHaveLength(1);
    });

    it("opens one issue for two runs that wavered in the same test, for the newer one", () => {
      const runs = () => ({
        [NEXT]: ciRun({ states: [GREEN_AGAIN] }),
        [LATER]: ciRun({ id: 6, day: "27", states: [GREEN_AGAIN] }),
      });
      github(runs(), [LATER, NEXT]);
      releaseRun({ NEXT_SHA: LATER });
      expect(titles()).toEqual([WAVERING]);
      expect(issues()[0].body).toContain(`Commit of \`next\`: ${LATER}`);
      expect(countCalls().filter((call) => call.startsWith("npx playwright test "))).toHaveLength(1);

      closeAll("2026-12-28T09:00:00Z");
      releaseRun({ NEXT_SHA: LATER });
      expect(writes()).toEqual([]);
    });

    it("goes on with a warning when the report of attempt 1 cannot be fetched, and opens the issue later", () => {
      github({ [NEXT]: ciRun({ states: [GREEN_AGAIN] }) });
      const { log } = releaseRun({ GH_FAILS: "api zip" });
      expect(log).toContain("::warning::No test report for job 51: downloading the artifact failed.");
      expect(titles()).toEqual([]);
      releaseRun();
      expect(titles()).toEqual([WAVERING]);
    });

    it.each([
      ["run list", COLLECT_STEP],
      ["run view", COLLECT_STEP],
      ["issue create", WAVERING_STEP],
    ])("fails its wavering step when `gh %s` fails", (GH_FAILS, failingStep) => {
      github({ [NEXT]: ciRun({ states: [GREEN_AGAIN] }) });
      const env = { NEXT_SHA: NEXT, WAVERING_LOOKBACK_COMMITS: "20", GH_REPO: "acme/app" };
      if (failingStep === WAVERING_STEP) expect(releaseStep(COLLECT_STEP, env).status).toBe(0);
      expect(releaseStep(failingStep, { ...env, GH_FAILS }).status).not.toBe(0);
      expect(titles()).toEqual([]);
    });

    it("waits for a run that is still running", () => {
      github({ [NEXT]: ciRun({ states: [RUNNING, RUNNING, state(1, "success")] }) });
      expect(releaseRun().env).toBe("");
      expect(statesLeft()).toBe(1);
      expect(writes()).toEqual([]);
    });

    it.each([
      ["in the first wait", { states: [RUNNING] }, 0],
      ["after the rerun", { afterRerun: [state(2, "")] }, 1],
    ])("holds with the reason timeout when a wait reaches its limit %s", (_case, scenario, expected) => {
      github({ [NEXT]: ciRun(scenario) });
      const { env } = releaseRun({ SECOND_TRY_TIMEOUT_MINUTES: "0" });
      expect(env).toContain("HELD_REASON=timeout\nSTOP=1\n");
      expect(reruns()).toHaveLength(expected);
      expect(titles()).toEqual([HELD_TITLE]);
      expect(issues()[0].body).toContain("Not merged: timeout");
    });

    it.each([
      ["cancelled", { [NEXT]: ciRun({ states: [state(1, "cancelled")] }) }],
      ["missing", {}],
      ["green on its first attempt", { [NEXT]: ciRun({ states: [state(1, "success")] }) }],
    ])("lets the release go on and writes nothing when the run is %s", (_case, runs) => {
      github(runs);
      expect(releaseRun().env).toBe("");
      expect(writes()).toEqual([]);
    });

    it("ends without a rerun and without an issue when next has moved", () => {
      github({ [NEXT]: ciRun() }, [NEXT], LATER);
      const { env, log } = releaseRun();
      expect(env).toBe("STOP=1\n");
      expect(log).toContain(
        "::warning::next moved while this release waited. Nothing merged; the next run releases it.",
      );
      expect(writes()).toEqual([]);
      expect(issues()).toEqual([]);
    });

    it.each([
      ["a second try", NEXT, '"retry":true'],
      ["that next moved", LATER, '"code":"next-moved"'],
    ])("prints %s in a dry run, and writes nothing", (_case, head, printed) => {
      github({ [NEXT]: ciRun() }, [NEXT], head);
      const { env, log } = releaseRun({ DRY_RUN: "true" });
      expect(log).toContain(printed);
      expect(env).toBe("");
      expect(writes()).toEqual([]);
      expect(issues()).toEqual([]);
    });

    it("does not wait in a dry run", () => {
      github({ [NEXT]: ciRun({ states: [RUNNING, state(1, "success")] }) });
      const { env, log } = releaseRun({ DRY_RUN: "true" });
      expect(log).toContain("a release would wait for it");
      expect(statesLeft()).toBe(1);
      expect(env).toBe("");
    });

    it.each([
      ["held", "inbox.spec.ts", [RED]],
      ["wavering", UNGUARDED, [GREEN_AGAIN]],
    ])("shows a test title as inert text in the %s issue, and runs none of it", (_case, file, states) => {
      const pwned = join(folder, "pwned");
      const title = `$(touch ${pwned}) \`touch ${pwned}\` "quoted" 'single'`;
      github({ [NEXT]: ciRun({ tests: [{ title, file }], states }) });
      releaseRun();
      const inert = `$(touch ${pwned}) 'touch ${pwned}' "quoted" 'single'`;
      expect(issues()).toHaveLength(1);
      expect(issues()[0].body).toContain(`\`${inert} (phone)\``);
      expect(existsSync(pwned)).toBe(false);
    });

    const SIGN_OUT = "signing out leaves no kept pages or saved data on the device";
    const OFFLINE = `Wavering test: offline-app.spec.ts › ${SIGN_OUT}`;
    const signOut: FakeTest = { file: "offline-app.spec.ts", title: SIGN_OUT, status: "flaky" };
    const PASSED: FakeTest = { status: "expected" };
    const GREEN_AT_ONCE = [state(1, "success")];
    const flakyRun = (scenario: Scenario = {}) => ciRun({ states: GREEN_AT_ONCE, tests: [signOut], ...scenario });

    it("#1249: opens one issue for a test that passed only at the retry, and the release goes on", () => {
      github({ [NEXT]: flakyRun() });
      expect(releaseRun().env).toBe("");
      expect(reruns()).toEqual([]);
      expect(titles()).toEqual([OFFLINE]);
      expect(issues()[0]).toMatchObject({ assignee: "dzontak", labels: [], comments: [] });
      for (const part of [
        "passed at Playwright's own retry",
        `Commit of \`next\`: ${NEXT}`,
        "Guarded spec file (`GUARDED_SPECS` in `scripts/release.mjs`): yes",
        `\`${ECONNRESET_LINE}\``,
        `Job \`e2e 1/4\`: ${jobLink(5, 51)}`,
        ORDER,
      ]) {
        expect(issues()[0].body).toContain(part);
      }

      releaseRun();
      expect(writes()).toEqual([]);
    });

    it("#1249: says that a file is not guarded", () => {
      const test: FakeTest = { file: "page-switch-speed.spec.ts", status: "flaky" };
      github({ [NEXT]: flakyRun({ tests: [test] }) });
      releaseRun();
      expect(issues()[0].body).toContain("Guarded spec file (`GUARDED_SPECS` in `scripts/release.mjs`): no");
    });

    it("#1249: opens no second issue while the first is open, and one again only for a run after the closing", () => {
      const older = () => flakyRun();
      github({ [NEXT]: older() });
      releaseRun();
      const runs = (day: string) => ({ [NEXT]: older(), [LATER]: flakyRun({ id: 6, day }) });
      github(runs("27"), [LATER, NEXT]);
      releaseRun({ NEXT_SHA: LATER });
      expect(writes()).toEqual([]);

      closeAll("2026-12-28T09:00:00Z");
      releaseRun({ NEXT_SHA: LATER });
      expect(writes()).toEqual([]);

      github(runs("29"), [LATER, NEXT]);
      releaseRun({ NEXT_SHA: LATER });
      expect(titles()).toEqual([OFFLINE, OFFLINE]);
      expect(issues()[1].body).toContain(`Commit of \`next\`: ${LATER}`);
    });

    it("#1249: opens none and warns of nothing for a green run without a flaky test", () => {
      github({ [NEXT]: flakyRun({ tests: [PASSED] }) });
      const { log } = releaseRun();
      expect(writes()).toEqual([]);
      expect(log).not.toContain("::warning::");
    });

    it("#1249: warns about an unreadable report, and still reads the other jobs of the run", () => {
      const run = flakyRun({ tests: [PASSED], shards: [[signOut]] });
      github({ [NEXT]: { ...run, reports: { ...run.reports, 501: "<html>" } } });
      const { log } = releaseRun();
      expect(log).not.toContain("No test report");
      expect(titles()).toEqual([OFFLINE]);
      expect(issues()[0].body).toContain(`Job \`e2e 2/4\`: ${jobLink(5, 53)}`);
    });

    it("#1249: names the job of an unreadable report in one warning", () => {
      const run = flakyRun();
      github({ [NEXT]: { ...run, reports: { ...run.reports, 501: "<html>" } } });
      const env = { NEXT_SHA: NEXT, WAVERING_LOOKBACK_COMMITS: "20", WAVERING_FIRST_ATTEMPT_COMMITS: "5" };
      const result = releaseStep(COLLECT_STEP, { ...env, GH_REPO: "acme/app" });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr.match(/::warning::wavering-issues: no test of e2e 1\/4/g)).toHaveLength(1);
      expect(writes()).toEqual([]);
    });

    it("#1249: goes on when the report cannot be downloaded, and opens the issue in a later run", () => {
      github({ [NEXT]: flakyRun() });
      const { log } = releaseRun({ GH_FAILS: "api zip" });
      expect(log).toContain("::warning::No test report for job 51: downloading the artifact failed.");
      expect(titles()).toEqual([]);
      releaseRun();
      expect(titles()).toEqual([OFFLINE]);
    });

    it("#1249: reads every job of both attempts of a run with a second attempt", () => {
      const inFailedJob: FakeTest = { title: "beside the failed test", status: "flaky" };
      const inGreenJob: FakeTest = { title: "in a green shard", status: "flaky" };
      const both: FakeTest = { status: "flaky" };
      github({ [NEXT]: ciRun({ states: [GREEN_AGAIN], tests: [{}, inFailedJob], shards: [[inGreenJob, both]] }) });
      releaseRun();
      expect(titles().sort()).toEqual(
        [
          WAVERING,
          `Wavering test: ${UNGUARDED} › beside the failed test`,
          `Wavering test: ${UNGUARDED} › in a green shard`,
        ].sort(),
      );
      const failedJob = issues().find(({ title }) => title === WAVERING);
      expect(failedJob?.body).toContain("passed when its job ran again");
    });

    it.each([
      ["gives another test its second try", "another test", '"retry":true'],
      ["holds that same test", FAILED_TITLE, '"code":"open-issue"'],
    ])("#1249: with the open issue of a flaky test, %s", (_case, title, decision) => {
      github({ [NEXT]: flakyRun({ tests: [{ status: "flaky" }] }) });
      releaseRun();
      expect(titles()).toEqual([WAVERING]);
      github({ [LATER]: ciRun({ id: 6, day: "27", tests: [{ title }] }) }, [LATER]);
      expect(releaseRun({ NEXT_SHA: LATER }).log).toContain(decision);
    });

    /** `count` commits of next that have no run of their own. */
    const without = (count: number) => Array.from({ length: count }, (_, index) => String(index).padStart(40, "c"));

    it("#1249: looks at the newest 5 commits only for a run that is green at its first attempt", () => {
      github({ [NEXT]: flakyRun() }, [...without(5), NEXT]);
      releaseRun({ NEXT_SHA: without(1)[0] });
      expect(titles()).toEqual([]);

      github({ [NEXT]: flakyRun() }, [...without(4), NEXT]);
      releaseRun({ NEXT_SHA: without(1)[0] });
      expect(titles()).toEqual([OFFLINE]);
    });

    it("#1249: reads no first-attempt run from before the last live release, but still a second attempt", () => {
      const runs = () => ({ [NEXT]: flakyRun(), [LATER]: flakyRun({ id: 6, tests: [PASSED] }) });
      github(runs(), [LATER, NEXT], LATER, NEXT);
      releaseRun({ NEXT_SHA: LATER });
      expect(titles()).toEqual([]);

      github({ [NEXT]: ciRun({ states: [GREEN_AGAIN] }) }, [LATER, NEXT], LATER, NEXT);
      releaseRun({ NEXT_SHA: LATER });
      expect(titles()).toEqual([WAVERING]);
    });
  });

  describe("after a release that is live", () => {
    const PR_URL = "https://github.example/acme/app/pull/9";
    const goLive = (env: Record<string, string> = {}) =>
      releaseStep("Release is live", { PR_URL, MERGE_SHA: SHA, ...env });
    const openIssues = (...titles: string[]) =>
      saveIssues(
        titles.map((title, index) => ({
          number: index + 1,
          title,
          state: "OPEN",
          body: "",
          labels: [],
          assignee: "",
          comments: [],
        })),
      );
    const stillOpen = () => issues().filter(({ state }) => state === "OPEN");
    const OTHERS = ["Release: my own plan", TITLE];

    it("#1181: closes every open release issue with one comment that names the release, and no other issue", () => {
      openIssues(...OTHERS, ...RELEASE_ISSUE_TITLES);
      const result = goLive({ SYNC_SHA: SHA });
      expect(result.status, result.stderr).toBe(0);
      expect(stillOpen().map(({ title }) => title)).toEqual(OTHERS);
      for (const { state, comments } of issues()) {
        expect(comments).toHaveLength(state === "OPEN" ? 0 : 1);
        if (state === "CLOSED") for (const part of [PR_URL, SHA, RUN_LINK]) expect(comments[0]).toContain(part);
      }
    });

    it("#1181: keeps the sync issue open when this release opened no sync PR", () => {
      openIssues(NOT_SYNCED, GENERAL_TITLE);
      expect(goLive().status).toBe(0);
      expect(stillOpen()).toMatchObject([{ title: NOT_SYNCED, comments: [] }]);
    });

    it("#1181: changes nothing when no release issue is open", () => {
      openIssues(...OTHERS);
      const before = issues();
      expect(goLive({ SYNC_SHA: SHA }).status).toBe(0);
      expect(issues()).toEqual(before);
    });

    it.each(["issue list", "issue comment", "issue close"])("#1181: fails the step when `gh %s` fails", (GH_FAILS) => {
      openIssues(GENERAL_TITLE);
      expect(goLive({ GH_FAILS }).status).not.toBe(0);
      expect(stillOpen()).toHaveLength(1);
    });
  });

  it("has a title per commit and lists no commits", () => {
    expect(issueTitle(SHA)).toBe(TITLE);
    const body = issueBody({ failures: [], sha: SHA, repositoryUrl: "https://github.example/acme/app" });
    expect(body.match(/\/commit\//g)).toHaveLength(1);
  });
});

describe("the workflow files", () => {
  const workflows = readdirSync(join(ROOT, ".github/workflows"));

  it.each(workflows)("%s runs no rollback", (file) => {
    const text = readFileSync(join(ROOT, ".github/workflows", file), "utf8");
    expect(text).not.toMatch(/wrangler rollback|rollback-previous|SMOKE_ROLLBACK/);
  });

  it("gives issues: write only to the job that reports, which has no Cloudflare token", () => {
    expect([...ciJobs.keys()]).toEqual([
      "check",
      "e2e-proof",
      "e2e",
      "e2e-reused",
      "waver-target",
      "waver-repeat",
      "deploy",
      "report-live-failure",
    ]);
    const canWriteIssues = [...ciJobs].filter(([, job]) => /^\s*issues: write$/m.test(job)).map(([key]) => key);
    expect(canWriteIssues).toEqual(["report-live-failure"]);
    expect(ciWorkflow.match(/^\s*issues: write$/gm)).toHaveLength(1);
    expect(ciWorkflow).not.toContain("write-all");
    expect(reportJob).toContain("    permissions:\n      contents: read\n      issues: write\n    steps:");
    expect(reportJob).not.toMatch(/CLOUDFLARE|environment:|secrets\./);
  });

  it("reports only when the smoke test step found the live site broken", () => {
    expect(reportJob).toContain(
      "    if: failure() && needs.deploy.outputs.live_broken == 'true'\n    needs: [deploy]\n",
    );
    const deploy = ciJobs.get("deploy") ?? "";
    expect(deploy).toMatch(/\n {6}live_broken: \$\{\{ steps\.smoke\.outputs\.live_broken \}\}\n/);
    expect(deploy).toMatch(/\n {6}failures: \$\{\{ steps\.smoke\.outputs\.failures \}\}\n/);
    const steps = deploy.split(/\n {6}- /).slice(1);
    const smoke = steps.find((step) => step.startsWith("name: Smoke test the live site")) ?? "";
    expect(smoke).toContain("id: smoke\n");
    expect(smoke).toMatch(/HEALTH_OUTCOME: \$\{\{ steps\.health\.outcome \}\}/);
    expect(smoke).toContain("run: node scripts/live-walk.mjs walk");
    // Without `if:` it is skipped after a failed migration or deploy; only the health check may fail before it.
    expect(smoke).not.toMatch(/\bif:|TOKEN/);
    const tolerated = steps.filter((step) => step.includes("continue-on-error: true"));
    expect(tolerated.map((step) => step.split("\n")[0])).toEqual(["name: Wait for the new version to answer"]);
    expect(tolerated[0]).toContain("id: health\n");
  });
});

describe("the runbook", () => {
  it("describes deploy, walk, second try, urgent issue and fix forward, and keeps the manual rollback", () => {
    const docs = readFileSync(join(ROOT, "docs/operations.md"), "utf8");
    const section = docs.split("\n## ").find((part) => part.startsWith("After a deploy: the smoke test")) ?? "";
    for (const phrase of ["once more after 60 s", "Live site broken after deploy", "`urgent`", "deploy again"]) {
      expect(section, phrase).toContain(phrase);
    }
    expect(section).toContain("node scripts/rollback-previous.mjs --dry-run");
    expect(docs).toContain("npx wrangler rollback <version-id> --name hourly");
    expect(docs).not.toContain("SMOKE_ROLLBACK");
  });
});
