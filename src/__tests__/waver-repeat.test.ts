import { describe, expect, it } from "vitest";

import { waveringIssues } from "../../scripts/release.mjs";
import { issueTitle, setUpWaverFakes } from "./helpers/fake-waver";
import { checkRun, jobUrl, playwrightReport } from "./helpers/held-release";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The 20 runs of a wavering test (scripts/waver-repeat.mjs) through its command line, with fake commands.
// waver-repeat-playwright.test.ts runs what it asks of the installed Playwright.
const fakes = setUpWaverFakes();
const { calls, planned, playwrightCalls, waver } = fakes;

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

const PHONE_SKIPPED: Runs = { projectName: "phone", passed: 0, skipped: 20 };
const DESKTOP_SKIPPED: Runs = { passed: 0, skipped: 20 };

function target(body: string, env: Record<string, string> = {}) {
  const output = join(fakes.folder(), "output.txt");
  rmSync(output, { force: true });
  const result = waver("target", { PR_BODY: body, GITHUB_REPOSITORY: "acme/app", GITHUB_OUTPUT: output, ...env });
  return { ...result, output: existsSync(output) ? readFileSync(output, "utf8") : "" };
}

/** What `target` wrote for the test jobs of ci.yml. */
const written = (output: string): { title: string; screens: string[] }[] => {
  expect(output).toMatch(/^tests=.+\n$/);
  return JSON.parse(output.slice("tests=".length));
};

describe("target: the wavering tests of a pull request", () => {
  const WAVERING = issueTitle("y");

  it("writes the title of the wavering issue that the pull request closes", () => {
    planned({ issues: { 7: { title: WAVERING, body: null } } });
    const result = target("Fixes a wait.\n\nCloses #7");
    expect(result.status, result.stderr).toBe(0);
    expect(written(result.output)).toEqual([{ title: WAVERING, screens: [] }]);
    expect(calls()).toEqual([["gh", "api", "repos/acme/app/issues/7"]]);
  });

  it("writes every wavering issue, once", () => {
    planned({ issues: { 7: { title: WAVERING }, 8: { title: issueTitle("z") }, 9: { title: "Another issue" } } });
    const result = target("closes #7, CLOSES #8\nCloses #9\nCloses #7");
    expect(written(result.output).map(({ title }) => title)).toEqual([WAVERING, issueTitle("z")]);
  });

  it.each(["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved"])(
    "#1443: reads `%s` in either case, with and without a colon",
    (word) => {
      const titles = ["a", "b", "c", "d"].map((title) => issueTitle(title));
      planned({ issues: Object.fromEntries(titles.map((title, index) => [index + 1, { title }])) });
      const upper = word.toUpperCase();
      const result = target(`${word} #1\n${word}: #2\n${upper} #3\n${upper}: #4`);
      expect(result.status, result.stderr).toBe(0);
      expect(written(result.output).map(({ title }) => title)).toEqual(titles);
    },
  );

  it.each([
    ["closes another issue", "Closes #9"],
    ["only mentions the issue", "See #7"],
    ["has a word that only ends like a closing word", "prefixes #7"],
    ["has a closing word without a number", "Fixes a wait"],
    ["closes a number that is no issue", "Closes #404"],
    ["has no text", ""],
  ])("writes nothing when the pull request %s", (_case, body) => {
    planned({ issues: { 7: { title: WAVERING }, 9: { title: "Another issue" } } });
    const result = target(body);
    expect(result.status, result.stderr).toBe(0);
    expect(result.output).toBe("");
  });

  it.each(["Server Error (HTTP 502)", "API rate limit exceeded (HTTP 403)"])(
    "fails, writes no tests and names the issue when gh answers %s",
    (GH_ERROR) => {
      const result = target("Closes #7", { GH_ERROR });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("could not read issue #7 of acme/app");
      expect(result.output).toBe("");
    },
  );

  it("fails and names the issue when its body is not a text", () => {
    planned({ issues: { 7: { title: WAVERING, body: 5 } } });
    const result = target("Closes #7");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("issue #7 of acme/app has a body that is not a text");
    expect(result.output).toBe("");
  });
});

