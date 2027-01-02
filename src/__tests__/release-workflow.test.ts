import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { RELEASE_ISSUE_TITLES } from "../../scripts/release.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The workflow itself only runs on GitHub; these pin the parts of it that keep a release safe, and the commands it
// calls in scripts/release.mjs.
const workflow = readFileSync(".github/workflows/release.yml", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const steps = workflow.split(/\n {6}- /).slice(1);
const stepNamed = (name: string) => steps.find((step) => step.startsWith(`name: ${name}`)) ?? "";
const jobs = ci.split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/);
const jobNamed = (name: string) => jobs.find((job) => job.startsWith(`  ${name}:\n`)) ?? "";

const cli = (args: string[], input: string) =>
  execFileSync(process.execPath, ["scripts/release.mjs", ...args], { input, encoding: "utf8" });

describe("the release workflow", () => {
  const jobLevel = (name: string, key: string) =>
    jobNamed(name).match(new RegExp(`^ {4}${key}: (.+)$`, "m"))?.[1] ?? "";

  it("starts from a green or failed push CI run on next, with one hourly cron and no hour check", () => {
    expect(workflow).toMatch(/workflow_run:\n {4}workflows: \[CI\]\n {4}types: \[completed\]\n {4}branches: \[next\]/);
    expect(workflow.match(/- cron: "[^"]+"/g)).toEqual(['- cron: "17 * * * *"']);
    // Of workflow_run, only a push run that ended `success` or `failure`: the whole line is pinned.
    expect(workflow).toContain(
      "\n    if: github.event_name != 'workflow_run' || (github.event.workflow_run.event == 'push' && (github.event.workflow_run.conclusion == 'success' || github.event.workflow_run.conclusion == 'failure'))\n",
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
    for (const name of ["Write the release PR body", "Open the release PR"]) {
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

  it("makes ci.yml always run check, skip e2e only on a reused result, and deploy only when both are settled", () => {
    expect(jobNamed("check")).toContain("run: npm run ci");
    expect(jobNamed("check")).not.toMatch(/^ {4}(needs|if):/m);

    expect(jobLevel("e2e", "needs")).toBe("e2e-proof");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
    expect(jobLevel("e2e", "if")).toBe("${{ !cancelled() && needs.e2e-proof.outputs.reuse != 'true' }}");

    expect(jobLevel("deploy", "needs")).toBe("[check, e2e-proof, e2e]");
    expect(jobLevel("deploy", "if")).toBe(
      "github.event_name == 'push' && github.ref == 'refs/heads/main' && !cancelled() && needs.check.result == 'success' && (needs.e2e.result == 'success' || (needs.e2e.result == 'skipped' && needs.e2e-proof.result == 'success' && needs.e2e-proof.outputs.reuse == 'true'))",
    );

    const proof = jobNamed("e2e-proof");
    expect(proof).toMatch(/\n {4}permissions:\n {6}contents: read\n {6}actions: read\n {4}\S/);
    expect(proof).toMatch(/\n {6}reuse: \$\{\{ steps\.proof\.outputs\.reuse \}\}\n/);
    expect(proof).toMatch(/id: proof\n[\s\S]*run: node scripts\/e2e-proof\.mjs/);
  });

  it("#1051: reports the four required e2e checks on a pull request that reuses the browser suite, never on a push", () => {
    const shards = (name: string) => jobNamed(name).match(/^ {8}shard: (.+)$/m)?.[1];
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
    expect(jobLevel("e2e-reused", "name")).toBe("e2e ${{ matrix.shard }}/4");
    expect(jobLevel("e2e-reused", "name")).toBe(jobLevel("e2e", "name"));
    expect(shards("e2e-reused")).toBe("[1, 2, 3, 4]");
    expect(shards("e2e-reused")).toBe(shards("e2e"));

    expect(jobLevel("e2e-reused", "needs")).toBe("e2e-proof");
    expect(jobLevel("e2e-reused", "if")).toBe(
      "github.event_name == 'pull_request' && needs.e2e-proof.outputs.reuse == 'true'",
    );

    const reusedSteps = jobNamed("e2e-reused")
      .split(/\n {6}- /)
      .slice(1);
    expect(reusedSteps).toHaveLength(1);
    expect(reusedSteps[0]).toMatch(/^run: echo "/);
    expect(jobNamed("e2e-reused")).not.toMatch(/uses:|container:/);
  });

  it("#1443: reads the wavering test of a pull request, and never skips its 20 runs after a failed lookup", () => {
    expect(jobLevel("waver-target", "if")).toBe("github.event_name == 'pull_request' && vars.WAVER_REPEAT != 'off'");
    expect(jobLevel("waver-repeat", "needs")).toBe("waver-target");
    expect(jobLevel("waver-repeat", "if")).toBe(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
      "${{ !cancelled() && needs.waver-target.result != 'skipped' && (needs.waver-target.result != 'success' || needs.waver-target.outputs.titles != '') }}",
    );
    // The check that the issue of a wavering test names is the job's own name.
    expect(jobLevel("waver-repeat", "name")).toBe("");

    const permissions = (name: string) => jobNamed(name).match(/\n {4}permissions:\n((?: {6}.+\n)+)/)?.[1];
    expect(permissions("waver-target")).toBe("      contents: read\n      issues: read\n");
    expect(permissions("waver-repeat")).toBe("      contents: read\n");
    expect(jobNamed("waver-target").match(/secrets\.|github\.token/g)).toEqual(["github.token"]);
    expect(jobNamed("waver-repeat")).not.toMatch(/secrets\.|github\.token|GH_TOKEN/);

    const [first, checkout] = jobNamed("waver-repeat")
      .split(/\n {6}- /)
      .slice(1);
    expect(first).toMatch(/^name: The wavering test could be looked up\n/);
    expect(first).toContain("\n        if: needs.waver-target.result != 'success'\n");
    expect(checkout).toMatch(/^uses: actions\/checkout@/);
    const script = (first.split("\n        run: |\n")[1] ?? "").replace(/^ {10}/gm, "");
    const { status, stdout } = spawnSync("bash", ["-e", "-c", script], { encoding: "utf8" });
    expect(status).toBe(1);
    expect(stdout).toContain("job waver-target");
    expect(stdout).toContain("ran 0 times");
  });

  it("has exactly the four job permissions", () => {
    const permissions = workflow
      .match(/ {4}permissions:\n((?: {6}.+\n)+)/)?.[1]
      .trim()
      .split(/\n\s*/);
    expect(permissions).toEqual(["contents: read", "issues: write", "pull-requests: write", "actions: write"]);
  });

  it("uses RELEASE_TOKEN only for the release PR and the sync, after the empty-token check, and never echoes a secret", () => {
    const uses = steps.filter((step) => step.includes("secrets.RELEASE_TOKEN")).map((step) => step.split("\n")[0]);
    expect(uses).toEqual([
      "name: Release token is set",
      "name: Open the release PR",
      "name: Merge the release PR",
      "name: Open the sync PR",
      "name: Merge the sync PR into next",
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
      "Collect the wavering tests that need an issue",
      "Count the wavering tests",
      "Open the issues of wavering tests",
      "Write the release PR body",
      "Open the release PR",
      "Open or update the issue of the held release",
      "Save the D1 Time Travel bookmark",
      "Merge the release PR",
      "Read the merge commit",
      "Open the sync PR",
      "Merge the sync PR into next",
      "Report a failed live check",
      "Release is live",
      "Check out again for the issue",
      "Describe an unplanned failure",
      "Open the issue",
    ]) {
      expect(stepNamed(name), name).toContain("env.DRY_RUN != 'true'");
    }
  });

  it("#1443: counts the wavering tests in the one step that runs code of next, which has no token", () => {
    const counting = steps.filter((step) => step.includes("waver-repeat.mjs"));
    expect(counting).toEqual([stepNamed("Count the wavering tests")]);
    expect(counting[0]).toContain("\n        env:\n          GH_TOKEN: ''\n        run: |\n");
    // Without the comment of the step that follows it.
    const code = counting[0].replace(/^\s*#.*$/gm, "");
    expect(code).not.toMatch(/secrets\.|github\.token|\bgh |release-issue/);
  });

  it("judges changes and migrations by two-dot content diffs", () => {
    const plan = stepNamed("Decide what to release");
    expect(plan).toContain("git diff --quiet origin/main origin/next");
    expect(plan).toContain("git diff --name-status --diff-filter=A origin/main origin/next -- migrations/");
  });

  it("finds the deploy run by the merge commit, and never mentions or runs a rollback", () => {
    const find = stepNamed("Find the deploy run");
    expect(find).toContain('--commit "$MERGE_SHA"');
    expect(steps.filter((step) => step.includes("mergeCommit"))).toEqual([stepNamed("Read the merge commit")]);
    expect(find).toContain("RUN_APPEAR_TIMEOUT_MINUTES * 60");
    expect(find).toContain("ISSUE_TITLE=Release: deploy run not found");
    expect(workflow).not.toMatch(/roll(s|ed|ing)?[ -]?back/i);
    const report = stepNamed("Report a failed live check");
    expect(report).toContain("steps.live.outputs.healthy == 'false'");
    expect(report).not.toMatch(/CLOUDFLARE|wrangler/);
    expect(steps.at(-1)).toContain("if: always() && env.ISSUE_TITLE != ''");
  });

  it("gives the deploy run time for its second walk, within the job's own limit", () => {
    expect(workflow).toContain("DEPLOY_TIMEOUT_MINUTES: 85");
  });
});

describe("what the release writes when the deploy went wrong", () => {
  const REPORT_JOB = "Report the broken live site";
  let folder = "";
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "release-step-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  /** Runs a step's script as GitHub does, with `gh` answering from a fixed run. Returns its exit code and GITHUB_ENV. */
  function runStep(name: string, run: { conclusion?: string; jobs?: { name: string; conclusion: string }[] } = {}) {
    const script = (stepNamed(name).split("\n        run: |\n")[1] ?? "").replace(/^ {10}/gm, "");
    writeFileSync(join(folder, "run.json"), JSON.stringify({ status: "completed", ...run }));
    // `gh run view <id> --json <field> --jq <filter>`; without that field the call fails, as an API error does.
    const gh = `#!/usr/bin/env bash\njq -e --arg field "$5" 'has($field)' "${folder}/run.json" > /dev/null || exit 1\njq -r "$7" "${folder}/run.json"\n`;
    writeFileSync(join(folder, "gh"), gh, { mode: 0o755 });
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      PATH: `${folder}:${process.env.PATH}`,
      GITHUB_ENV: join(folder, "env"),
      RUNNER_TEMP: folder,
      DEPLOY_TIMEOUT_MINUTES: "1",
      POLL_SECONDS: "0",
      RUN_ID: "7",
      RUN_URL: "https://github.example/runs/7",
      PR_URL: "https://github.example/pull/9",
    };
    const { status } = spawnSync("bash", ["-eo", "pipefail", "-c", script], { env, encoding: "utf8" });
    return { status, written: existsSync(env.GITHUB_ENV ?? "") ? readFileSync(env.GITHUB_ENV ?? "", "utf8") : "" };
  }

  it("goes on after a green deploy run", () => {
    expect(runStep("Wait for the deploy run", { conclusion: "success" })).toEqual({ status: 0, written: "" });
  });

  it("opens no second issue when ci.yml reported the broken live site", () => {
    const jobs = [
      { name: "deploy", conclusion: "failure" },
      { name: REPORT_JOB, conclusion: "success" },
    ];
    const { status, written } = runStep("Wait for the deploy run", { conclusion: "failure", jobs });
    expect(status).toBe(0);
    expect(written).toBe("STOP=1\n");
  });

  it.each([
    ["the report job was skipped", [{ name: REPORT_JOB, conclusion: "skipped" }]],
    ["the report job failed", [{ name: REPORT_JOB, conclusion: "failure" }]],
    ["the jobs cannot be read", undefined],
  ])("opens its own issue for a red deploy run when %s", (_case, jobs) => {
    const { status, written } = runStep("Wait for the deploy run", { conclusion: "failure", ...(jobs && { jobs }) });
    expect(status).toBe(0);
    expect(written).toContain("STOP=1\n");
    expect(written).toContain("ISSUE_TITLE=Release: deploy run failed\n");
    expect(written).toContain("The deploy run ended failure: https://github.example/runs/7");
  });

  it("looks for the report job by the name it has in ci.yml", () => {
    expect(ci).toContain(`\n    name: ${REPORT_JOB}\n`);
    expect(stepNamed("Wait for the deploy run")).toContain(`select(.name == "${REPORT_JOB}")`);
  });

  it("asks to fix a failed live check forward, and names the migrations of the release", () => {
    writeFileSync(join(folder, "migrations.txt"), "");
    const plain = runStep("Report a failed live check");
    expect(plain.status).toBe(1);
    expect(plain.written).toContain("ISSUE_TITLE=Release: site or health check failed\n");
    expect(plain.written).toContain("fix the fault and deploy again");
    expect(plain.written).toContain("https://github.example/pull/9");
    expect(plain.written).toContain("https://github.example/runs/7");
    expect(plain.written).not.toContain("migration");

    writeFileSync(join(folder, "migrations.txt"), "migrations/0060_a.sql\nmigrations/0061_b.sql\n");
    const migrated = runStep("Report a failed live check");
    expect(migrated.status).toBe(1);
    expect(migrated.written).toContain("(migrations/0060_a.sql migrations/0061_b.sql)");
    expect(migrated.written).toContain("bookmark is in the release PR's comment");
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

  it("merges the sync PR into next after the release is live, right before the two issue steps", () => {
    const at = names.indexOf("name: Merge the sync PR into next");
    expect(at).toBe(names.indexOf("name: Release is live") + 1);
    expect(names.slice(at + 1)).toEqual([
      "name: Describe an unplanned failure",
      "name: Open the issue, or comment on the open one with the same title",
    ]);
  });

  it("allows 310 minutes, with 60 minutes for the sync PR's checks, 5 retries 5 seconds apart for its merge, 30 minutes for each wait of the second try and 20 for counting wavering tests", () => {
    expect(workflow).toContain("timeout-minutes: 310");
    expect(workflow).toContain("WAVER_COUNT_TIMEOUT_MINUTES: 10\n");
    expect(workflow).toContain("WAVER_COUNT_TOTAL_MINUTES: 20\n");
    expect(workflow).toContain("SYNC_CHECKS_TIMEOUT_MINUTES: 60");
    expect(workflow).toContain("SYNC_MERGE_RETRIES: 5\n");
    expect(workflow).toContain("SYNC_MERGE_RETRY_SECONDS: 5\n");
    expect(workflow).toContain("SECOND_TRY_TIMEOUT_MINUTES: 30");
    expect(workflow).toContain("WAVERING_LOOKBACK_COMMITS: 20");
    expect(workflow).toContain("WAVERING_FIRST_ATTEMPT_COMMITS: 5");
  });
});

describe("#1181: what every failed step needs for its issue", () => {
  const AGAIN = "name: Check out again for the issue";
  const DESCRIBE = "name: Describe an unplanned failure";
  const names = steps.map((step) => step.split("\n")[0]);
  const conditionOf = (step: string) => step.match(/\n {8}if: (.+)\n/)?.[1];

  it("checks out again, right after the first checkout, whenever that one did not succeed", () => {
    const at = names.indexOf(AGAIN);
    expect(names[at - 1]).toBe("name: Check out the code");
    expect(steps[at - 1]).toContain("\n        id: checkout\n");
    // Not only `failure`: a checkout stopped by the timeout or by hand is `cancelled`.
    expect(conditionOf(steps[at])).toBe("always() && env.DRY_RUN != 'true' && steps.checkout.outcome != 'success'");
    const action = /uses: (actions\/checkout@\S+)/;
    expect(steps[at].match(action)?.[1]).toBe(steps[at - 1].match(action)?.[1]);
    expect(steps[at]).toContain("persist-credentials: false");
  });

  it("describes the failure of a failed and of a cancelled run", () => {
    expect(conditionOf(stepNamed("Describe an unplanned failure"))).toBe(
      "(failure() || cancelled()) && env.DRY_RUN != 'true'",
    );
  });

  it("lists every step before it by name and id, in step order, with the sync steps last", () => {
    expect(names.filter((name) => !name.startsWith("name: "))).toEqual([]);
    const before = steps.slice(0, names.indexOf(DESCRIBE)).filter((step) => !step.startsWith(AGAIN));
    const isSync = (step: string) => step.includes("continue-on-error: true");
    const inOrder = [...before.filter((step) => !isSync(step)), ...before.filter(isSync)];
    const expected = inOrder.map((step) => {
      const name = step.split("\n")[0].replace("name: ", "");
      const id = step.match(/\n {8}id: (\w+)\n/)?.[1];
      expect(id, name).toBeDefined();
      return `${name}=\${{ steps.${id}.outcome }}`;
    });
    const block = stepNamed("Describe an unplanned failure").match(/\n {10}OUTCOMES: \|\n((?: {12}.+\n)+)/)?.[1] ?? "";
    expect(block.trim().split(/\n\s*/)).toEqual(expected);
    expect(expected.slice(-2).join()).toMatch(/^Open the sync PR=.*,Merge the sync PR into next=/);
  });

  it("knows every title the release writes, so a live release can close its issue", () => {
    const written = [...workflow.matchAll(/ISSUE_TITLE=([^"\n]+)"/g)].map(([, title]) => title);
    expect(written).toHaveLength(5);
    const held = workflow.match(/release-issue\.sh --held "([^"]+)"/)?.[1];
    const sync = readFileSync("scripts/release-sync-fail.sh", "utf8").match(/release-issue\.sh "([^"]+)"/)?.[1];
    expect([...RELEASE_ISSUE_TITLES].sort()).toEqual([...written, held, sync, "Release: a step failed"].sort());
  });

  it("#1218: looks for the test report by the artifact name that ci.yml uploads", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
    expect(ci).toContain("name: e2e-timings-${{ matrix.shard }}\n");

    // A green job keeps its timings too: e2e/shard-weights.json is made from green runs.
    const upload = jobNamed("e2e")
      .split(/\n {6}- /)
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written in ci.yml
      .find((step) => step.includes("name: e2e-timings-${{ matrix.shard }}\n"));
    expect(upload).toMatch(/\n {8}if: always\(\)\n/);
    expect(upload).toMatch(/\n {10}path: e2e\/report\/results\.json\n/);
  });
});

/**
 * The name of a workflow that starts on every pull request into main, or undefined when it never starts on one. The
 * file is read as text (no YAML package is a dependency), so a form that this cannot judge fails with the file name.
 */
function releasePrWorkflow(file: string, text: string) {
  const refuse = (form: string) => {
    throw new Error(`${file}: cannot judge whether it starts on a pull request into main: ${form}`);
  };
  const lines = text.split("\n").filter((line) => !/^\s*(#|$)/.test(line));
  const start = lines.findIndex((line) => line.startsWith("on:"));
  if (!/^on:\s*(#.*)?$/.test(lines[start] ?? "")) refuse("`on:` is not a block");
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith(" "));
  const block = rest.slice(0, end < 0 ? rest.length : end).join("\n");
  const events = block.split(/\n(?= {2}\S)/);
  if (!events.every((event) => /^ {2}[a-z_]+:/.test(event))) refuse("`on:` is not a block of events");
  if (block.includes("pull_request_target")) refuse("pull_request_target");
  const pullRequest = events.find((event) => event.startsWith("  pull_request:"));
  if (pullRequest === undefined) return undefined;
  if (!/^ {2}pull_request:\s*(#.*)?(\n|$)/.test(pullRequest)) refuse("a value on the `pull_request:` line");
  const filterValue = (key: string) => pullRequest.match(new RegExp(`^ {4}${key}:(.*)$`, "m"))?.[1];
  const inlineList = (key: string) => {
    const value = filterValue(key);
    if (value === undefined) return undefined;
    const list = value.match(/^\s*\[(.*)\]\s*(#.*)?$/)?.[1] ?? refuse(`\`${key}\` is not an inline list`);
    return list.split(",").map((entry) => entry.trim().replace(/^["']|["']$/g, ""));
  };
  if (filterValue("branches-ignore") !== undefined) refuse("branches-ignore");
  const branches = inlineList("branches");
  if (branches?.some((branch) => /[*?+[!]/.test(branch))) refuse("a pattern in `branches`");
  if (branches && !branches.includes("main")) return undefined;
  if (filterValue("paths") !== undefined || filterValue("paths-ignore") !== undefined) refuse("a path filter");
  const types = inlineList("types");
  if (types && !(types.includes("opened") && types.includes("synchronize"))) refuse("`types` of a new release PR");
  return text.match(/^name:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? refuse("no `name:`");
}

describe("#1237: the release PR's own runs", () => {
  it("lists exactly the workflows that start on a pull request into main", () => {
    const folder = ".github/workflows";
    const names = readdirSync(folder)
      .filter((file) => /\.ya?ml$/.test(file))
      .map((file) => releasePrWorkflow(file, readFileSync(join(folder, file), "utf8")))
      .filter((name) => name !== undefined);
    const listed: string[] = JSON.parse(readFileSync("scripts/release-pr-workflows.json", "utf8"));
    expect([...listed].sort()).toEqual(names.sort());
    expect(listed).not.toContain("Mutation testing");
  });

  it("reads the runs before the check list, and judges both with the list of next", () => {
    const wait = stepNamed("Wait for the release PR's checks to be green");
    expect(wait.indexOf("gh run list")).toBeGreaterThan(-1);
    expect(wait.indexOf("gh run list")).toBeLessThan(wait.indexOf("gh pr view"));
    expect(wait).toContain("release.mjs release-verdict");
    expect(stepNamed("Decide what to release")).toContain(
      'git show origin/next:scripts/release-pr-workflows.json > "$RUNNER_TEMP/workflows.json"',
    );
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
    expect(cli(["verdict"], "null")).toBe("pending\n");
    const check = { workflowName: "CI", name: "e2e 1/4", status: "COMPLETED", conclusion: "SUCCESS" };
    expect(cli(["verdict"], JSON.stringify([check]))).toBe("green\n");
    const replaced = [
      { ...check, conclusion: "FAILURE", startedAt: "2026-12-26T14:50:00Z" },
      { ...check, startedAt: "2026-12-26T18:55:00Z" },
    ];
    expect(cli(["verdict"], JSON.stringify(replaced))).toBe("green\n");
  });

  it.each([
    ["unplanned-issue", "{", "stdin is not JSON"],
    ["unplanned-issue", '{"issueTitle":"","outcomes":""}', '"mergeOutput" on stdin'],
    ["resolved-issues", '{"issues":[{"number":"1"}],"syncSha":""}', '"issues" on stdin'],
    ["verdict", "{", "stdin is not JSON"],
    ["verdict", '[{"status":"QUEUED"}]', 'statusCheckRollup on stdin, entry 1: "name"'],
    [
      "failed-browser-jobs",
      '[{"status":"COMPLETED","name":"a","detailsUrl":"http://x"}]',
      'statusCheckRollup on stdin, entry 1: "detailsUrl"',
    ],
    [
      "browser-jobs",
      '[{"status":"COMPLETED","name":"a","detailsUrl":"http://x"}]',
      'statusCheckRollup on stdin, entry 1: "detailsUrl"',
    ],
    ["report-artifact", '{"checks":[],"artifacts":{"artifacts":[{"id":1}]}}', '"artifacts" on stdin'],
    ["held-body", '{"reason":"other"}', '"reason" on stdin'],
    [
      "held-body",
      `{"reason":"conflict","nextSha":"${"a".repeat(40)}","prUrl":"https://x","checks":[],"reports":{}}`,
      '"lastReleasePr" on stdin',
    ],
    ["hold-changed", '{"openBody":""}', '"body" on stdin'],
    ["hold-changed", '{"openBody":"","body":"no marker"}', '"body" on stdin has no release-held marker'],
    [
      "held-body",
      `{"reason":"timeout","nextSha":"${"a".repeat(40)}","prUrl":"","checks":[],"reports":{},"secondTry":{"code":"x"}}`,
      '"secondTry" on stdin',
    ],
    [
      "held-body",
      `{"reason":"timeout","nextSha":"${"a".repeat(40)}","prUrl":"","checks":[],"reports":{},"secondTry":{"why":"x"}}`,
      '"secondTry" on stdin',
    ],
    ["run-state", "{", "stdin is not JSON"],
    ["run-state", '{"databaseId":1,"status":"completed","conclusion":"failure"}', '"attempt" on stdin'],
    ["run-checks", '{"jobs":{}}', '"jobs" on stdin'],
    [
      "run-checks",
      '{"jobs":[{"name":"check","status":"completed","conclusion":"","url":"http://x"}]}',
      'entry 1 on stdin: "url"',
    ],
    [
      "second-try",
      `{"attempt":1,"checks":[],"reports":{},"openIssueTitles":[],"nextSha":"${"a".repeat(40)}","branchSha":""}`,
      '"branchSha" on stdin',
    ],
    [
      "wavering-issues",
      `{"sha":"${"a".repeat(40)}","firstChecks":[{"status":"completed","name":"e2e 1/4","completedAt":"soon"}]}`,
      '"newestChecks" on stdin',
    ],
    [
      "wavering-issues",
      `{"sha":"${"a".repeat(40)}","firstChecks":[{"status":"completed","name":"e2e 1/4","completedAt":"soon"}],"newestChecks":[],"reports":{}}`,
      'statusCheckRollup on stdin, entry 1: "completedAt"',
    ],
    [
      "new-wavering-issues",
      '{"issues":[{"title":"a","state":"CLOSED","body":""}],"wavering":[]}',
      'entry 1 on stdin: "closedAt"',
    ],
    ["new-wavering-issues", '{"issues":[],"wavering":[{"title":"a","body":""}]}', 'entry 1 on stdin: "endedAt"'],
    [
      "new-wavering-issues",
      '{"issues":[],"wavering":[{"title":"a","body":"","endedAt":"2026-12-26T14:59:50Z","projects":["phone"]}]}',
      'entry 1 on stdin: "sha"',
    ],
    [
      "new-wavering-issues",
      `{"issues":[],"wavering":[{"title":"a","body":"","endedAt":"2026-12-26T14:59:50Z","sha":"${"a".repeat(40)}","projects":[]}]}`,
      'entry 1 on stdin: "projects"',
    ],
    ["release-verdict", "{", "stdin is not JSON"],
    ["release-verdict", '{"checks":[],"runs":{},"workflows":["CI"]}', '"runs" on stdin'],
    [
      "release-verdict",
      '{"checks":[],"runs":[{"event":"push","status":"completed","conclusion":""}],"workflows":["CI"]}',
      'entry 1 on stdin: "workflowName"',
    ],
    [
      "release-verdict",
      '{"checks":[],"runs":[{"workflowName":"CI","event":"push","status":"queued","conclusion":"","createdAt":"soon"}],"workflows":["CI"]}',
      'entry 1 on stdin: "createdAt"',
    ],
    ["release-verdict", '{"checks":[],"runs":[],"workflows":[]}', '"workflows" on stdin'],
    [
      "held-body",
      `{"reason":"timeout","nextSha":"${"a".repeat(40)}","prUrl":"","checks":[],"reports":{},"awaitedWorkflows":[1]}`,
      '"awaitedWorkflows" on stdin',
    ],
  ])("%s refuses the input %s and says what is wrong", (command, input, problem) => {
    const needsArgument = ["report-artifact", "run-state"].includes(command);
    const args = needsArgument ? [command, "1"] : [command];
    const { status, stderr } = spawnSync(process.execPath, ["scripts/release.mjs", ...args], {
      input,
      encoding: "utf8",
    });
    expect(status).not.toBe(0);
    expect(stderr).toContain(`${command}: ${problem}`);
  });

  it("writes the PR body, ending with one newline", () => {
    const body = cli(["body"], JSON.stringify({ files: ["src/a.ts"], commits: ["A"] }));
    expect(body).toMatch(/- `src\/a\.ts`\n\n## Commits\n- A\n$/);
  });
});
