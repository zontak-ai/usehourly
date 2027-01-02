// Runs one command of a count (scripts/waver-repeat.mjs count). The command gets no token of the job and no GITHUB_ENV,
// it has a time limit, and no process stays running after it: the later steps of the release job, which get its keys,
// run on the same machine.
//   node scripts/counted-command.mjs <seconds> <command> [args]   what runAsRoot has root run: the command in a process
//                                                                group of its own, which gets SIGKILL at the limit
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

/** A command that has its own time limit is killed only when it has not ended this much later. */
export const BACKSTOP_MS = 60_000;
const PAST_LIMIT = "passed its time limit";
/** The exit status of the command line at its limit. */
const LIMIT_STATUS = 124;
const MAX_KILL_PASSES = 5;
const KILL_PASS_PAUSE_MS = 100;

/**
 * Linux: the processes whose working folder is in `folder`, also those that left their parent's process group. A process
 * that changed its working folder to a place outside is not found.
 */
function processesIn(folder) {
  if (!existsSync("/proc") || !existsSync(folder)) return [];
  const root = realpathSync(folder);
  return readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((pid) => {
      try {
        const cwd = readlinkSync(`/proc/${pid}/cwd`);
        return cwd === root || cwd.startsWith(`${root}/`);
      } catch (error) {
        // The process has ended, or it is another user's. The only processes of another user that a count starts are
        // those of runAsRoot, which root itself ends.
        if (["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code)) return false;
        throw error;
      }
    })
    .map(Number);
}

/** More than one pass: a process can start another one between the listing and its end. */
function killProcessesIn(folder) {
  let running = processesIn(folder);
  for (let pass = 0; pass < MAX_KILL_PASSES && running.length > 0; pass++) {
    for (const pid of running) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, KILL_PASS_PAUSE_MS);
    running = processesIn(folder);
  }
  if (running.length > 0) console.error(`count: processes still run in ${folder}: ${running.join(", ")}`);
}

/** Why a command did not end by itself, or undefined when it did. */
function problemOf(error, signal) {
  if (error?.code === "ETIMEDOUT") return PAST_LIMIT;
  if (error) return `could not start: ${error.message}`;
  return signal ? `was ended by ${signal}` : undefined;
}

/** Runs `command` as the runner's user, its output on stderr. */
export function runCounted(command, args, { folder, cwd = folder, timeoutMs }) {
  const { PATH, HOME, CI, TMPDIR } = process.env;
  try {
    const { error, status, signal } = spawnSync(command, args, {
      cwd,
      env: { PATH, HOME, CI, TMPDIR },
      stdio: ["ignore", 2, 2],
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    return { status, signal, problem: problemOf(error, signal) };
  } finally {
    killProcessesIn(folder);
  }
}

/**
 * Runs `command` as root, under a time limit that root enforces: the runner's user can neither list nor end the
 * processes of root, so a limit of this script alone would leave them running. Not GNU `timeout`: other implementations
 * of it end only the command itself, not what the command started.
 */
export function runAsRoot(command, args, { folder, timeoutMs }) {
  const seconds = Math.ceil(timeoutMs / 1000);
  const self = fileURLToPath(import.meta.url);
  const limited = ["-n", process.execPath, self, String(seconds), command, ...args];
  const run = runCounted("sudo", limited, { folder, timeoutMs: seconds * 1000 + BACKSTOP_MS });
  return run.status === LIMIT_STATUS ? { ...run, problem: PAST_LIMIT } : run;
}

/** Ends the process group of the command at the limit, and what is left of it when the command has ended. */
function runWithinLimit([secondsText, command, ...args]) {
  const seconds = Number(secondsText);
  if (!Number.isInteger(seconds) || seconds <= 0 || !command) throw new Error("Usage: <seconds> <command> [args]");
  const child = spawn(command, args, { stdio: "inherit", detached: true });
  const endGroup = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  };
  let isPastLimit = false;
  const timer = setTimeout(() => {
    isPastLimit = true;
    endGroup();
  }, seconds * 1000);
  child.on("error", (error) => {
    clearTimeout(timer);
    console.error(`count: could not start ${command}: ${error.message}`);
    process.exitCode = 1;
  });
  child.on("exit", (status, signal) => {
    clearTimeout(timer);
    endGroup();
    if (signal && !isPastLimit) console.error(`count: ${command} was ended by ${signal}`);
    process.exitCode = isPastLimit ? LIMIT_STATUS : (status ?? 1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runWithinLimit(process.argv.slice(2));
}
