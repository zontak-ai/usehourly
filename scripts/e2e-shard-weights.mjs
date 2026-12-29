// Turns the browser-test timings CI keeps (artifact `e2e-timings-<shard>`, one Playwright results.json per shard) into
// e2e/shard-weights.json: how many seconds each spec file takes, so the CI shards can be planned by time, not by count.
//   node scripts/e2e-shard-weights.mjs <results.json> [<results.json> ...]
// To refresh the file, take five green runs of `next` (`gh run list --branch next --workflow CI --status success`),
// whose shards really ran (a run that reused an earlier result has no `e2e-timings-*` artifacts),
// download each one's timings into its own folder, then run the script on all of them:
//   gh run download <id> -p 'e2e-timings-*' -D timings/<id>
//   node scripts/e2e-shard-weights.mjs timings/*/e2e-timings-*/results.json
// Commit the result. The numbers must come from real CI runs: a laptop is about twice as fast as the CI machine.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The committed timings, `{ "seconds": { "<spec file>": <seconds> } }`; scripts/e2e-shards.mjs plans with them. */
export const WEIGHTS_FILE = "e2e/shard-weights.json";
/** The folder of the browser tests; the keys of the timings start with it. */
export const SPEC_FOLDER = "e2e";
const MS_PER_TENTH_OF_SECOND = 100;

// Every spec of one results.json, however deep its suite is nested (a file, then each `describe` inside it).
const specsOf = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specsOf)];

// The time one spec took: every project it ran on (desktop, phone) and every attempt (a retry costs CI time too).
const millisecondsOf = (spec) =>
  (spec.tests ?? [])
    .flatMap((test) => test.results ?? [])
    .reduce((total, attempt) => total + (attempt.duration ?? 0), 0);

// Milliseconds per spec file in one results.json. Only `*.spec.ts` files: the shared-account setup is not a shard's own.
const fileMilliseconds = (result) => {
  const totals = new Map();
  for (const spec of (result.suites ?? []).flatMap(specsOf)) {
    if (!spec.file?.endsWith(".spec.ts")) continue;
    const path = `${SPEC_FOLDER}/${spec.file.replaceAll("\\", "/")}`;
    totals.set(path, (totals.get(path) ?? 0) + millisecondsOf(spec));
  }
  return totals;
};

/**
 * From Playwright results.json objects (one per shard per CI run), the seconds each spec file takes: the sum of all
 * its tests' durations (desktop, phone and retries), averaged over the results it appears in. A file runs in one shard
 * per run, so that is its average per run. Returns `{ "e2e/<file>.spec.ts": seconds }` with one decimal, keys sorted.
 */
export function weightsFromResults(results) {
  const perFile = new Map();
  for (const result of results) {
    for (const [path, milliseconds] of fileMilliseconds(result)) {
      perFile.set(path, [...(perFile.get(path) ?? []), milliseconds]);
    }
  }
  const seconds = {};
  for (const path of [...perFile.keys()].sort()) {
    const runs = perFile.get(path);
    const average = runs.reduce((total, milliseconds) => total + milliseconds, 0) / runs.length;
    seconds[path] = Math.round(average / MS_PER_TENTH_OF_SECOND) / 10;
  }
  return seconds;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error("Usage: node scripts/e2e-shard-weights.mjs <results.json> [<results.json> ...]");
    process.exit(1);
  }
  const seconds = weightsFromResults(paths.map((path) => JSON.parse(readFileSync(path, "utf8"))));
  if (Object.keys(seconds).length === 0) {
    console.error(`No spec file timings in ${paths.length} results file(s): ${WEIGHTS_FILE} is kept as it is.`);
    process.exit(1);
  }
  writeFileSync(WEIGHTS_FILE, `${JSON.stringify({ seconds }, null, 2)}\n`);
  console.log(`${WEIGHTS_FILE}: ${Object.keys(seconds).length} spec files from ${paths.length} results file(s)`);
}
