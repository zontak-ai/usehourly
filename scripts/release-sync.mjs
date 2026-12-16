// The sync that follows a squash release (.github/workflows/release.yml, "Open the sync PR" and "Merge the sync PR
// into next"). A squash commit on main is not an ancestor of next, so the next release PR would conflict. The sync is
// one merge commit with next's exact tree and the parents next and main. It goes to a branch and a PR into next (next's
// ruleset needs checks on the PR); the workflow then merges that PR with a merge commit, which works even when next
// moved meanwhile. Nothing here forces a push.
//   node scripts/release-sync.mjs prepare --next <sha> --main <sha> --pr <number> [--remote origin]
// Prints `prepared <sha>` (exit 0), `refused: <reason>` (exit 2); any other error exits 1.

import { syncMessage } from "./release.mjs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const git = (args, cwd) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The first line of a failed git command's stderr, or its message when it printed none. */
function firstLine(error) {
  const text = String(error.stderr || error.message || error).trim();
  return text.split("\n")[0] || "git failed";
}

/**
 * Builds the sync commit (next's tree, parents next then main) and pushes it to `release-sync/<pr>` on the remote.
 * Returns `{ status: "prepared", commit }`, or `{ status: "refused", reason }` when the trees differ or the push fails.
 * @param {{ next: string, main: string, pr: number | string, remote: string, cwd?: string }} options
 */
export function prepareSync({ next, main, pr, remote, cwd }) {
  try {
    const tree = git(["rev-parse", `${next}^{tree}`], cwd);
    const commit = git(["commit-tree", tree, "-p", next, "-p", main, "-m", syncMessage(pr)], cwd);
    try {
      git(["diff", "--quiet", next, commit], cwd);
    } catch {
      return { status: "refused", reason: "tree differs" };
    }
    git(["push", remote, `${commit}:refs/heads/release-sync/${pr}`], cwd);
    return { status: "prepared", commit };
  } catch (error) {
    return { status: "refused", reason: firstLine(error) };
  }
}

const OPTIONS = {
  next: { type: "string" },
  main: { type: "string" },
  pr: { type: "string" },
  remote: { type: "string", default: "origin" },
};

const COMMANDS = {
  prepare: { needs: ["next", "main", "pr"], run: prepareSync },
};

function main(argv) {
  const [command, ...rest] = argv;
  const spec = COMMANDS[command];
  if (!spec) {
    console.error(`Unknown command "${command}". Commands: ${Object.keys(COMMANDS).join(", ")}`);
    return 1;
  }
  const { values } = parseArgs({ args: rest, options: OPTIONS });
  const missing = spec.needs.filter((name) => !values[name]);
  if (missing.length > 0) {
    console.error(`${command} needs ${missing.map((name) => `--${name}`).join(", ")}`);
    return 1;
  }
  const result = spec.run(values);
  if (result.status === "refused") {
    console.log(`refused: ${result.reason}`);
    return 2;
  }
  console.log(`${result.status} ${result.commit}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`release-sync failed: ${error.message}`);
    process.exitCode = 1;
  }
}
