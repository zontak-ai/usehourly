import { describe, expect, it } from "vitest";

import { issueTitle, ROOT, SHA, setUpWaverFakes } from "./helpers/fake-waver";
import { playwrightReport } from "./helpers/held-release";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The 20 runs of a wavering test (scripts/waver-repeat.mjs) through its command line, with fake commands.
// waver-repeat-playwright.test.ts runs what it asks of the installed Playwright.
const fakes = setUpWaverFakes();
const { calls, planned, playwrightCalls, waver } = fakes;

/** Killed: gone, or a zombie (Z) that its new parent has not collected yet. */
function expectEnded(pidFile: string) {
  if (!existsSync("/proc")) return;
  const stat = `/proc/${readFileSync(join(fakes.folder(), pidFile), "utf8")}/stat`;
  expect(existsSync(stat) ? readFileSync(stat, "utf8") : ") Z ").toContain(") Z ");
}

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
    const output = join(fakes.folder(), "output.txt");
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
    mkdirSync(join(fakes.folder(), "e2e/report"), { recursive: true });
    writeFileSync(join(fakes.folder(), "e2e/report/results.json"), report());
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
      { RUNNER_TEMP: fakes.folder(), WAVER_COUNT_TIMEOUT_MINUTES: "10", WAVER_COUNT_UNTIL: until(1200), ...env },
      input,
    );
  }
  const notCounted = (reason: string) => `- \`desktop\`: not counted: ${reason}`;

  it.each([
    ["the worktree cannot be made", { gitStatus: 128 }, "git worktree add failed with status 128"],
    ["npm ci fails", { fails: "npm ci" }, "npm ci failed with status 1"],
    [
      "the system packages cannot be installed",
      { fails: "sudo" },
      "system packages of the browser failed with status 1",
    ],
    [
      "the browser install fails",
      { fails: "npx playwright install chromium" },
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
    expectEnded("left.pid");
  });

  it("installs the system packages under a limit of root, which also ends what the count cannot", {
    timeout: 30_000,
  }, () => {
    planned({ hangs: "install-deps" });
    const result = count({ WAVER_COUNT_UNTIL: until(5) });
    expect(result.stdout).toContain(notCounted("the system packages of the browser passed its time limit"));
    const [sudo] = calls().filter(([name]) => name === "sudo");
    const seconds = Number(sudo[4]);
    const limiter = join(ROOT, "scripts/counted-command.mjs");
    const cli = join(fakes.folder(), `waver-${SHA}`, "node_modules/playwright/cli.js");
    const limited = [process.execPath, limiter, String(seconds), process.execPath, cli];
    expect(sudo).toEqual(["sudo", "-n", ...limited, "install-deps", "chromium"]);
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(5);
    expect(calls().filter(([name]) => name === "npx")).toEqual([]);
    expectEnded("left.pid");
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
    expect(readFileSync(join(fakes.folder(), `waver-${SHA}`, ".dev.vars"), "utf8")).toContain("AUTH_SECRET=");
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
