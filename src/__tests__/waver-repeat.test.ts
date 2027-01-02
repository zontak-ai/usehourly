import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { plainLine } from "../../scripts/playwright-report.mjs";
import { playwrightReport } from "./helpers/held-release";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The 20 runs of a wavering test (scripts/waver-repeat.mjs) through its command line, with fake gh, git, npm and npx.
// The last block uses the installed Playwright, without a browser.
const ROOT = join(__dirname, "../..");
const SCRIPT = join(ROOT, "scripts/waver-repeat.mjs");
const SHA = "a".repeat(40);
const LONG_TIMEOUT_MS = 180_000;

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "waver-repeat-"));
  fake(
    "gh",
    `const number = process.argv[3].split("/").pop();
     if (process.env.GH_ERROR) { console.error("gh: " + process.env.GH_ERROR); process.exit(1); }
     const title = plan.issues?.[number];
     if (!title) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
     console.log(JSON.stringify({ title }));`,
  );
  fake(
    "git",
    `if (plan.gitStatus) process.exit(plan.gitStatus);
     fs.mkdirSync(args[3]);
     fs.writeFileSync(args[3] + "/wrangler.example.jsonc", "{}");`,
  );
  // npm and npx: \`playwright test\` writes the report of the plan, when it has one, and ends with its status.
  const tool = `
     if (args[1] === "test") {
       const title = args[2];
       const report = plan.reports?.[title] ?? plan.report;
       fs.mkdirSync("e2e/report", { recursive: true });
       if (report) fs.writeFileSync("e2e/report/results.json", report);
       process.exit(plan.status ?? 0);
     }
     if (plan.hangs === call) {
       const options = { detached: true, stdio: "ignore" };
       const left = require("node:child_process").spawn("sleep", ["60"], options);
       fs.writeFileSync(shared + "/left.pid", String(left.pid));
       setTimeout(() => {}, 60000);
     } else process.exit(plan.fails === call ? 1 : 0);`;
  fake("npm", tool);
  fake("npx", tool);
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** Puts a command written in Node on the PATH. It lists its call and reads what to do from plan.json. */
function fake(name: string, code: string) {
  const head = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const shared = ${JSON.stringify(folder)};
const call = [${JSON.stringify(name)}, ...args].join(" ");
fs.appendFileSync(shared + "/calls.jsonl", JSON.stringify([${JSON.stringify(name)}, ...args]) + "\\n");
const plan = fs.existsSync(shared + "/plan.json") ? JSON.parse(fs.readFileSync(shared + "/plan.json")) : {};
`;
  writeFileSync(join(folder, name), head + code, { mode: 0o755 });
}

const planned = (plan: object) => writeFileSync(join(folder, "plan.json"), JSON.stringify(plan));

const calls = (): string[][] =>
  existsSync(join(folder, "calls.jsonl"))
    ? readFileSync(join(folder, "calls.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
const playwrightCalls = () => calls().filter(([name, , command]) => name === "npx" && command === "test");

function waver(command: string, env: Record<string, string> = {}, input = "") {
  return spawnSync(process.execPath, [SCRIPT, command], {
    cwd: folder,
    env: { NODE_ENV: "test", PATH: `${folder}:${process.env.PATH}`, HOME: folder, ...env },
    input,
    encoding: "utf8",
  });
}

const issueTitle = (title: string, file = "x.spec.ts") => `Wavering test: ${file} › ${title}`;

interface Runs {
  title?: string;
  file?: string;
  projectName?: string;
  passed?: number;
  failed?: number;
  skipped?: number;
}
const runsOfOne = ({ projectName = "desktop", passed = 20, failed = 0, skipped = 0 }: Runs) => [
  ...Array.from({ length: passed }, () => ({ projectName, status: "expected" as const })),
  ...Array.from({ length: failed }, () => ({ projectName, status: "unexpected" as const, message: "Error: broke" })),
  ...Array.from({ length: skipped }, () => ({ projectName, status: "skipped" as const })),
];
/** A report with one test and its runs on each of the screens. */
const report = (screens: Runs[] = [{}], { title = "y", file = "x.spec.ts" }: Runs = {}) =>
  playwrightReport({ title, file, runs: screens.flatMap(runsOfOne) });

describe("target: the wavering tests of a pull request", () => {
  function target(body: string, env: Record<string, string> = {}) {
    const output = join(folder, "output.txt");
    const result = waver("target", {
      PR_BODY: body,
      GITHUB_REPOSITORY: "acme/app",
      GITHUB_OUTPUT: output,
      ...env,
    });
    return { ...result, output: existsSync(output) ? readFileSync(output, "utf8") : "" };
  }
  const WAVERING = issueTitle("y");

  it("writes the title of the wavering issue that the pull request closes", () => {
    planned({ issues: { 7: WAVERING } });
    const result = target("Fixes a wait.\n\nCloses #7");
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toBe(`titles=${JSON.stringify([WAVERING])}\n`);
    expect(calls()).toEqual([["gh", "api", "repos/acme/app/issues/7"]]);
  });

  it("writes every wavering issue, once, in any letter case", () => {
    planned({ issues: { 7: WAVERING, 8: issueTitle("z"), 9: "Another issue" } });
    const result = target("closes #7, CLOSES #8\nCloses #9\nCloses #7");
    expect(result.output).toBe(`titles=${JSON.stringify([WAVERING, issueTitle("z")])}\n`);
  });

  it.each([
    ["closes another issue", "Closes #9"],
    ["closes nothing", "See #7"],
    ["closes a number that is no issue", "Closes #404"],
    ["has no text", ""],
  ])("writes nothing when the pull request %s", (_case, body) => {
    planned({ issues: { 7: WAVERING, 9: "Another issue" } });
    const result = target(body);
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toBe("");
  });

  it.each(["Server Error (HTTP 502)", "API rate limit exceeded (HTTP 403)"])(
    "fails, writes no titles and names the issue when gh answers %s",
    (GH_ERROR) => {
      const result = target("Closes #7", { GH_ERROR });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("could not read issue #7 of acme/app");
      expect(result.output).toBe("");
    },
  );
});

describe("check: 20 runs on the pull request", () => {
  const check = (titles: unknown = [issueTitle("y")]) => waver("check", { WAVER_TITLES: JSON.stringify(titles) });

  it("runs the test 20 times on every screen without retries, and passes with 20 of 20", () => {
    planned({ report: report([{}, { projectName: "phone" }]) });
    const result = check();
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("desktop: 20 of 20 passed");
    expect(result.stdout).toContain("phone: 20 of 20 passed");
    const [[, ...args], ...rest] = playwrightCalls();
    expect(rest).toEqual([]);
    expect(args).toEqual([
      "playwright",
      "test",
      "e2e/x.spec.ts",
      "-g",
      expect.stringContaining("y"),
      "--repeat-each=20",
      "--retries=0",
    ]);
  });

  it.each([
    ["one run failed", { report: report([{ passed: 19, failed: 1 }]), status: 1 }, "desktop: 19 of 20 passed"],
    ["the test was not found", { report: playwrightReport({ outsideError: "No tests found" }), status: 1 }, "No tests"],
    ["all runs were skipped", { report: report([{ passed: 0, skipped: 20 }]) }, "Not 20 of 20"],
    ["fewer than 20 runs ended", { report: report([{ passed: 19 }]) }, "desktop: 19 of 20 passed"],
    ["Playwright ended badly", { report: report(), status: 1 }, "ended with status 1"],
    ["Playwright wrote no report", { status: 1 }, "ENOENT"],
  ])("fails when %s", (_case, plan, said) => {
    planned(plan);
    const result = check();
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(said);
  });

  it("never counts a report that was there before", () => {
    mkdirSync(join(folder, "e2e/report"), { recursive: true });
    writeFileSync(join(folder, "e2e/report/results.json"), report());
    planned({});
    expect(check().status).toBe(1);
  });

  it("passes when a screen always skips the test and another has 20 of 20", () => {
    planned({ report: report([{}, { projectName: "phone", passed: 0, skipped: 20 }]) });
    expect(check().status).toBe(0);
  });

  it("checks both tests of a pull request that closes two wavering issues", () => {
    const passing = report();
    const failing = report([{ passed: 18, failed: 2 }], { title: "z", file: "z.spec.ts" });
    planned({ reports: { "e2e/x.spec.ts": passing, "e2e/z.spec.ts": failing } });
    const result = check([issueTitle("y"), issueTitle("z", "z.spec.ts")]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("desktop: 20 of 20 passed");
    expect(result.stdout).toContain("desktop: 18 of 20 passed\n  Error: broke");
    expect(playwrightCalls()).toHaveLength(2);
  });

  it.each([
    ["missing", {}],
    ["empty", { WAVER_TITLES: "" }],
    ["not JSON", { WAVER_TITLES: "y" }],
    ["an empty list", { WAVER_TITLES: "[]" }],
    ["not a list of titles", { WAVER_TITLES: "[1]" }],
    ["not a wavering title", { WAVER_TITLES: '["Another issue"]' }],
    ["a file outside e2e/", { WAVER_TITLES: JSON.stringify([issueTitle("y", "../x.spec.ts")]) }],
  ])("fails, and runs nothing, when WAVER_TITLES is %s", (_case, env) => {
    planned({ report: report() });
    expect(waver("check", env).status).not.toBe(0);
    expect(calls()).toEqual([]);
  });
});

describe("count: 20 runs for a new issue", () => {
  const until = (seconds: number) => String(Math.floor(Date.now() / 1000) + seconds);
  function count(env: Record<string, string> = {}, entry: object = {}) {
    const input = JSON.stringify({ title: issueTitle("y"), sha: SHA, projects: ["desktop"], ...entry });
    return waver(
      "count",
      { RUNNER_TEMP: folder, WAVER_COUNT_TIMEOUT_MINUTES: "10", WAVER_COUNT_UNTIL: until(1200), ...env },
      input,
    );
  }
  const notCounted = (reason: string) => `- \`desktop\`: not counted: ${reason}`;

  it.each([
    ["the worktree cannot be made", { gitStatus: 128 }, "git worktree add failed with status 128"],
    ["npm ci fails", { fails: "npm ci" }, "npm ci failed with status 1"],
    [
      "the browser install fails",
      { fails: "npx playwright install --with-deps chromium" },
      "the browser install failed with status 1",
    ],
    ["Playwright cannot start", { status: 1 }, "Playwright ended with status 1 and wrote no report"],
    [
      "the app's server does not start",
      { status: 1, report: playwrightReport({ outsideError: "Error: Process from config.webServer was not able" }) },
      "Error: Process from config.webServer was not able",
    ],
    [
      "Playwright reaches its time limit",
      { status: 1, report: playwrightReport({ outsideError: "Timed out waiting 600s for the entire test run" }) },
      "Timed out waiting 600s for the entire test run",
    ],
    ["fewer than 20 runs ended", { report: report([{ passed: 7 }]) }, "only 7 of 20 runs ended"],
    ["Playwright ends badly without a failed run", { status: 1, report: report() }, "but no run failed"],
    ["the report cannot be read", { report: "<html>" }, "not valid JSON"],
  ])("says `not counted` when %s, and ends well", (_case, plan, reason) => {
    planned(plan);
    const result = count();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("- `desktop`: not counted: ");
    expect(result.stdout).toContain(reason);
    expect(result.stdout).not.toContain("0 failed");
  });

  it("starts nothing when the time of the release run is used up", () => {
    const result = count({ WAVER_COUNT_UNTIL: until(-10) });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(notCounted("the time that this release run has for counting is used up"));
    expect(calls()).toEqual([]);
  });

  it("gives Playwright no more than the time that is left", () => {
    planned({ report: report() });
    expect(count({ WAVER_COUNT_UNTIL: until(100) }).stdout).toContain("- `desktop`: 20 runs, 0 failed");
    const limit = Number(playwrightCalls()[0].at(-1)?.replace("--global-timeout=", ""));
    expect(limit).toBeGreaterThan(0);
    expect(limit).toBeLessThanOrEqual(100_000);
  });

  it("stops a set-up command at the time limit, and everything that it started", () => {
    planned({ hangs: "npm ci" });
    const result = count({ WAVER_COUNT_UNTIL: until(3) });
    expect(result.stdout).toContain(notCounted("npm ci passed its time limit"));
    if (!existsSync("/proc")) return;
    const stat = `/proc/${readFileSync(join(folder, "left.pid"), "utf8")}/stat`;
    // Killed: gone, or a zombie (Z) that its new parent has not collected yet.
    expect(existsSync(stat) ? readFileSync(stat, "utf8") : ") Z ").toContain(") Z ");
  });

  it("sets the worktree up once for two tests of one commit, and again after a set-up that failed", () => {
    planned({ fails: "npm ci" });
    count();
    planned({ report: report() });
    count();
    count();
    const made = calls().map((call) => call.slice(0, 2).join(" "));
    expect(made.filter((call) => call === "git worktree")).toHaveLength(1);
    expect(made.filter((call) => call === "npm ci")).toHaveLength(2);
    expect(playwrightCalls()).toHaveLength(2);
    expect(readFileSync(join(folder, `waver-${SHA}`, ".dev.vars"), "utf8")).toContain("AUTH_SECRET=");
  });

  it.each([
    ["sha", { sha: "next" }],
    ["projects", { projects: [] }],
  ])("refuses an entry with a wrong %s", (field, entry) => {
    const result = count({}, entry);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`count: "${field}" on stdin`);
    expect(calls()).toEqual([]);
  });
});

