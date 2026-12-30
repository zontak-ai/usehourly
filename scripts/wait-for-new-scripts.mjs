// Runs in the `deploy` job (ci.yml) after the health wait and before the smoke test. Right after a deploy the live
// pages can still ask for script files that answer 404 (an old page asking for the old version's files, or this
// version's files not served yet), and the smoke test would fail a good release. This waits until every public
// page asks only for this build's script files and each answers 200, and logs which of the two causes it saw.
// It never fails the job: when time runs out it warns, and the smoke test decides.
//
//   node scripts/wait-for-new-scripts.mjs        (reads APP_URL; this build's files are in .open-next/assets)
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The same public pages the smoke test opens first (e2e/smoke/production.spec.ts). */
const PUBLIC_PAGES = ["/", "/auth/v2/login", "/auth/v2/register", "/help", "/privacy"];
const WAIT_TRIES = 30;
export const WAIT_MS = 10_000;
const BUILT_ASSETS_DIR = ".open-next/assets";
const GIVE_UP_WARNING =
  "::warning::The new version's script files were not all served after 5 minutes; the smoke test decides";
const SCRIPT_SRC = /<script\b[^>]*?\ssrc=["']([^"']+)["']/gi;

/**
 * The unique same-site `/_next/static/….js` paths the page's `<script src=…>` tags ask for, without any query
 * string. Scripts from other hosts are left out. Returns `[]` when there are none.
 * @param {string} html
 * @returns {string[]}
 */
export function scriptPathsOf(html) {
  const paths = new Set();
  for (const match of html.matchAll(SCRIPT_SRC)) {
    const path = match[1].split(/[?#]/)[0];
    if (path.startsWith("/_next/static/") && path.endsWith(".js")) paths.add(path);
  }
  return [...paths];
}

/** Whether the script file is part of this build's output folder. */
function isInBuild(builtAssetsDir, path) {
  try {
    return existsSync(join(builtAssetsDir, decodeURIComponent(path)));
  } catch {
    return existsSync(join(builtAssetsDir, path));
  }
}

/** What is wrong with one script file, in words, or `undefined` when it is this build's file and answers 200. */
function scriptProblemOf({ isNew, status }) {
  if (!isNew) return `not in this build (old page), answered ${status}`;
  if (status !== 200) return `in this build, answered ${status} (new file not served yet)`;
  return undefined;
}

/** One pass over the public pages: one line per page that does not answer 200 and per bad script file. */
async function problemsOnce({ baseUrl, builtAssetsDir, fetch }) {
  const problems = [];
  const statusOf = new Map();
  for (const page of PUBLIC_PAGES) {
    const response = await fetch(new URL(page, baseUrl).href, { cache: "no-store" });
    if (response.status !== 200) {
      problems.push(`${page} answered ${response.status}`);
      continue;
    }
    for (const path of scriptPathsOf(await response.text())) {
      if (!statusOf.has(path)) {
        statusOf.set(path, (await fetch(new URL(path, baseUrl).href, { cache: "no-store" })).status);
      }
      const problem = scriptProblemOf({ isNew: isInBuild(builtAssetsDir, path), status: statusOf.get(path) });
      if (problem) problems.push(`${page} asks for ${path}: ${problem}`);
    }
  }
  return problems;
}

/**
 * The bounded wait: up to WAIT_TRIES tries, WAIT_MS apart, until `findProblems` returns no problem. `log` gets each
 * line as it is made. Throws when `findProblems` throws.
 * @param {{ findProblems: () => Promise<string[]>, readyLine: string,
 *   sleep: (ms: number) => Promise<void>, log?: (line: string) => void }} options
 * @returns {Promise<{ isReady: boolean, tries: number, lines: string[] }>}
 */
export async function waitUntilNoProblems({ findProblems, readyLine, sleep, log }) {
  const lines = [];
  const note = (line) => {
    lines.push(line);
    log?.(line);
  };
  for (let tries = 1; tries <= WAIT_TRIES; tries++) {
    const problems = await findProblems();
    if (problems.length === 0) {
      note(`try ${tries}: ${readyLine}`);
      return { isReady: true, tries, lines };
    }
    for (const problem of problems) note(`try ${tries}: ${problem}`);
    if (tries < WAIT_TRIES) await sleep(WAIT_MS);
  }
  return { isReady: false, tries: WAIT_TRIES, lines };
}

/**
 * Waits (`waitUntilNoProblems`) until every public page answers 200 and asks only for script files that are in
 * `builtAssetsDir` and answer 200. Throws when `fetch` throws.
 * @param {{ baseUrl: string, builtAssetsDir: string, fetch: typeof globalThis.fetch,
 *   sleep: (ms: number) => Promise<void>, log?: (line: string) => void }} options
 */
export function waitForNewScripts({ baseUrl, builtAssetsDir, fetch, sleep, log }) {
  return waitUntilNoProblems({
    findProblems: () => problemsOnce({ baseUrl, builtAssetsDir, fetch }),
    readyLine: "every public page asks for this build's script files and each answered 200",
    sleep,
    log,
  });
}

async function main() {
  try {
    const result = await waitForNewScripts({
      baseUrl: process.env.APP_URL ?? "",
      builtAssetsDir: BUILT_ASSETS_DIR,
      fetch: globalThis.fetch,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log: (line) => console.log(line),
    });
    if (!result.isReady) console.log(GIVE_UP_WARNING);
  } catch (error) {
    console.log(`Could not check the script files on ${process.env.APP_URL}: ${error?.message ?? error}`);
    console.log(GIVE_UP_WARNING);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
