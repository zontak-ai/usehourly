import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (issue: full site test). They run against their own copy of the app on port 3029 with its own build
 * folder, so a dev server on 3028 is never touched. Differences from a normal run, all for testing only:
 *  - the sign-up robot check is off (a CAPTCHA cannot be clicked by a script);
 *  - email goes to a local stand-in for Resend (e2e/mock-resend.mjs), so tests can read the messages and click their links;
 *  - the database is the local D1 file, and every user a test makes is deleted afterwards (e2e/global-teardown.ts).
 * - the test copy of the app has its OWN local database folder (.wrangler/state-e2e), so a normal dev server running at
 *   the same time never shares files with it (sharing them breaks both).
 * Set E2E_BASE_URL to test an already-running site instead (then no server is started and nothing is deleted).
 *
 * The test copy is a BUILT app (`next build`, then `next start`), not `next dev`: a dev server compiles each page the
 * first time it is asked for and renders everything in React's slow development mode, which made the whole run take
 * about 7.5 minutes instead of about 3. The build takes under a minute. E2E_DEV=1 uses `next dev` instead (no build,
 * and code changes show without restarting: handy while writing one spec).
 */
// Both can be moved so a second checkout can run the suite beside another one (E2E_PORT=3031 MOCK_RESEND_PORT=8901).
const PORT = Number(process.env.E2E_PORT ?? 3029);
const MAIL_PORT = Number(process.env.MOCK_RESEND_PORT ?? 8899);
const external = process.env.E2E_BASE_URL;
const BASE = external ?? `http://localhost:${PORT}`;
// Where the test copy keeps its database. Helpers and teardown read the same variable (workers inherit it).
if (!external) process.env.E2E_PERSIST ??= ".wrangler/state-e2e";
// The helpers read the stand-in mailbox from here (workers inherit it).
process.env.E2E_MAIL_URL ??= `http://127.0.0.1:${MAIL_PORT}`;
process.env.E2E_PORT ??= String(PORT);

const DEV_SERVER = Boolean(process.env.E2E_DEV);

const SERIAL_SPECS = /support-notice\.spec\.ts$/;
// The slow "every control does something" sweep is not part of the normal run (npm run e2e:sweep runs it). A project's own
// testIgnore replaces the top-level one, so it is listed here too.
const NORMAL_IGNORE = [SERIAL_SPECS, ...(process.env.SWEEP ? [] : [/every-control/])];
const PHONE_SPECS =
  /(first-day(-\d-[a-z-]+)?|clients-split|public|phone-dialogs|phone-header-controls|swipe-nav|left-nav|size-audit|persona-fixes|project-website|account-split|user-menu|team|invoice-actions-height|invoice-pages|month-project-rows|year-summary|year-split|work-items-pages|project-chips|project-search|landing-deck|landing-layout|slide-to-delete|page-descriptions|import-history|side-column|month-rebuild|month-progress|month-day-panel|month-phone|one-month-day|accounting-export-limit|log-button-phone|help|clients-bill-bar-phone|button-words|loading-spinner|typed-hours-not-lost|time-field-words|invoice-running-timer|today-after-midnight|invoices-all|lazy-panels|voice-entry|entry-logged-by|invoice-credits|agents|month-totals|totals-periods)\.spec\.ts$/;
const SMOKE_SPECS = /\/e2e\/smoke\/[^/]+\.spec\.ts$/;

// A shared CI machine is about twice as slow as a laptop (2 workers on a small machine), so the waits are doubled there.
// A real regression still fails; a slow machine does not. GitHub Actions sets CI.
const CI = Boolean(process.env.CI);
const SLOW = CI ? 2 : 1;

// The serial spec flips a setting with SQL on the local database, so it can never run against a live site (the
// after-deploy smoke test points E2E_BASE_URL at production: running it there failed and rolled the site back).
// E2E_SKIP_SERIAL=1 leaves the project out too: CI runs the suite in 4 shards, each with its own list of spec files
// (scripts/e2e-shards.mjs), and Playwright runs a dependency project in EVERY shard, so only shard 1 keeps it.
// Dropping the project (not `--no-deps`) keeps the shared account below, which every shard needs.
const SKIP_SERIAL = Boolean(external || process.env.E2E_SKIP_SERIAL);
const SERIAL_FIRST = SKIP_SERIAL ? [] : ["serial"];
// The one account the shared spec files sign in as (e2e/shared-account.setup.ts, issue 340). Only on the local test
// copy: a run against an existing site (E2E_BASE_URL, the smoke test on production) never makes it. It waits for the
// serial spec, so that one still runs alone (the order is serial, then shared-account, then desktop and phone).
const FIRST = external ? [] : ["shared-account"];