describe("with the installed Playwright", () => {
  const PLAYWRIGHT = "node_modules/.bin/playwright";
  // What would change the projects or the tests that Playwright lists.
  const UNSET = ["E2E_BASE_URL", "E2E_SKIP_SERIAL", "E2E_WORKERS", "E2E_FULL_PHONE", "SWEEP"];
  function playwright(cwd: string, args: string[]) {
    const inherited = Object.entries(process.env).filter(([name]) => !UNSET.includes(name));
    // Playwright keeps its compiled files in the temporary folder: use this test's own, not one shared on the machine.
    const env = { NODE_ENV: "test" as const, ...Object.fromEntries(inherited), CI: "1", TMPDIR: folder };
    return spawnSync(join(ROOT, PLAYWRIGHT), args, { cwd, env, encoding: "utf8" });
  }

  /** The Playwright arguments that `check` gives for this issue title. */
  function checkArgs(title: string) {
    rmSync(join(folder, "calls.jsonl"), { force: true });
    waver("check", { WAVER_TITLES: JSON.stringify([title]) });
    return playwrightCalls()[0].slice(2);
  }

  it("finds the real test of a title with brackets", { timeout: LONG_TIMEOUT_MS }, () => {
    const title = "Stop on another day gives the title back (#1324)";
    const args = checkArgs(issueTitle(title, "timer-panel.spec.ts")).slice(0, 4);
    const { stdout, stderr } = playwright(ROOT, [...args, "--list", "--reporter=list"]);
    expect(stdout, stderr).toContain(`› timer-panel.spec.ts:`);
    expect(stdout).toContain(`› ${title}`);
  });

  /** A project of its own beside the real one: its config without servers, and one spec that opens no page. */
  function standIn(spec: string, file: string) {
    const project = join(folder, "stand-in");
    mkdirSync(join(project, "e2e"), { recursive: true });
    symlinkSync(join(ROOT, "node_modules"), join(project, "node_modules"));
    writeFileSync(
      join(project, "playwright.config.ts"),
      `import config from ${JSON.stringify(join(ROOT, "playwright.config"))};
export default { ...config, webServer: undefined, globalSetup: undefined, globalTeardown: undefined };\n`,
    );
    writeFileSync(join(project, "e2e", file), spec);
    return project;
  }

  it("finds a title that plainLine changed, that one only, and runs nothing of it", {
    timeout: LONG_TIMEOUT_MS,
  }, () => {
    const pwned = join(folder, "pwned");
    const titles = [
      "shows `code` in a row",
      "opens /dashboard/month?day=2026-01-02 at once",
      `keeps ${"a very long title ".repeat(15)}to the end`,
      `$(touch ${pwned}) "quoted" 'single' \`touch ${pwned}\``,
      "saves",
    ];
    const tests = [...titles, "saves twice"].map((title) => `test(${JSON.stringify(title)}, () => {});`);
    const project = standIn(`import { test } from "@playwright/test";\n${tests.join("\n")}\n`, "x.spec.ts");

    for (const title of titles) {
      const args = checkArgs(issueTitle(plainLine(title))).slice(0, 4);
      const { stdout, stderr } = playwright(project, [...args, "--project=desktop", "--list", "--reporter=list"]);
      const listed = [...stdout.matchAll(/^\s*\[desktop\] › x\.spec\.ts:\d+:\d+ › (.*)$/gm)].map(([, name]) => name);
      expect(listed, `${stdout}${stderr}`).toEqual([title]);
    }
    expect(existsSync(pwned)).toBe(false);
  });

  it("never runs two repeats of the serial spec side by side", { timeout: LONG_TIMEOUT_MS }, () => {
    const log = join(folder, "runs.log");
    const spec = `import { appendFileSync } from "node:fs";
import { test } from "@playwright/test";
const note = (line) => appendFileSync(${JSON.stringify(log)}, line + "\\n");
const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
test.afterAll(async () => { await wait(); note("end"); });
test("the note", async () => { note("start"); await wait(); });
`;
    const project = standIn(spec, "support-notice.spec.ts");
    const title = issueTitle("the note", "support-notice.spec.ts");

    const env = { RUNNER_TEMP: folder, WAVER_COUNT_TIMEOUT_MINUTES: "10" };
    const input = JSON.stringify({ title, sha: SHA, projects: ["serial"] });
    waver("count", { ...env, WAVER_COUNT_UNTIL: String(Math.floor(Date.now() / 1000) + 1200) }, input);
    const counted = playwrightCalls()[0].slice(2);
    for (const args of [counted, checkArgs(title)]) {
      rmSync(log, { force: true });
      const { status, stdout, stderr } = playwright(project, args);
      expect(status, `${stdout}${stderr}`).toBe(0);
      expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(Array(20).fill(["start", "end"]).flat());
    }
  });
});
