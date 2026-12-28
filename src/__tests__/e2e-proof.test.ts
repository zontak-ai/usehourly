import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findE2eProof } from "../../scripts/e2e-proof.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

/**
 * Whether ci.yml's browser suite runs or reuses an earlier result (scripts/e2e-proof.mjs): the decision against a fake
 * GitHub API, then the command as the workflow runs it, with a stub `gh` first in PATH.
 */
const REPO = "zontak-ai/usehourly";
const TREE = "a".repeat(40);
const OTHER_TREE = "b".repeat(40);
const ONE_MIB = 1024 * 1024;

const runUrl = (id: number) => `https://github.com/${REPO}/actions/runs/${id}`;

const greenRun = (id: number, tree = TREE) => ({
  id,
  html_url: runUrl(id),
  event: "push",
  status: "completed",
  conclusion: "success",
  head_repository: { full_name: REPO },
  head_commit: { tree_id: tree },
});

// The shard names as ci.yml gives them, so a changed job name or matrix there fails these tests.
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const e2eJob = ci.split(/\n {2}e2e:\n/)[1]?.split(/\n {2}deploy:\n/)[0] ?? "";
const shardNameTemplate = e2eJob.match(/^ {4}name: (.+)$/m)?.[1] ?? "";
const shards = (e2eJob.match(/^ {8}shard: \[(.+)\]$/m)?.[1] ?? "").split(", ");
const SHARD_NAMES = shards.map((shard) => shardNameTemplate.replace(/\$\{\{ matrix\.shard \}\}/, shard));

const job = (name: string, conclusion: string | null = "success", status = "completed") => ({
  name,
  status,
  conclusion,
});
const greenShards = () => [job("check"), ...SHARD_NAMES.map((name) => job(name))];
// GitHub lists a skipped matrix job once.
const skippedShards = () => [job("check"), job("e2e", "skipped")];

/** A fake GitHub API: one page of runs, and the jobs of each run by its id. */
const apiWith = (runs: unknown[], jobs: Record<number, unknown[]> = {}) => {
  return async (path: string) => {
    if (path.startsWith(`repos/${REPO}/actions/workflows/ci.yml/runs?`)) return { workflow_runs: runs };
    const id = Number(path.match(/\/actions\/runs\/(\d+)\/jobs\?/)?.[1]);
    if (!jobs[id]) throw new Error(`unexpected call: ${path}`);
    return { jobs: jobs[id] };
  };
};

const proofFrom = (readApi: (path: string) => Promise<unknown>) => findE2eProof({ tree: TREE, repo: REPO, readApi });

describe("the proof that the browser suite already passed on the same code", () => {
  it("is the green push run on the same tree whose 4 shards all passed", async () => {
    const runs = [greenRun(12, OTHER_TREE), greenRun(11)];
    expect(await proofFrom(apiWith(runs, { 11: greenShards() }))).toEqual({ id: 11, url: runUrl(11) });
  });

  it("#1215: is a run whose failed shard is green on attempt 2", async () => {
    // GitHub lists the newest attempt: a shard that was not run again has a new id and its old times.
    const secondAttempt = greenShards().map((shard, index) => ({
      ...shard,
      id: 900 + index,
      started_at: shard.name === "e2e 1/4" ? "2026-12-26T15:05:00Z" : "2026-12-26T14:51:30Z",
    }));
    const api = apiWith([{ ...greenRun(11), run_attempt: 2 }], { 11: secondAttempt });
    expect(await proofFrom(api)).toEqual({ id: 11, url: runUrl(11) });
  });

  it("is never a run that failed, was cancelled or has not finished", async () => {
    for (const state of [
      { conclusion: "failure" },
      { conclusion: "cancelled" },
      { status: "in_progress", conclusion: null },
    ]) {
      const api = apiWith([{ ...greenRun(11), ...state }], { 11: greenShards() });
      expect(await proofFrom(api), JSON.stringify(state)).toBeUndefined();
    }
  });

  it("needs exactly the shard jobs that ci.yml defines, each one green", async () => {
    expect(SHARD_NAMES).toEqual(["e2e 1/4", "e2e 2/4", "e2e 3/4", "e2e 4/4"]);
    for (const name of SHARD_NAMES) {
      const others = greenShards().filter((shard) => shard.name !== name);
      expect(await proofFrom(apiWith([greenRun(11)], { 11: others })), `${name} missing`).toBeUndefined();
      for (const conclusion of ["failure", "cancelled", "skipped"]) {
        const api = apiWith([greenRun(11)], { 11: [...others, job(name, conclusion)] });
        expect(await proofFrom(api), `${name} ${conclusion}`).toBeUndefined();
      }
    }
  });

  it("does not exist when every run has another tree or no commit, or there are no runs", async () => {
    const withoutCommit = { ...greenRun(13), head_commit: null };
    const api = apiWith([withoutCommit, greenRun(12, OTHER_TREE)], { 12: greenShards(), 13: greenShards() });
    expect(await proofFrom(api)).toBeUndefined();
    expect(await proofFrom(apiWith([]))).toBeUndefined();
  });

  it("is the older run that ran the shards, not the newer one that reused its result", async () => {
    const api = apiWith([greenRun(12), greenRun(11)], { 11: greenShards(), 12: skippedShards() });
    expect(await proofFrom(api)).toEqual({ id: 11, url: runUrl(11) });
    expect(await proofFrom(apiWith([greenRun(12)], { 12: skippedShards() }))).toBeUndefined();
  });

  it("is never a run from a fork or of a pull request, even when GitHub returns one", async () => {
    const fork = { full_name: "someone/usehourly" };
    for (const foreign of [
      { head_repository: fork },
      { head_repository: null },
      { event: "pull_request" },
      { event: "pull_request", head_repository: fork },
    ]) {
      const api = apiWith([{ ...greenRun(11), ...foreign }], { 11: greenShards() });
      expect(await proofFrom(api), JSON.stringify(foreign)).toBeUndefined();
    }
  });

  it("throws when a call fails or a response is malformed, naming the call", async () => {
    await expect(proofFrom(() => Promise.reject(new Error("HTTP 502")))).rejects.toThrow("HTTP 502");
    await expect(proofFrom(async () => ({ message: "Not Found" }))).rejects.toThrow(/ci\.yml\/runs.*"workflow_runs"/);
    await expect(proofFrom(apiWith([{ ...greenRun(11), head_commit: {} }]))).rejects.toThrow(
      /ci\.yml\/runs.*workflow_runs\[0\]/,
    );
    await expect(proofFrom(apiWith([greenRun(11)], { 11: [{ name: 1 }] }))).rejects.toThrow(
      /runs\/11\/jobs.*jobs\[0\]/,
    );
  });
});

