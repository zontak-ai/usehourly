// Plans which spec files each browser-test shard of ci.yml runs, so that the shards take about the same time
// (e2e/shard-weights.json, made by scripts/e2e-shard-weights.mjs):
//   node scripts/e2e-shards.mjs <shard>
// stdout: the spec files of that shard. stderr: the planned seconds of every shard and the files without a timing.
// The plan depends only on the spec files and the timings, so a job that runs again gets the same files.
// Tested by src/__tests__/e2e-shards.test.ts.

import { SHARD_JOBS } from "./e2e-proof.mjs";
import { SPEC_FOLDER, WEIGHTS_FILE } from "./e2e-shard-weights.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The spec of the `serial` project (playwright.config.ts), which only shard 1 runs (ci.yml).
const SERIAL_SPEC = "e2e/support-notice.spec.ts";
// playwright.config.ts leaves it out of the normal run.
const SWEEP_SPEC = "e2e/every-control.spec.ts";

// By code unit, not by locale, so that every machine makes the same plan.
const byPath = (a, b) => (a < b ? -1 : Number(a > b));

/** Each file's seconds; a file without a timing counts as the average of the files with more than 0 seconds. */
function secondsPerFile(files, seconds) {
  const known = files.map((file) => seconds[file]).filter((value) => value > 0);
  if (known.length === 0) throw new Error(`${WEIGHTS_FILE}: no spec file has a timing above 0 seconds`);
  const average = known.reduce((total, value) => total + value, 0) / known.length;
  return new Map(files.map((file) => [file, seconds[file] ?? average]));
}

/**
 * One `{ files, seconds }` per shard, in shard order: the serial spec goes to shard 1, then each other file, longest
 * first, to the shard with the least time so far. Throws when a shard gets no file.
 * @param {{ files: readonly string[], seconds: Readonly<Record<string, number>> }} input
 */
export function planShards({ files, seconds }) {
  const perFile = secondsPerFile([...files].sort(byPath), seconds);
  const shards = SHARD_JOBS.map(() => ({ files: /** @type {string[]} */ ([]), seconds: 0 }));
  const give = (shard, file) => {
    shard.files.push(file);
    shard.seconds += perFile.get(file);
  };
  if (perFile.has(SERIAL_SPEC)) give(shards[0], SERIAL_SPEC);
  const others = [...perFile.keys()].filter((file) => file !== SERIAL_SPEC);
  // The sort is stable: files with equal seconds stay in path order.
  for (const file of others.sort((a, b) => perFile.get(b) - perFile.get(a))) {
    // The first of equal shards stays: the lowest shard number wins a tie.
    give(
      shards.reduce((least, shard) => (shard.seconds < least.seconds ? shard : least)),
      file,
    );
  }
  const empty = shards.findIndex((shard) => shard.files.length === 0);
  // Playwright without a file argument runs the whole suite, so an empty list must never reach it.
  if (empty >= 0) throw new Error(`shard ${empty + 1} has no spec file`);
  return shards;
}

const specFilesOnDisk = () =>
  readdirSync(SPEC_FOLDER, { recursive: true, encoding: "utf8" })
    .map((path) => `${SPEC_FOLDER}/${path.replaceAll("\\", "/")}`)
    .filter((path) => path.endsWith(".spec.ts") && path !== SWEEP_SPEC);

/** The timings of the weights file; throws an error that names the file when it cannot be read or is malformed. */
function readSeconds() {
  let weights;
  try {
    weights = JSON.parse(readFileSync(WEIGHTS_FILE, "utf8"));
  } catch (error) {
    throw new Error(`${WEIGHTS_FILE}: cannot read it as JSON (${error.message})`, { cause: error });
  }
  const seconds = weights?.seconds;
  if (typeof seconds !== "object" || seconds === null || Array.isArray(seconds)) {
    throw new Error(`${WEIGHTS_FILE}: the object "seconds" is missing`);
  }
  for (const [file, value] of Object.entries(seconds)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${WEIGHTS_FILE}: seconds["${file}"] is not a number of 0 or more`);
    }
  }
  return seconds;
}

/** Prints the files of the shard `argument` names (1 to the number of shards), and the whole plan to stderr. */
function printShard(argument) {
  const numbers = SHARD_JOBS.map((_, index) => String(index + 1));
  if (!numbers.includes(argument)) {
    throw new Error(
      `the shard number must be 1 to ${numbers.length}, got ${argument ?? "none"} (node scripts/e2e-shards.mjs <shard>)`,
    );
  }
  const files = specFilesOnDisk();
  const seconds = readSeconds();
  const shards = planShards({ files, seconds });
  const planned = shards.map((shard, index) => `shard ${index + 1}: ${shard.seconds.toFixed(1)} s`);
  const untimed = files.filter((file) => seconds[file] === undefined).sort(byPath);
  console.error(`Planned time: ${planned.join(", ")}`);
  console.error(`Spec files without a timing: ${untimed.join(", ") || "none"}`);
  console.log(shards[Number(argument) - 1].files.join("\n"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    printShard(process.argv[2]);
  } catch (error) {
    console.error(`e2e-shards: ${error.message}`);
    process.exit(1);
  }
}
