// Runs in the Staging workflow (.github/workflows/staging.yml) after the deploy and before the smoke test. Right after
// a deploy the previous build can still answer, and the smoke test would judge the wrong one. This waits until
// staging's /api/health answers with the deployed commit as its version, and fails when that takes over 5 minutes.
//
//   node scripts/wait-for-staging-version.mjs        (reads EXPECTED_COMMIT, the full SHA of the deployed commit)
import { STAGING_URL } from "./stress/recreate-staging.mjs";
import { WAIT_MS, waitUntilNoProblems } from "./wait-for-new-scripts.mjs";
import { pathToFileURL } from "node:url";

const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * Waits until staging's health answer names `expectedCommit`. A try starts every WAIT_MS, and its request time counts
 * toward that interval, so that the tries end within 5 minutes even when every request takes its full time limit.
 * Throws when they are used up, naming the expected commit and the version that answered last.
 * @param {{ expectedCommit: string, fetch: typeof globalThis.fetch, sleep: (ms: number) => Promise<void>,
 *   now: () => number, log?: (line: string) => void }} options
 */
export async function waitForStagingVersion({ expectedCommit, fetch, sleep, now, log }) {
  let tryStartedAt = 0;
  let lastVersion;
  const findProblems = async () => {
    tryStartedAt = now();
    try {
      const response = await fetch(`${STAGING_URL}/api/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(WAIT_MS),
      });
      if (response.status !== 200) return [`/api/health answered ${response.status}`];
      const version = (await response.json())?.version;
      if (typeof version !== "string") return ["/api/health answered 200 without a version"];
      lastVersion = version;
      return version === expectedCommit ? [] : [`/api/health answered version ${version}`];
    } catch (error) {
      return [`/api/health could not be read: ${error?.message ?? error}`];
    }
  };

  const result = await waitUntilNoProblems({
    findProblems,
    readyLine: `staging answers with version ${expectedCommit}`,
    sleep: (ms) => sleep(Math.max(0, ms - (now() - tryStartedAt))),
    log,
  });
  if (result.isReady) return;
  const answered = lastVersion ? `The last version that answered: ${lastVersion}` : "No answer carried a version";
  throw new Error(
    `Staging did not answer with the expected version ${expectedCommit} in ${result.tries} tries. ${answered}. ` +
      `Last problem: ${result.lines.at(-1)}`,
  );
}

async function main() {
  try {
    const expectedCommit = process.env.EXPECTED_COMMIT ?? "";
    if (!COMMIT_SHA.test(expectedCommit)) {
      throw new Error(`EXPECTED_COMMIT must be a full commit SHA (40 lowercase hex), not "${expectedCommit}".`);
    }
    await waitForStagingVersion({
      expectedCommit,
      fetch: globalThis.fetch,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      now: () => performance.now(),
      log: (line) => console.log(line),
    });
  } catch (error) {
    console.log(`::error::${error?.message ?? error}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
