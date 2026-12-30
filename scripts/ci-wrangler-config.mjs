// Writes a wrangler config from environment variables, for CI. The configs are git-ignored (they hold account and
// database ids), so a clean checkout does not have one.
//
// `node scripts/ci-wrangler-config.mjs` writes wrangler.jsonc (production, ci.yml):
//   Required:  CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID, APP_URL (for example https://usehourly.app)
//   Optional:  WORKER_NAME (default "hourly"), D1_DATABASE_NAME (default "hourly-db"),
//              CUSTOM_DOMAIN (a host name to attach as a Cloudflare custom domain)
//
// `node scripts/ci-wrangler-config.mjs staging` writes wrangler.staging.jsonc (staging.yml):
//   Required:  CLOUDFLARE_ACCOUNT_ID, D1_DATABASE_ID (of hourly-staging-db)
//   The Worker name, database name and address are fixed here, so no variable can point staging at production.

import { refusal, STAGING_DB } from "./stress/recreate-staging.mjs";
import { writeFileSync } from "node:fs";

const STAGING_HOST = "staging.usehourly.app";

const need = (name) => {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. Set it in the CI project's environment variables.`);
    process.exit(1);
  }
  return v;
};

/** The config of one copy of the site, in the key order of the written file. */
const configOf = ({ workerName, databaseName, appUrl, crons, domain }) => ({
  $schema: "node_modules/wrangler/config-schema.json",
  name: workerName,
  account_id: need("CLOUDFLARE_ACCOUNT_ID"),
  main: "custom-worker.ts",
  compatibility_date: "2025-04-01",
  compatibility_flags: ["nodejs_compat"],
  placement: { mode: "smart" },
  assets: { directory: ".open-next/assets", binding: "ASSETS" },
  d1_databases: [{ binding: "DB", database_name: databaseName, database_id: need("D1_DATABASE_ID") }],
  vars: { AUTH_URL: appUrl, NEXT_PUBLIC_APP_URL: appUrl },
  // JSON.stringify leaves out a key whose value is undefined.
  triggers: crons && { crons },
  // Keep the Worker's logs (our structured JSON lines, see src/lib/log.ts) so they can be searched after the fact,
  // not just watched live with `wrangler tail`.
  observability: { enabled: true, head_sampling_rate: 1 },
  // The custom domain is the only public address; a second *.workers.dev origin only adds attack surface.
  workers_dev: false,
  routes: domain ? [{ pattern: domain, custom_domain: true }] : undefined,
});

const productionConfig = () => {
  const appUrl = need("APP_URL").replace(/\/+$/, "");
  return configOf({
    workerName: process.env.WORKER_NAME || "hourly",
    databaseName: process.env.D1_DATABASE_NAME || "hourly-db",
    appUrl,
    // Hourly: the Friday reminders. Every 5 minutes: a warm-up ping (custom-worker.ts).
    crons: ["0 * * * *", "*/5 * * * *"],
    domain: process.env.CUSTOM_DOMAIN,
  });
};

const stagingConfig = () =>
  configOf({
    workerName: "hourly-staging",
    databaseName: STAGING_DB,
    appUrl: `https://${STAGING_HOST}`,
    domain: STAGING_HOST,
  });

const args = process.argv.slice(2);
const isStaging = args[0] === "staging";
const unknown = args[isStaging ? 1 : 0];
if (unknown !== undefined) {
  console.error(`Unknown argument ${unknown}. Use no argument (production) or "staging".`);
  process.exit(1);
}

const config = isStaging ? stagingConfig() : productionConfig();
const file = isStaging ? "wrangler.staging.jsonc" : "wrangler.jsonc";
const text = `${JSON.stringify(config, null, 2)}\n`;
if (isStaging) {
  const why = refusal(text, "");
  if (why) {
    console.error(why);
    process.exit(1);
  }
}

writeFileSync(file, text);
console.log(`${file} written for ${config.name} (${config.vars.AUTH_URL})`);
