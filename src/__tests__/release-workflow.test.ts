import { describe, expect, it } from "vitest";

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The workflow itself only runs on GitHub; these pin the parts of it that keep a release safe, and the commands it
// calls in scripts/release.mjs.
const workflow = readFileSync(".github/workflows/release.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const steps = workflow.split(/\n {6}- /).slice(1);
const stepNamed = (name: string) => steps.find((step) => step.startsWith(`name: ${name}`)) ?? "";

const cli = (args: string[], input: string) =>
  execFileSync(process.execPath, ["scripts/release.mjs", ...args], { input, encoding: "utf8" });

describe("the release workflow", () => {
  it("starts from a green push CI run on next, with one hourly cron and no hour check", () => {
    expect(workflow).toMatch(/workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[next\]/);
    expect(workflow.match(/- cron: "[^"]+"/g)).toEqual(['- cron: "17 * * * *"']);
    expect(workflow).toContain(
      "if: github.event_name != 'workflow_run' || (github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'push')",
    );
    expect(workflow).not.toContain("TZ=America/New_York");
    expect(workflow).not.toContain("date +%H");
    expect(workflow).not.toContain("START_HOUR_ET");
    expect(stepNamed("Run once a day")).toBe("");
    expect(workflow.toLowerCase()).not.toContain("tiny");
  });

  it("runs one release at a time and never cancels the one that runs", () => {
    expect(workflow).toMatch(/concurrency:\n {2}group: release\n {2}cancel-in-progress: false/);
  });

  it("prints nothing to release and opens no PR when next equals main", () => {
    const plan = stepNamed("Decide what to release");
    expect(plan).toMatch(/if \[ "\$action" = "skip" \]; then\n\s+echo "nothing to release"\n\s+echo "STOP=1"/);
    for (const name of ["Write the release PR body", "Open the release PR", "Put the rollback version"]) {
      expect(stepNamed(name), name).toContain("env.STOP != '1'");
    }
  });

  it("saves a D1 Time Travel bookmark right before the merge, and holds the release without one", () => {
    const names = steps.map((step) => step.split("\n")[0]);
    const bookmarkName = "name: Save the D1 Time Travel bookmark before the migration";
    const at = names.indexOf(bookmarkName);
    expect(at).toBeGreaterThan(names.indexOf("name: Wait for the release PR's checks to be green"));
    expect(at).toBe(names.indexOf("name: Merge the release PR") - 1);
    const bookmark = stepNamed("Save the D1 Time Travel bookmark");
    expect(bookmark).toContain("env.STOP != '1' && env.DRY_RUN != 'true'");
    expect(bookmark).toContain('[ ! -s "$RUNNER_TEMP/migrations.txt" ]');
    expect(bookmark).toContain("wrangler d1 time-travel info");
    expect(bookmark).toContain("--bookmark=");
    expect(bookmark).toContain("ISSUE_TITLE=Release held: D1 Time Travel bookmark unknown");
  });

  it("makes ci.yml run on pushes to main and next, and deploy only from main", () => {
    expect(ci).toMatch(/push:\n {4}branches: \[main, next\]/);
    expect(ci).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main'");
  });

  it("has exactly the four job permissions", () => {
    const permissions = workflow
      .match(/ {4}permissions:\n((?: {6}.+\n)+)/)?.[1]
      .trim()
      .split(/\n\s*/);
    expect(permissions).toEqual(["contents: read", "issues: write", "pull-requests: write", "actions: read"]);
  });

  it("uses RELEASE_TOKEN only for the release PR and the sync, after the empty-token check, and never echoes a secret", () => {
    const uses = steps.filter((step) => step.includes("secrets.RELEASE_TOKEN")).map((step) => step.split("\n")[0]);
    expect(uses).toEqual([
      "name: Release token is set",
      "name: Open the release PR",
      "name: Merge the release PR",
      "name: Open the sync PR",
      "name: Fast-forward next to the sync commit",
    ]);
    const asGhToken = /GH_TOKEN: \$\{\{ secrets\.RELEASE_TOKEN \}\}/;
    expect(stepNamed("Open the release PR")).toMatch(asGhToken);
    expect(stepNamed("Merge the release PR")).toMatch(asGhToken);
    expect(workflow).not.toMatch(/echo[^\n]*secrets\./);
  });

  it("skips every writing step in a dry run", () => {
    expect(workflow).toMatch(
      /DRY_RUN: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.dry_run == true \}\}/,
    );
    for (const name of [
      "Write the release PR body",
      "Open the release PR",
      "Put the rollback version",
      "Save the D1 Time Travel bookmark",
      "Merge the release PR",
      "Read the merge commit",
      "Open the sync PR",
      "Fast-forward next to the sync commit",
      "Roll back to the recorded version",
      "Open the issue",
    ]) {
      expect(stepNamed(name), name).toContain("env.DRY_RUN != 'true'");
    }
  });

  it("judges changes and migrations by two-dot content diffs", () => {
    const plan = stepNamed("Decide what to release");
    expect(plan).toContain("git diff --quiet origin/main origin/next");
    expect(plan).toContain("git diff --name-status --diff-filter=A origin/main origin/next -- migrations/");
  });

  it("finds the deploy run by the merge commit, and rolls back only after a failed site or health check", () => {
    const find = stepNamed("Find the deploy run");
    expect(find).toContain('--commit "$MERGE_SHA"');
    expect(steps.filter((step) => step.includes("mergeCommit"))).toEqual([stepNamed("Read the merge commit")]);
    expect(find).toContain("RUN_APPEAR_TIMEOUT_MINUTES * 60");
    expect(find).toContain("ISSUE_TITLE=Release: deploy run not found");
    expect(find).not.toContain("wrangler rollback");
    const rollback = stepNamed("Roll back to the recorded version");
    expect(rollback).toContain("steps.live.outputs.healthy == 'false'");
    expect(rollback).toContain("ISSUE_TITLE=Release rolled back");
    expect(steps.filter((step) => step.includes("wrangler rollback"))).toEqual([rollback]);
    expect(steps.at(-1)).toContain("if: always() && env.ISSUE_TITLE != ''");
  });
});