export default defineConfig({
  testDir: "./e2e",
  // The "every control does something" sweep is slow (minutes), so the normal run skips it; `npm run e2e:sweep` runs it.
  testIgnore: process.env.SWEEP ? undefined : /every-control/,
  outputDir: "./e2e/report/artifacts",
  reporter: [
    ["list"],
    ["html", { outputFolder: "e2e/report/html", open: "never" }],
    ["json", { outputFile: "e2e/report/results.json" }],
  ],
  // Spec FILES run side by side (the tests inside one file still run in order). Most tests make their own account; the
  // files that call `withSharedAccount()` share one made once per run (the "shared-account" project below), and each of
  // their tests reads only data it named with `stamp()`, so no test sees another's. Override with E2E_WORKERS. The one
  // spec that flips a global setting runs first, alone, also beside its own repeats (the "serial" project below).
  fullyParallel: false,
  // A slow shared CI machine now and then times a test out that passes alone (issue #197). One retry there; a test that
  // needs it is listed as "flaky" in the report, so it is never hidden. Locally a failure is a failure.
  retries: CI ? 1 : 0,
  workers: Number(process.env.E2E_WORKERS ?? (CI ? 2 : 4)),
  timeout: 180_000,
  expect: { timeout: 15_000 * SLOW },
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: external ? undefined : "./e2e/global-teardown.ts",
  use: { baseURL: BASE, trace: "retain-on-failure", actionTimeout: 20_000 * SLOW, navigationTimeout: 30_000 * SLOW },
  projects: [
    // The spec that switches a setting every account sees (the "chip in" note): it runs first and alone. One worker:
    // with --repeat-each every repeat is a group of its own, and all of them write the one row that all accounts see
    // (app_settings.support_notice).
    ...(SKIP_SERIAL
      ? []
      : [
          {
            name: "serial",
            workers: 1,
            testMatch: SERIAL_SPECS,
            use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
          },
        ]),
    // Signs up the shared account and saves its sign-in to e2e/.auth/shared.json (git-ignored, written fresh each run).
    ...(external
      ? []
      : [{ name: "shared-account", dependencies: SERIAL_FIRST, testMatch: /shared-account\.setup\.ts$/ }]),
    {
      name: "desktop",
      dependencies: FIRST,
      testIgnore: NORMAL_IGNORE,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      // A phone runs the specs that look or behave differently on one (layout, touch, the on-screen keyboard); the
      // rest do the same thing on any screen, so running them twice only costs time. E2E_FULL_PHONE=1 (the nightly
      // run) runs every spec on the phone as well. The smoke test joins only against an existing site (E2E_BASE_URL):
      // the walk after a deploy must see the live site as a phone does, while on the test copy the phone specs cover it.
      name: "phone",
      dependencies: FIRST,
      testMatch: process.env.E2E_FULL_PHONE ? /.*\.spec\.ts$/ : [PHONE_SPECS, ...(external ? [SMOKE_SPECS] : [])],
      testIgnore: NORMAL_IGNORE,
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: external
    ? undefined
    : [
        {
          command: "node e2e/mock-resend.mjs",
          url: `http://127.0.0.1:${MAIL_PORT}/__health`,
          env: { MOCK_RESEND_PORT: String(MAIL_PORT) },
          reuseExistingServer: true,
          timeout: 20_000,
        },
        {
          // e2e/start-app.mjs builds (or reuses an unchanged build) while it applies the migrations, then runs `next start`
          // with E2E_SERVE=1 (it gives the built app the local database; never set while building).
          command: DEV_SERVER ? `npx next dev -p ${PORT}` : "node e2e/start-app.mjs",
          url: BASE,
          reuseExistingServer: true,
          timeout: 480_000,
          env: {
            NEXT_DIST_DIR: DEV_SERVER ? ".next-e2e" : ".next-e2e-build",
            E2E_PERSIST: process.env.E2E_PERSIST ?? "",
            GOOGLE_CALENDAR_CLIENT_ID: "e2e-test.apps.googleusercontent.com", // switches the Google Calendar button on (Google itself is faked)
            GOOGLE_CALENDAR_PUBLIC: "1", // shows it to every test account (in production it is for the owner until Google verifies the app)
            NEXT_PUBLIC_ENABLE_SW: "1", // the offline worker is off in development unless a test asks for it
            AUTH_URL: BASE,
            NEXT_PUBLIC_APP_URL: BASE,
            TURNSTILE_SITE_KEY: "",
            TURNSTILE_SECRET_KEY: "",
            RESEND_API_KEY: "e2e-key",
            RESEND_API_URL: `http://127.0.0.1:${MAIL_PORT}`,
            EMAIL_FROM: "UseHourly <e2e@example.test>",
            RESEND_WEBHOOK_SECRET: "",
          },
        },
      ],
});
