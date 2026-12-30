import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const REPO = join(__dirname, "../..");
const SCRIPT = join(REPO, "scripts/staging-deploy.mjs");

const LOCAL_VALUE = "invented-local-value";
const ENV_FILES = { ".env.local": `EXAMPLE_A=${LOCAL_VALUE}\n`, ".dev.vars": "EXAMPLE_B=invented-worker-value\n" };

/**
 * Stands in for npx and npm: logs the call and the CI value it got, writes a bundle when asked to build, and answers
 * the database list.
 */
const STUB = `#!/bin/sh
echo "$(basename "$0") $* CI=$CI" >> "$STUB_LOG"
case "$*" in
  "opennextjs-cloudflare build"*)
    mkdir -p .open-next/assets
    echo "// server $STUB_BUNDLE_TEXT" > .open-next/worker.js ;;
  "wrangler d1 list --json"*) printf '%s\\n' "$STUB_D1_LIST" ;;
  "run staging:migrate") exit "$STUB_MIGRATE_EXIT" ;;
esac
`;

const STAGING_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_ID = "99999999-8888-4777-8666-555555555555";
const STAGING_CONFIG = JSON.stringify(
  {
    name: "hourly-staging",
    d1_databases: [{ binding: "DB", database_name: "hourly-staging-db", database_id: STAGING_ID }],
  },
  null,
  2,
);
// The entries of `wrangler d1 list --json` carry `uuid` and `name` (wrangler's d1ListCommand prints the API's list).
const DATABASES = [
  { uuid: OTHER_ID, name: "hourly-db" },
  { uuid: STAGING_ID, name: "hourly-staging-db" },
];

const BUILD = "npx opennextjs-cloudflare build --config wrangler.staging.jsonc CI=";
const LANDING = "npm run landing:static CI=";
const LIST = "npx wrangler d1 list --json --config wrangler.staging.jsonc CI=";
const MIGRATE = "npm run staging:migrate CI=1";
const DEPLOY = "npx opennextjs-cloudflare deploy --config wrangler.staging.jsonc CI=";

describe("npm run staging:deploy applies the pending migrations before it deploys", () => {
  let root = "";
  let errors = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "staging-deploy-"));
    writeFileSync(join(root, "wrangler.staging.jsonc"), STAGING_CONFIG);
    for (const [name, text] of Object.entries(ENV_FILES)) writeFileSync(join(root, name), text);
    mkdirSync(join(root, "bin"));
    for (const name of ["npx", "npm"]) {
      writeFileSync(join(root, "bin", name), STUB);
      chmodSync(join(root, "bin", name), 0o755);
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const deploy = ({
    args = [] as string[],
    migrateExit = 0,
    bundleText = "",
    databases = JSON.stringify(DATABASES),
  } = {}) => {
    const log = join(root, "calls.log");
    const env = {
      ...process.env,
      PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
      // Empty, so CI=1 on the migration step can only come from the script, also when this test runs in CI.
      CI: "",
      STUB_LOG: log,
      STUB_MIGRATE_EXIT: String(migrateExit),
      STUB_BUNDLE_TEXT: bundleText,
      STUB_D1_LIST: databases,
    };
    const { status, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, env, encoding: "utf8" });
    errors = stderr;
    return { status, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
  };

  /** A bundle left by an earlier `--build-only` run. */
  const writeBundle = (text = "") => {
    mkdirSync(join(root, ".open-next", "assets"), { recursive: true });
    writeFileSync(join(root, ".open-next", "worker.js"), `// server ${text}\n`);
  };

  const expectEnvFilesRestored = () => {
    for (const [name, text] of Object.entries(ENV_FILES)) expect(readFileSync(join(root, name), "utf8")).toBe(text);
    expect(existsSync(join(root, ".staging-parked"))).toBe(false);
  };

  it("builds, migrates without a prompt (CI=1), then deploys", () => {
    expect(deploy()).toEqual({ status: 0, calls: [BUILD, LANDING, LIST, MIGRATE, DEPLOY] });
    expectEnvFilesRestored();
  });

  it("deploys nothing and exits with 1 when a migration fails", () => {
    expect(deploy({ migrateExit: 1 })).toEqual({ status: 1, calls: [BUILD, LANDING, LIST, MIGRATE] });
    expectEnvFilesRestored();
  });

  it("only builds with --build-only", () => {
    expect(deploy({ args: ["--build-only"] })).toEqual({ status: 0, calls: [BUILD, LANDING] });
    expectEnvFilesRestored();
  });

  it("only checks, migrates and deploys the built bundle with --publish-only", () => {
    writeBundle();
    expect(deploy({ args: ["--publish-only"] })).toEqual({ status: 0, calls: [LIST, MIGRATE, DEPLOY] });
    expectEnvFilesRestored();
  });

  it("calls nothing with --publish-only when a local value is inside the built bundle", () => {
    writeBundle(LOCAL_VALUE);
    expect(deploy({ args: ["--publish-only"] })).toEqual({ status: 1, calls: [] });
    expectEnvFilesRestored();
  });

  it.each([
    [["--publish"], "--publish"],
    [["--build-only", "--publish-only"], "--publish-only"],
  ])("calls nothing and names the argument it does not know: %j", (args, named) => {
    expect(deploy({ args })).toEqual({ status: 1, calls: [] });
    expect(errors).toContain(`Unknown argument ${named}`);
    expectEnvFilesRestored();
  });

  it.each([
    ["production's database", [{ uuid: STAGING_ID, name: "hourly-db" }], "belongs to the database hourly-db"],
    ["no database of the account", [{ uuid: OTHER_ID, name: "hourly-db" }], "has no database with this id"],
    ["a list without uuid", [{ id: STAGING_ID, name: "hourly-staging-db" }], "did not answer with a JSON list"],
    ["something that is not a list", { result: DATABASES }, "did not answer with a JSON list"],
  ])("neither migrates nor deploys when the config's database id is %s", (_case, list, problem) => {
    expect(deploy({ databases: JSON.stringify(list) })).toEqual({ status: 1, calls: [BUILD, LANDING, LIST] });
    expect(errors).toContain(problem);
    expect(errors).not.toContain(STAGING_ID);
    expectEnvFilesRestored();
  });

  it("neither migrates nor deploys when the database list is not JSON", () => {
    expect(deploy({ databases: "Unauthorized" })).toEqual({ status: 1, calls: [BUILD, LANDING, LIST] });
    expect(errors).toContain("did not answer with a JSON list");
    expectEnvFilesRestored();
  });

  it("neither migrates nor deploys when a local value is inside the server bundle", () => {
    expect(deploy({ bundleText: LOCAL_VALUE })).toEqual({ status: 1, calls: [BUILD, LANDING] });
    expectEnvFilesRestored();
  });

  it("staging:migrate applies the migrations to the remote staging database", () => {
    const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["staging:migrate"]).toBe(
      "wrangler d1 migrations apply DB --remote --config wrangler.staging.jsonc",
    );
  });
});
