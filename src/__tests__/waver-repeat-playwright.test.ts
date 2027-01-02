import { describe, expect, it } from "vitest";

import { plainLine } from "../../scripts/playwright-report.mjs";
import { issueTitle, ROOT, SHA, setUpWaverFakes } from "./helpers/fake-waver";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// What scripts/waver-repeat.mjs asks of Playwright, run with the installed Playwright and without a browser.
const LONG_TIMEOUT_MS = 180_000;
const PLAYWRIGHT = "node_modules/.bin/playwright";
// What would change the projects or the tests that Playwright lists.
const UNSET = ["E2E_BASE_URL", "E2E_SKIP_SERIAL", "E2E_WORKERS", "E2E_FULL_PHONE", "SWEEP"];

const fakes = setUpWaverFakes();

describe("with the installed Playwright", () => {
  function playwright(cwd: string, args: string[]) {
    const inherited = Object.entries(process.env).filter(([name]) => !UNSET.includes(name));
    // Playwright keeps its compiled files in the temporary folder: use this test's own, not one shared on the machine.
    const env = { NODE_ENV: "test" as const, ...Object.fromEntries(inherited), CI: "1", TMPDIR: fakes.folder() };
    return spawnSync(join(ROOT, PLAYWRIGHT), args, { cwd, env, encoding: "utf8" });
  }

  /** The Playwright arguments that `check` gives for this issue title. */
  function checkArgs(title: string) {
    fakes.forgetCalls();
    fakes.waver("check", { WAVER_TITLES: JSON.stringify([title]) });
    return fakes.playwrightCalls()[0].slice(2);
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
    const project = join(fakes.folder(), "stand-in");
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
    const pwned = join(fakes.folder(), "pwned");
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
    const log = join(fakes.folder(), "runs.log");
    const spec = `import { appendFileSync } from "node:fs";
import { test } from "@playwright/test";
const note = (line) => appendFileSync(${JSON.stringify(log)}, line + "\\n");
const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
test.afterAll(async () => { await wait(); note("end"); });
test("the note", async () => { note("start"); await wait(); });
`;
    const project = standIn(spec, "support-notice.spec.ts");
    const title = issueTitle("the note", "support-notice.spec.ts");

    const env = { RUNNER_TEMP: fakes.folder(), WAVER_COUNT_TIMEOUT_MINUTES: "10" };
    const input = JSON.stringify({ title, sha: SHA, projects: ["serial"] });
    fakes.waver("count", { ...env, WAVER_COUNT_UNTIL: String(Math.floor(Date.now() / 1000) + 1200) }, input);
    const counted = fakes.playwrightCalls()[0].slice(2);
    for (const args of [counted, checkArgs(title)]) {
      rmSync(log, { force: true });
      const { status, stdout, stderr } = playwright(project, args);
      expect(status, `${stdout}${stderr}`).toBe(0);
      expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(Array(20).fill(["start", "end"]).flat());
    }
  });
});
