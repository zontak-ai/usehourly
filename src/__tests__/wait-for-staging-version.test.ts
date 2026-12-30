import { afterEach, describe, expect, it, vi } from "vitest";

import { waitForStagingVersion } from "../../scripts/wait-for-staging-version.mjs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const SCRIPT = join(__dirname, "../../scripts/wait-for-staging-version.mjs");
const EXPECTED = "a".repeat(40);
const OLD = "b".repeat(40);

/** A 200 answer in the shape of src/app/api/health/route.ts. */
const healthy = (version?: string) => Response.json({ ok: true, db: { selectMs: 4, probeMs: 6 }, version });

/**
 * Staging on a fake clock: `answer` gives the health answer of each try (counted from 1), `requestMs` says how long
 * a request takes, and only requests and sleeps move the clock.
 */
function fakeStaging(answer: (healthTry: number) => Response, requestMs: () => number = () => 0) {
  let clockMs = 0;
  let healthTry = 0;
  const urls: string[] = [];
  const lines: string[] = [];
  const wait = () =>
    waitForStagingVersion({
      expectedCommit: EXPECTED,
      fetch: async (input) => {
        urls.push(input.toString());
        healthTry += 1;
        clockMs += requestMs();
        return answer(healthTry);
      },
      sleep: async (ms) => {
        clockMs += ms;
      },
      now: () => clockMs,
      log: (line) => lines.push(line),
    });
  return { wait, urls, lines, elapsedMs: () => clockMs };
}

/** The message the wait fails with. */
const failureOf = (wait: Promise<void>) =>
  wait.then(
    () => "resolved",
    (error: Error) => error.message,
  );

afterEach(() => vi.restoreAllMocks());

describe("before the smoke test, the staging deploy waits for the deployed commit to answer", () => {
  it("is ready once the old version makes way for the expected one, and names the old one", async () => {
    const staging = fakeStaging((healthTry) => healthy(healthTry === 1 ? OLD : EXPECTED));
    await expect(staging.wait()).resolves.toBeUndefined();
    expect(staging.lines).toEqual([
      `try 1: /api/health answered version ${OLD}`,
      `try 2: staging answers with version ${EXPECTED}`,
    ]);
    expect(staging.urls).toEqual(Array(2).fill("https://staging.usehourly.app/api/health"));
    expect(staging.elapsedMs()).toBe(10_000);
  });

  it("fails after 30 tries when only the old version answers, and names both versions", async () => {
    const staging = fakeStaging(() => healthy(OLD));
    const message = await failureOf(staging.wait());
    expect(staging.urls).toHaveLength(30);
    expect(message).toContain(`expected version ${EXPECTED} in 30 tries`);
    expect(message).toContain(`The last version that answered: ${OLD}`);
  });

  const unreachable = () => {
    throw new TypeError("fetch failed");
  };
  it.each([
    ["an answer without a version", () => healthy(), "/api/health answered 200 without a version"],
    ["a 503", () => Response.json({ ok: false }, { status: 503 }), "/api/health answered 503"],
    ["a 200 that is not JSON", () => new Response("<html>"), "/api/health could not be read: Unexpected token"],
    ["a rejected request", unreachable, "/api/health could not be read: fetch failed"],
  ])("counts %s as a failed try, never as ready", async (_, answer, cause) => {
    const staging = fakeStaging(answer);
    const message = await failureOf(staging.wait());
    expect(staging.lines).toHaveLength(30);
    expect(staging.lines[0]).toContain(`try 1: ${cause}`);
    expect(message).toContain(EXPECTED);
    expect(message).toContain("No answer carried a version");
    expect(message).toContain(cause);
  });

  it("ends within 5 minutes when every request takes its full time limit", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    const staging = fakeStaging(
      () => healthy(OLD),
      () => limit.mock.lastCall?.[0] ?? Number.POSITIVE_INFINITY,
    );
    await failureOf(staging.wait());
    expect(staging.urls).toHaveLength(30);
    expect(staging.elapsedMs()).toBeLessThanOrEqual(300_000);
  });

  it.each([undefined, "", "abc1234", "A".repeat(40), `${EXPECTED}0`])(
    "the command exits 1 and names EXPECTED_COMMIT when it is %j",
    (commit) => {
      const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH, EXPECTED_COMMIT: commit };
      const { status, stdout } = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8", timeout: 10_000 });
      expect(status).toBe(1);
      expect(stdout).toContain("::error::EXPECTED_COMMIT");
    },
  );
});
