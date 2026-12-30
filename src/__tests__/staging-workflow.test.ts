import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { RELEASE_ISSUE_TITLES } from "../../scripts/release.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The workflow itself only runs on GitHub (and only from main); these pin the parts that keep production and the
// releases safe, and run the parts that run here: the set-up check and the config script.
const REPO = join(__dirname, "../..");
const read = (file: string) => readFileSync(join(REPO, file), "utf8");
// Read inside the tests, so the tests of the config script do not depend on the workflow file.
const staging = () => read(".github/workflows/staging.yml");
const jobNamed = (name: string) =>
  staging()
    .split(/\n(?= {2}[a-z][a-z0-9-]*:\n)/)
    .find((job) => job.startsWith(`  ${name}:\n`)) ?? "";
const stepsOf = (job: string) => job.split(/\n {6}- /).slice(1);
const deploySteps = () => stepsOf(jobNamed("deploy-staging"));
const runOf = (step: string) => step.match(/\n {8}run: (.+)/)?.[1];
const timeoutOf = (step: string) => Number(step.match(/\n {8}timeout-minutes: (\d+)\n/)?.[1]);

let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "staging-workflow-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("the staging workflow", () => {
  it("#1430: deploys the commit of a green CI push run on main", () => {
    expect(staging()).toContain(
      "\non:\n  workflow_run:\n    workflows: [CI]\n    types: [completed]\n    branches: [main]\n\njobs:\n",
    );
    expect(jobNamed("deploy-staging")).toContain(
      "\n    if: github.event.workflow_run.event == 'push' && github.event.workflow_run.conclusion == 'success'\n",
    );
    const checkout = deploySteps().find((step) => step.includes("uses: actions/checkout@")) ?? "";
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written
    expect(checkout).toContain("\n          ref: ${{ github.event.workflow_run.head_sha }}\n");
    expect(checkout).toContain("persist-credentials: false");
  });

  it("is not something the production workflows depend on", () => {
    const release = read(".github/workflows/release.yml");
    for (const text of [read(".github/workflows/ci.yml"), release]) {
      expect(text).not.toMatch(/staging\.yml|deploy-staging|report-staging-failure|staging deploy/);
      // "Staging and releases" is a heading of docs/operations.md, not the workflow.
      expect(text.replaceAll("Staging and releases", "")).not.toMatch(/\bStaging\b/);
    }
    expect(release.match(/workflows: \[.*\]/g)).toEqual(["workflows: [CI]"]);
  });

  it("gives the Cloudflare token to the publish step only; the set-up step learns only whether it exists", () => {
    const token = "secrets.CLOUDFLARE_API_TOKEN";
    expect(staging().split(token)).toHaveLength(3);
    const [setup, ...later] = deploySteps();
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written
    expect(setup).toContain("HAS_CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN != '' }}\n");
    const withToken = later.filter((step) => step.includes("secrets."));
    expect(withToken.map(runOf)).toEqual(["npm run staging:deploy -- --publish-only"]);
    const [workflowLevel] = staging().split("\njobs:\n");
    const [jobLevel] = jobNamed("deploy-staging").split("\n    steps:\n");
    for (const part of [workflowLevel, jobLevel, jobNamed("report-staging-failure")]) {
      expect(part).not.toContain("secrets.");
    }
    expect(jobLevel).not.toMatch(/^ {4}env:/m);
  });

  /** Runs the set-up step's script as GitHub does, with the given variables and token. */
  const setUp = ({ account = "invented-account", database = "invented-database", hasToken = "true" } = {}) => {
    const script = (deploySteps()[0].split("\n        run: |\n")[1] ?? "").replace(/^ {10}/gm, "");
    const output = join(folder, "output");
    rmSync(output, { force: true });
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      CLOUDFLARE_ACCOUNT_ID: account,
      D1_DATABASE_ID: database,
      HAS_CLOUDFLARE_API_TOKEN: hasToken,
      GITHUB_OUTPUT: output,
    };
    const { status, stdout } = spawnSync("bash", ["-e", "-c", script], { env, encoding: "utf8" });
    return { status, warnings: stdout.split("\n").filter(Boolean), output: readFileSync(output, "utf8") };
  };

  it("goes on only when both variables and the token are set", () => {
    const setup = deploySteps()[0];
    expect(setup).toContain("\n        id: setup\n");
    for (const name of ["CLOUDFLARE_ACCOUNT_ID", "D1_DATABASE_ID"]) {
      expect(setup).toContain(`\n          ${name}: \${{ vars.${name} }}\n`);
    }
    expect(setUp()).toEqual({ status: 0, warnings: [], output: "ready=true\n" });
    for (const step of deploySteps().slice(1)) {
      expect(step).toContain("\n        if: steps.setup.outputs.ready == 'true'\n");
    }
  });

  it.each([
    [{ account: "" }, ["CLOUDFLARE_ACCOUNT_ID"]],
    [{ database: "" }, ["D1_DATABASE_ID"]],
    [{ hasToken: "false" }, ["CLOUDFLARE_API_TOKEN"]],
    [{ account: "", database: "", hasToken: "false" }, ["ACCOUNT_ID", "D1_DATABASE_ID", "CLOUDFLARE_API_TOKEN"]],
  ])("ends green with one warning that names what is missing: %o", (given, missing) => {
    const { status, warnings, output } = setUp(given);
    expect({ status, output }).toEqual({ status: 0, output: "ready=false\n" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^::warning::/);
    for (const name of missing) expect(warnings[0]).toContain(name);
  });

  it("installs, writes the config, builds, publishes and smoke-tests, each with its own time limit", () => {
    const steps = deploySteps().filter((step) => runOf(step) && runOf(step) !== "|");
    expect(steps.map(runOf)).toEqual([
      "npm ci",
      "node scripts/ci-wrangler-config.mjs staging",
      "npm run staging:deploy -- --build-only",
      "npm run staging:deploy -- --publish-only",
      "node scripts/wait-for-staging-version.mjs",
      "npm run staging:smoke",
    ]);
    // The build writes the deployed commit into the site, and the wait asks for that same commit.
    const [, , build, , wait] = steps;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written
    expect(build).toContain("\n          NEXT_PUBLIC_APP_COMMIT: ${{ github.event.workflow_run.head_sha }}\n");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression, matched as written
    expect(wait).toContain("\n          EXPECTED_COMMIT: ${{ github.event.workflow_run.head_sha }}\n");
    expect(wait).not.toContain("continue-on-error");
    const jobTimeout = Number(jobNamed("deploy-staging").match(/\n {4}timeout-minutes: (\d+)\n/)?.[1]);
    const stepTimeouts = steps.map(timeoutOf);
    for (const minutes of stepTimeouts) expect(minutes).toBeGreaterThan(0);
    expect(stepTimeouts.reduce((sum, minutes) => sum + minutes, 0)).toBeLessThan(jobTimeout);
  });

  it("never deploys twice at the same time, and never cancels a running deploy", () => {
    expect(jobNamed("deploy-staging")).toContain(
      "\n    concurrency:\n      group: staging-deploy\n      cancel-in-progress: false\n",
    );
    expect(staging()).not.toMatch(/^concurrency:/m);
  });

  it("opens one issue for a failed deploy, from the only job that may write issues", () => {
    const report = jobNamed("report-staging-failure");
    expect(report).toContain("\n    needs: [deploy-staging]\n    if: failure()\n");
    expect(staging().match(/^\s*issues: write$/gm)).toHaveLength(1);
    expect(report).toContain("    permissions:\n      contents: read\n      issues: write\n    steps:");
    expect(report).not.toMatch(/environment:|CLOUDFLARE/);
    const title = "Staging: the deploy failed";
    expect(report).toContain(`bash scripts/release-issue.sh "${title}" "$body"`);
    expect(report.split("\n        run: |\n")[1]).not.toContain("${{");
    expect(RELEASE_ISSUE_TITLES).not.toContain(title);
  });
});

