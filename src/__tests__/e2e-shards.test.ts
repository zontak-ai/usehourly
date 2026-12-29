import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { planShards } from "../../scripts/e2e-shards.mjs";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Which spec files each browser-test shard of ci.yml runs: the plan by measured time, its command line, and the real
// step of ci.yml against the installed Playwright (`--list` runs no test and starts no server).
const ROOT = join(__dirname, "../..");
const SCRIPT = join(ROOT, "scripts/e2e-shards.mjs");
const SHARDS = [1, 2, 3, 4];
const SERIAL_SPEC = "e2e/support-notice.spec.ts";

let folder = "";
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "e2e-shards-"));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const shardsCommand = (args: string[], cwd = ROOT) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8" });

/** The script of the browser-test step as written in ci.yml, for one shard. */
function browserTestStep(shard: number) {
  const ci = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
  const step = ci.split(/\n {6}- /).find((text) => text.startsWith("name: Browser tests")) ?? "";
  const block = step.split("\n        run: |\n")[1]?.match(/^(?: {10}.*\n?)+/)?.[0] ?? "";
  expect(block, "the browser-test step has a `run: |` block").not.toBe("");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
  return block.replace(/^ {10}/gm, "").replaceAll("${{ matrix.shard }}", String(shard));
}

describe("the browser-test step of ci.yml", () => {
  const LIST_TIMEOUT_MS = 180_000;
  // What would change the list: an existing site, the sweep, every spec on the phone, and a shard without `serial`.
  const UNSET = ["E2E_BASE_URL", "SWEEP", "E2E_FULL_PHONE", "E2E_SKIP_SERIAL"];

  /** The tests a script lists, as "[project] › file › title". The `shared-account` setup is left out: every shard has it. */
  function listedTests(script: string, env: Record<string, string> = {}) {
    const inherited = Object.entries(process.env).filter(([name]) => !UNSET.includes(name));
    const { status, stdout, stderr } = spawnSync("sh", ["-e", "-c", script], {
      cwd: ROOT,
      // Playwright keeps its compiled files in the temporary folder: use this test's own, not one shared on the machine.
      env: { NODE_ENV: "test", ...Object.fromEntries(inherited), TMPDIR: folder, ...env },
      encoding: "utf8",
    });
    expect(status, `${stdout}${stderr}`).toBe(0);
    return [...stdout.matchAll(/^\s*(\[(?:serial|desktop|phone)\] › .*)$/gm)].map(([, test]) => test);
  }

  it("lists every test of the full suite in exactly one of the four shards", { timeout: LIST_TIMEOUT_MS }, () => {
    const shards = SHARDS.map((shard) => {
      const script = browserTestStep(shard).replace(/^npx playwright test.*$/m, "$& --list --reporter=list");
      return listedTests(script, shard === 1 ? {} : { E2E_SKIP_SERIAL: "1" });
    });
    const full = listedTests("npx playwright test --list --reporter=list");

    for (const project of ["serial", "desktop", "phone"]) {
      expect(
        full.some((test) => test.startsWith(`[${project}]`)),
        project,
      ).toBe(true);
    }
    expect(shards.flat().sort()).toEqual(full.sort());
  });

  it("stops at a failed plan, before Playwright could run the whole suite", () => {
    // The temporary folder has no scripts/, so `node scripts/e2e-shards.mjs` fails; `npx` only records its call.
    writeFileSync(join(folder, "npx"), '#!/bin/sh\necho "playwright ran"\n', { mode: 0o755 });
    const { status, stdout } = spawnSync("sh", ["-e", "-c", browserTestStep(1)], {
      cwd: folder,
      env: { NODE_ENV: "test", PATH: `${folder}:${process.env.PATH}` },
      encoding: "utf8",
    });
    expect(status).not.toBe(0);
    expect(stdout).toBe("");
  });

  it("gives the shards about the same planned time with the committed timings", () => {
    const files = SHARDS.flatMap((shard) => shardsCommand([String(shard)]).stdout.split("\n")).filter(Boolean);
    const { seconds } = JSON.parse(readFileSync(join(ROOT, "e2e/shard-weights.json"), "utf8"));
    const planned = planShards({ files, seconds }).map((shard) => shard.seconds);

    expect(files.length).toBeGreaterThan(SHARDS.length);
    expect(Math.max(...planned)).toBeLessThanOrEqual(Math.min(...planned) * 1.15);
  });
});

