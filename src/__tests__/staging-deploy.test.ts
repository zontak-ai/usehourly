import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const REPO = join(__dirname, "../..");
const SCRIPT = join(REPO, "scripts/staging-deploy.mjs");

const LOCAL_VALUE = "invented-local-value";
const ENV_FILES = { ".env.local": `EXAMPLE_A=${LOCAL_VALUE}\n`, ".dev.vars": "EXAMPLE_B=invented-worker-value\n" };

/** Stands in for npx and npm: logs the call and the CI value it got, and writes a bundle when asked to build. */
const STUB = `#!/bin/sh
echo "$(basename "$0") $* CI=$CI" >> "$STUB_LOG"
case "$*" in
  "opennextjs-cloudflare build"*)
    mkdir -p .open-next/assets
    echo "// server $STUB_BUNDLE_TEXT" > .open-next/worker.js ;;
  "run staging:migrate") exit "$STUB_MIGRATE_EXIT" ;;
esac
`;

const BUILD = "npx opennextjs-cloudflare build --config wrangler.staging.jsonc CI=";
const LANDING = "npm run landing:static CI=";
const MIGRATE = "npm run staging:migrate CI=1";
const DEPLOY = "npx opennextjs-cloudflare deploy --config wrangler.staging.jsonc CI=";

describe("npm run staging:deploy applies the pending migrations before it deploys", () => {
  let root = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "staging-deploy-"));
    writeFileSync(join(root, "wrangler.staging.jsonc"), "{}");
    for (const [name, text] of Object.entries(ENV_FILES)) writeFileSync(join(root, name), text);
    mkdirSync(join(root, "bin"));
    for (const name of ["npx", "npm"]) {
      writeFileSync(join(root, "bin", name), STUB);
      chmodSync(join(root, "bin", name), 0o755);
    }
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const deploy = ({ migrateExit = 0, bundleText = "" } = {}) => {
    const log = join(root, "calls.log");
    const env = {
      ...process.env,
      PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`,
      // Empty, so CI=1 on the migration step can only come from the script, also when this test runs in CI.
      CI: "",
      STUB_LOG: log,
      STUB_MIGRATE_EXIT: String(migrateExit),
      STUB_BUNDLE_TEXT: bundleText,
    };
    const { status } = spawnSync(process.execPath, [SCRIPT], { cwd: root, env });
    return { status, calls: readFileSync(log, "utf8").trim().split("\n") };
  };

  const expectEnvFilesRestored = () => {
    for (const [name, text] of Object.entries(ENV_FILES)) expect(readFileSync(join(root, name), "utf8")).toBe(text);
    expect(existsSync(join(root, ".staging-parked"))).toBe(false);
  };

  it("builds, migrates without a prompt (CI=1), then deploys", () => {
    expect(deploy()).toEqual({ status: 0, calls: [BUILD, LANDING, MIGRATE, DEPLOY] });
    expectEnvFilesRestored();
  });

  it("deploys nothing and exits with 1 when a migration fails", () => {
    expect(deploy({ migrateExit: 1 })).toEqual({ status: 1, calls: [BUILD, LANDING, MIGRATE] });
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