describe("the release workflow's sync steps", () => {
  const names = steps.map((step) => step.split("\n")[0]);

  it("reads the merge commit and opens the sync PR between the merge and the deploy run", () => {
    const merge = names.indexOf("name: Merge the release PR");
    expect(names.slice(merge, merge + 4)).toEqual([
      "name: Merge the release PR",
      "name: Read the merge commit",
      "name: Open the sync PR",
      "name: Find the deploy run",
    ]);
  });

  it("fast-forwards next after the release is live, right before the final issue step", () => {
    const at = names.indexOf("name: Fast-forward next to the sync commit");
    expect(at).toBe(names.indexOf("name: Release is live") + 1);
    expect(at).toBe(names.length - 2);
  });

  it("allows 230 minutes, with 60 minutes for the sync PR's checks", () => {
    expect(workflow).toContain("timeout-minutes: 230");
    expect(workflow).toContain("SYNC_CHECKS_TIMEOUT_MINUTES: 60");
  });
});

describe("the commands the workflow calls", () => {
  it("lists added migrations from git's name-status lines", () => {
    expect(cli(["added-migrations"], "A\tmigrations/0042_x.sql\nM\tsrc/a.ts\n")).toBe("migrations/0042_x.sql\n");
  });

  it("answers the action and the checks verdict", () => {
    const input = JSON.stringify({ hasChanges: true, addedMigrations: [] });
    expect(cli(["action"], input)).toBe("release\n");
    expect(cli(["verdict"], "[]")).toBe("pending\n");
    expect(cli(["verdict"], JSON.stringify([{ status: "COMPLETED", conclusion: "SUCCESS" }]))).toBe("green\n");
  });

  it("writes the PR body and replaces its rollback line", () => {
    const body = cli(["body"], JSON.stringify({ files: ["src/a.ts"], commits: ["A"], rollbackVersion: "v-1" }));
    expect(body).toMatch(/Rollback version: v-1\n$/);
    expect(cli(["with-rollback", "v-2"], "Notes\nRollback version: v-1\n")).toBe("Notes\n\nRollback version: v-2\n");
  });
});