describe("scripts/ci-wrangler-config.mjs", () => {
  const ACCOUNT = "invented-account";
  const DATABASE = "11111111-2222-4333-8444-555555555555";
  const IDS = { CLOUDFLARE_ACCOUNT_ID: ACCOUNT, D1_DATABASE_ID: DATABASE };
  const PRODUCTION = {
    WORKER_NAME: "hourly",
    D1_DATABASE_NAME: "hourly-db",
    APP_URL: "https://usehourly.app",
    CUSTOM_DOMAIN: "usehourly.app",
  };
  const script = (args: string[], variables: Record<string, string>) => {
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH, ...variables };
    const path = join(REPO, "scripts/ci-wrangler-config.mjs");
    const { status, stderr } = spawnSync(process.execPath, [path, ...args], { cwd: folder, env, encoding: "utf8" });
    return { status, stderr };
  };
  const written = (file: string) => readFileSync(join(folder, file), "utf8");

  it("writes the staging config of the example file, whatever the production variables say", () => {
    expect(script(["staging"], { ...IDS, ...PRODUCTION }).status).toBe(0);
    const example = read("wrangler.staging.example.jsonc")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace("<your-cloudflare-account-id>", ACCOUNT)
      .replace("<your-staging-d1-database-id>", DATABASE)
      .replaceAll("staging.example.com", "staging.usehourly.app");
    const config = JSON.parse(written("wrangler.staging.jsonc"));
    expect(config).toEqual(JSON.parse(example));
    expect(config).not.toHaveProperty("triggers");
    expect(existsSync(join(folder, "wrangler.jsonc"))).toBe(false);
  });

  it.each([
    [["staging"], { D1_DATABASE_ID: DATABASE }, "Missing CLOUDFLARE_ACCOUNT_ID"],
    [["staging"], { CLOUDFLARE_ACCOUNT_ID: ACCOUNT }, "Missing D1_DATABASE_ID"],
    [["staging"], { ...IDS, D1_DATABASE_ID: "hourly-db" }, "no real database id"],
    [["preview"], { ...IDS, ...PRODUCTION }, "Unknown argument preview"],
    [["staging", "extra"], IDS, "Unknown argument extra"],
  ])("writes nothing and exits with 1: %j with %o", (args, variables, problem) => {
    const { status, stderr } = script(args, variables);
    expect(status).toBe(1);
    expect(stderr).toContain(problem);
    for (const file of ["wrangler.jsonc", "wrangler.staging.jsonc"]) {
      expect(existsSync(join(folder, file)), file).toBe(false);
    }
  });

  const production = ({ name = "hourly", databaseName = "hourly-db" } = {}) => ({
    $schema: "node_modules/wrangler/config-schema.json",
    name,
    account_id: ACCOUNT,
    main: "custom-worker.ts",
    compatibility_date: "2025-04-01",
    compatibility_flags: ["nodejs_compat"],
    placement: { mode: "smart" },
    assets: { directory: ".open-next/assets", binding: "ASSETS" },
    d1_databases: [{ binding: "DB", database_name: databaseName, database_id: DATABASE }],
    vars: { AUTH_URL: "https://usehourly.app", NEXT_PUBLIC_APP_URL: "https://usehourly.app" },
    triggers: { crons: ["0 * * * *", "*/5 * * * *"] },
    observability: { enabled: true, head_sampling_rate: 1 },
    workers_dev: false,
  });
  const asFile = (config: object) => `${JSON.stringify(config, null, 2)}\n`;

  it("writes the production config with the default names", () => {
    expect(script([], { ...IDS, APP_URL: "https://usehourly.app/" }).status).toBe(0);
    expect(written("wrangler.jsonc")).toBe(asFile(production()));
  });

  it("writes the production config with the optional variables", () => {
    const variables = { ...IDS, ...PRODUCTION, WORKER_NAME: "other", D1_DATABASE_NAME: "other-db" };
    expect(script([], variables).status).toBe(0);
    const routes = [{ pattern: "usehourly.app", custom_domain: true }];
    expect(written("wrangler.jsonc")).toBe(
      asFile({ ...production({ name: "other", databaseName: "other-db" }), routes }),
    );
  });
});