describe("the command that job e2e-proof runs", () => {
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "e2e-proof-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const runCli = (stubLines: string[]) => {
    const stub = join(folder, "gh");
    writeFileSync(stub, ["#!/bin/sh", ...stubLines, ""].join("\n"));
    chmodSync(stub, 0o755);
    const output = join(folder, "output");
    writeFileSync(output, "");
    const result = spawnSync(process.execPath, ["scripts/e2e-proof.mjs"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${folder}${delimiter}${process.env.PATH}`,
        GITHUB_REPOSITORY: REPO,
        GITHUB_OUTPUT: output,
      },
    });
    return { status: result.status, stdout: result.stdout, output: readFileSync(output, "utf8") };
  };

  it("reuses a green run found in a page of runs larger than 1 MiB", () => {
    const tree = execFileSync("git", ["rev-parse", "HEAD^{tree}"], { encoding: "utf8" }).trim();
    const padding = "x".repeat(ONE_MIB / 50);
    const others = Array.from({ length: 99 }, (_, i) => ({ ...greenRun(100 + i, OTHER_TREE), padding }));
    const runsFile = join(folder, "runs.json");
    const jobsFile = join(folder, "jobs.json");
    writeFileSync(runsFile, JSON.stringify({ workflow_runs: [...others, greenRun(11, tree)] }));
    writeFileSync(jobsFile, JSON.stringify({ jobs: greenShards() }));
    expect(statSync(runsFile).size).toBeGreaterThan(ONE_MIB);

    const result = runCli([
      'case "$2" in',
      `  repos/${REPO}/actions/workflows/ci.yml/runs*) cat "${runsFile}" ;;`,
      `  repos/${REPO}/actions/runs/11/jobs*) cat "${jobsFile}" ;;`,
      '  *) echo "unexpected call: $*" >&2; exit 1 ;;',
      "esac",
    ]);

    expect(result.stdout).toContain(runUrl(11));
    expect(result).toMatchObject({ status: 0, output: "reuse=true\n" });
  });

  it("runs the suite with a one-line warning that names the cause when GitHub cannot be read", () => {
    const result = runCli(['echo "gh: Server Error (HTTP 502)" >&2', "exit 1"]);

    expect(result.stdout).toMatch(/^::warning::.*ci\.yml\/runs.*HTTP 502.*\n$/);
    expect(result).toMatchObject({ status: 0, output: "reuse=false\n" });
  });

  it("runs the suite with a warning when the response is not JSON", () => {
    const result = runCli(['echo "<html>"']);

    expect(result.stdout).toMatch(/^::warning::.*ci\.yml\/runs.*not JSON.*\n$/);
    expect(result).toMatchObject({ status: 0, output: "reuse=false\n" });
  });
});
