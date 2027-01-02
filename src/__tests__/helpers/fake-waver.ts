// scripts/waver-repeat.mjs through its command line, with fake gh, git, sudo, npm and npx on the PATH of a temporary
// folder that each test gets new.
import { afterEach, beforeEach, expect, vi } from "vitest";

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ROOT = join(__dirname, "../../..");
const SCRIPT = join(ROOT, "scripts/waver-repeat.mjs");
export const SHA = "a".repeat(40);

export const issueTitle = (title: string, file = "x.spec.ts") => `Wavering test: ${file} › ${title}`;

/**
 * Waits until the process whose id `pidFile` holds has ended: gone, or a zombie (Z) that its new parent has not
 * collected yet. A killed process can need a moment for that. Without /proc it checks nothing.
 */
export async function expectEnded(pidFile: string) {
  if (!existsSync("/proc")) return;
  const stat = `/proc/${readFileSync(pidFile, "utf8")}/stat`;
  await vi.waitFor(() => expect(existsSync(stat) ? readFileSync(stat, "utf8") : ") Z ").toContain(") Z "));
}

/** What each fake does; all of them read plan.json. */
const FAKES: Record<string, string> = {
  gh: `const number = process.argv[3].split("/").pop();
     if (process.env.GH_ERROR) { console.error("gh: " + process.env.GH_ERROR); process.exit(1); }
     const title = plan.issues?.[number];
     if (!title) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
     console.log(JSON.stringify({ title }));`,
  // The worktree has a Playwright command line for the fake sudo. When it hangs, it has started a process that the
  // count can neither find nor end, as one of root: it works outside the worktree and ignores SIGTERM.
  git: `if (plan.gitStatus) process.exit(plan.gitStatus);
     fs.mkdirSync(args[3] + "/node_modules/playwright", { recursive: true });
     fs.writeFileSync(args[3] + "/wrangler.example.jsonc", "{}");
     fs.writeFileSync(args[3] + "/node_modules/playwright/cli.js", [
       'const options = { cwd: "/", stdio: "ignore" };',
       'const left = require("node:child_process").spawn("sh", ["-c", "trap \\\\"\\\\" TERM; exec sleep 60"], options);',
       'require("node:fs").writeFileSync(' + JSON.stringify(shared + "/left.pid") + ', String(left.pid));',
       'setTimeout(() => {}, 60000);',
     ].join("\\n"));`,
  // The system packages: nothing is run, except when they hang. Then the command of the call runs, without root.
  sudo: `if (plan.hangs !== "install-deps") process.exit(plan.fails === "sudo" ? 1 : 0);
     const run = require("node:child_process").spawnSync(args[1], args.slice(2), { stdio: "inherit" });
     if (run.signal) process.kill(process.pid, run.signal);
     else process.exit(run.status);`,
};

// npm and npx: \`playwright test\` writes the report of the plan, when it has one, and ends with its status.
const TOOL = `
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

/** Call at the top of a test file. */
export function setUpWaverFakes() {
  let folder = "";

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

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "waver-repeat-"));
    for (const [name, code] of Object.entries(FAKES)) fake(name, code);
    fake("npm", TOOL);
    fake("npx", TOOL);
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const calls = (): string[][] =>
    existsSync(join(folder, "calls.jsonl"))
      ? readFileSync(join(folder, "calls.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];

  return {
    folder: () => folder,
    calls,
    playwrightCalls: () => calls().filter(([name, , command]) => name === "npx" && command === "test"),
    forgetCalls: () => rmSync(join(folder, "calls.jsonl"), { force: true }),
    planned: (plan: object) => writeFileSync(join(folder, "plan.json"), JSON.stringify(plan)),
    waver: (command: string, env: Record<string, string> = {}, input = "") =>
      spawnSync(process.execPath, [SCRIPT, command], {
        cwd: folder,
        env: { NODE_ENV: "test", PATH: `${folder}:${process.env.PATH}`, HOME: folder, ...env },
        input,
        encoding: "utf8",
      }),
  };
}