describe("check: 20 runs on the pull request", () => {
  const check = (tests: unknown = [{ title: issueTitle("y"), screens: [] }]) =>
    waver("check", { WAVER_TESTS: JSON.stringify(tests) });
  /** `check` for an issue that names these screens. */
  const checkNamed = (...screens: string[]) => check([{ title: issueTitle("y"), screens }]);
  const errorLine = (log: string) => log.split("\n").find((line) => line.startsWith("::error::")) ?? "";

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
    ["all runs were skipped", { report: report([DESKTOP_SKIPPED, PHONE_SKIPPED]) }, "Not 20 of 20"],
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
    planned({ report: report([{}, PHONE_SKIPPED]) });
    const result = check();
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("phone: the test was skipped there, and the issue does not name this screen");
  });

  it.each([
    ["skips the test", report([{}, PHONE_SKIPPED]), "the test was skipped there"],
    ["is not in the report", report(), "not in the report"],
  ])("#1443: fails and names a screen of the issue that %s", (_case, runs, reason) => {
    planned({ report: runs });
    const result = checkNamed("phone");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`phone: 0 of 20 passed (${reason})`);
    expect(errorLine(result.stdout)).toContain("phone");
    expect(errorLine(result.stdout)).not.toContain("desktop");
  });

  it.each([
    ["desktop", report([{}, PHONE_SKIPPED]), "phone"],
    ["phone", report([DESKTOP_SKIPPED, { projectName: "phone" }]), "desktop"],
  ])("passes when the issue names only %s, and logs the other screen as skipped", (named, runs, skipped) => {
    planned({ report: runs });
    const result = checkNamed(named);
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(`${skipped}: the test was skipped there`);
  });

  it.each([
    ["has a failed run", { projectName: "phone", passed: 19, failed: 1 }],
    ["has fewer than 20 runs", { projectName: "phone", passed: 19 }],
  ])("fails when a screen that the issue does not name %s", (_case, phone) => {
    planned({ report: report([{}, phone]) });
    const result = checkNamed("desktop");
    expect(result.status).toBe(1);
    expect(errorLine(result.stdout)).toContain("on phone");
  });

  it("checks both tests of a pull request that closes two wavering issues", () => {
    const passing = report();
    const failing = report([{ passed: 18, failed: 2 }], { title: "z", file: "z.spec.ts" });
    planned({ reports: { "e2e/x.spec.ts": passing, "e2e/z.spec.ts": failing } });
    const result = check([
      { title: issueTitle("y"), screens: [] },
      { title: issueTitle("z", "z.spec.ts"), screens: ["desktop"] },
    ]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("desktop: 20 of 20 passed");
    expect(result.stdout).toContain("desktop: 18 of 20 passed\n  Error: broke");
    expect(playwrightCalls()).toHaveLength(2);
  });

  const listOfOne = (entry: object) => ({ WAVER_TESTS: JSON.stringify([entry]) });

  it.each([
    ["missing", {}],
    ["empty", { WAVER_TESTS: "" }],
    ["not JSON", { WAVER_TESTS: "y" }],
    ["an empty list", { WAVER_TESTS: "[]" }],
    ["a list with an entry without a title", listOfOne({ screens: [] })],
    ["a list with an entry without screens", listOfOne({ title: issueTitle("y") })],
    ["a list with screens that are no texts", listOfOne({ title: issueTitle("y"), screens: [1] })],
    ["not a wavering title", listOfOne({ title: "Another issue", screens: [] })],
    ["a file outside e2e/", listOfOne({ title: issueTitle("y", "../x.spec.ts"), screens: [] })],
  ])("fails, and runs nothing, when WAVER_TESTS is %s", (_case, env) => {
    planned({ report: report() });
    expect(waver("check", env).status).not.toBe(0);
    expect(calls()).toEqual([]);
  });
});

describe("#1443: the screens that the issue names", () => {
  /** The issue that the release writes for a test that passed only at the retry on these screens. */
  function releaseIssue(title: string, screens: string[]) {
    const checks = [checkRun("e2e 1/4", { detailsUrl: jobUrl("101"), conclusion: "SUCCESS" })];
    const runs = screens.map((projectName) => ({ projectName, status: "flaky" as const }));
    const reports = { "101": playwrightReport({ title, file: "x.spec.ts", runs }) };
    const [issue] = waveringIssues({ sha: "a".repeat(40), firstChecks: checks, newestChecks: checks, reports });
    return { title: issue.title, body: issue.body };
  }

  function testsFor(issue: { title: string; body?: string | null }) {
    planned({ issues: { 7: issue } });
    const result = target("Closes #7");
    expect(result.status, result.stderr).toBe(0);
    return written(result.output);
  }

  it("go from the issue that the release writes, through target, into check", () => {
    const issue = releaseIssue("y", ["desktop", "phone"]);
    const tests = testsFor(issue);
    expect(tests).toEqual([{ title: issue.title, screens: ["desktop", "phone"] }]);

    planned({ report: report([{}, PHONE_SKIPPED]) });
    const result = waver("check", { WAVER_TESTS: JSON.stringify(tests) });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("phone: 0 of 20 passed (the test was skipped there)");
  });

  it("are not read from a title that ends like a screen", () => {
    const [test] = testsFor(releaseIssue("opens the menu (phone)", ["desktop"]));
    expect(test.screens).toEqual(["desktop"]);
  });

  it("are none when the test line of the issue was cut", () => {
    const issue = releaseIssue("a very long title ".repeat(15), ["phone"]);
    expect(issue.body).toContain("…`: `");
    expect(testsFor(issue)).toEqual([{ title: issue.title, screens: [] }]);
  });

  const LINES = [
    "- `e2e 1/4`: `x.spec.ts`, `y (desktop)`: `Error: y (phone)`",
    "- `e2e 1/4`: `x.spec.ts`, `z (phone)`: `Error: broke`",
    "- `e2e 1/4`: `z.spec.ts`, `y (phone)`: `Error: broke`",
  ];

  it.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])("come only from the test lines of this test and file, with %s line ends", (_case, lineEnd) => {
    const [test] = testsFor({ title: issueTitle("y"), body: LINES.join(lineEnd) });
    expect(test.screens).toEqual(["desktop"]);
  });
});