describe("planShards", () => {
  const spec = (name: string) => `e2e/${name}.spec.ts`;

  it("puts the serial spec in shard 1, then each longest file into the shard with the least time", () => {
    const seconds = {
      [SERIAL_SPEC]: 5,
      [spec("a")]: 50,
      [spec("b")]: 40,
      [spec("c")]: 30,
      [spec("d")]: 30,
      [spec("e")]: 20,
      [spec("f")]: 10,
      [spec("g")]: 10,
    };
    const files = Object.keys(seconds);
    const plan = [
      { files: [SERIAL_SPEC, spec("d"), spec("f")], seconds: 45 },
      { files: [spec("a")], seconds: 50 },
      { files: [spec("b"), spec("g")], seconds: 50 },
      { files: [spec("c"), spec("e")], seconds: 50 },
    ];

    expect(planShards({ files, seconds })).toEqual(plan);
    expect(planShards({ files: [...files].reverse(), seconds })).toEqual(plan);
  });

  it("counts a file without a timing as an average file, and ignores a timing whose file is gone", () => {
    const seconds = { [SERIAL_SPEC]: 6, [spec("a")]: 30, [spec("b")]: 12, [spec("off")]: 0, [spec("gone")]: 1000 };
    const files = [SERIAL_SPEC, spec("a"), spec("b"), spec("new"), spec("off")];

    expect(planShards({ files, seconds })).toEqual([
      { files: [SERIAL_SPEC, spec("off")], seconds: 6 },
      { files: [spec("a")], seconds: 30 },
      // (6 + 30 + 12) / 3: neither the file with 0 seconds nor the one that is gone counts.
      { files: [spec("new")], seconds: 16 },
      { files: [spec("b")], seconds: 12 },
    ]);
  });

  it("refuses a plan that leaves a shard without a file", () => {
    const seconds = { [SERIAL_SPEC]: 6, [spec("a")]: 30 };
    expect(() => planShards({ files: Object.keys(seconds), seconds })).toThrow("shard 3 has no spec file");
  });
});

describe("node scripts/e2e-shards.mjs", () => {
  it.each([
    ["a shard that does not exist", ["5"], "got 5"],
    ["no shard number", [], "got none"],
  ])("refuses %s", (_case, args, problem) => {
    const { status, stdout, stderr } = shardsCommand(args);
    expect(status).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain(`the shard number must be 1 to 4, ${problem}`);
  });

  it.each([
    ["is not JSON", "{", "cannot read it as JSON"],
    ["has no seconds", "{}", 'the object "seconds" is missing'],
    ["has a negative time", '{"seconds":{"e2e/a.spec.ts":-1}}', 'seconds["e2e/a.spec.ts"] is not a number'],
    ["has a text as time", '{"seconds":{"e2e/a.spec.ts":"3"}}', 'seconds["e2e/a.spec.ts"] is not a number'],
  ])("refuses a weights file that %s", (_case, weights, problem) => {
    const project = mkdtempSync(join(folder, "project-"));
    mkdirSync(join(project, "e2e"));
    writeFileSync(join(project, "e2e/a.spec.ts"), "");
    writeFileSync(join(project, "e2e/shard-weights.json"), weights);

    const { status, stdout, stderr } = shardsCommand(["1"], project);
    expect(status).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain(`e2e/shard-weights.json: ${problem}`);
  });
});
