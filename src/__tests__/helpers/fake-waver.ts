// scripts/waver-repeat.mjs through its command line, with fake gh and npx on the PATH of a temporary folder that each
// test gets new.
import { afterEach, beforeEach } from "vitest";

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ROOT = join(__dirname, "../../..");
const SCRIPT = join(ROOT, "scripts/waver-repeat.mjs");

export const issueTitle = (title: string, file = "x.spec.ts") => `Wavering test: ${file} › ${title}`;

/** What each fake does; all of them read plan.json. */
const FAKES: Record<string, string> = {
  // \`gh api\` answers with the title and body of an issue of the plan.
  gh: `const number = process.argv[3].split("/").pop();
     if (process.env.GH_ERROR) { console.error("gh: " + process.env.GH_ERROR); process.exit(1); }
     const issue = plan.issues?.[number];
     if (!issue) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
     console.log(JSON.stringify(issue));`,
  // \`npx playwright test\` writes the report of the plan, when it has one, and ends with its status.
  npx: `const report = plan.reports?.[args[2]] ?? plan.report;
     fs.mkdirSync("e2e/report", { recursive: true });
     if (report) fs.writeFileSync("e2e/report/results.json", report);
     process.exit(plan.status ?? 0);`,
};

/** Call at the top of a test file. */
export function setUpWaverFakes() {
  let folder = "";

  /** Puts a command written in Node on the PATH. It lists its call and reads what to do from plan.json. */
  function fake(name: string, code: string) {
    const head = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const shared = ${JSON.stringify(folder)};
fs.appendFileSync(shared + "/calls.jsonl", JSON.stringify([${JSON.stringify(name)}, ...args]) + "\\n");
const plan = fs.existsSync(shared + "/plan.json") ? JSON.parse(fs.readFileSync(shared + "/plan.json")) : {};
`;
    writeFileSync(join(folder, name), head + code, { mode: 0o755 });
  }

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "waver-repeat-"));
    for (const [name, code] of Object.entries(FAKES)) fake(name, code);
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
    waver: (command: string, env: Record<string, string> = {}) =>
      spawnSync(process.execPath, [SCRIPT, command], {
        cwd: folder,
        env: { NODE_ENV: "test", PATH: `${folder}:${process.env.PATH}`, HOME: folder, ...env },
        encoding: "utf8",
      }),
  };
}
