import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The sync after a squash release (scripts/release-sync.mjs), against real git repos in a temp folder: a bare
// "GitHub" and a clone, local paths only.
import { prepareSync } from "../../scripts/release-sync.mjs";
import { gitVariableNames } from "./helpers/git-env";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};
const MESSAGE = "Sync next with main after release #599 (keeps next's content exactly)";

type Result = { status: string; commit?: string; reason?: string };

let root = "";
let bare = "";
let clone = "";

const git = (args: string[], cwd = clone) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...IDENTITY } }).trim();

function commitFile(path: string, text: string, message: string) {
  mkdirSync(join(clone, "docs"), { recursive: true });
  writeFileSync(join(clone, path), text);
  git(["add", path]);
  git(["commit", "-m", message]);
  return git(["rev-parse", "HEAD"]);
}

/** B on main; next = B plus a change; main = a squash commit of next's tree on B (so next never contains it). */
function setUpSquashRelease() {
  git(["init", "--bare", "-b", "main", bare], root);
  git(["init", "-b", "main", clone], root);
  git(["remote", "add", "origin", bare]);
  const base = commitFile("docs/operations.md", "base\n", "B");
  git(["checkout", "-b", "next"]);
  const next = commitFile("docs/operations.md", "changed\n", "ticket");
  git(["checkout", "main"]);
  git(["checkout", "next", "--", "docs/operations.md"]);
  git(["commit", "-m", "Release (squash)"]);
  const main = git(["rev-parse", "HEAD"]);
  git(["push", "origin", "main", "next"]);
  return { base, next, main };
}

const remoteRef = (ref: string) => git(["rev-parse", ref], bare);

/** What GitHub does when the workflow merges the sync PR with a merge commit: next gets a merge of itself and the sync. */
function mergeSyncIntoNext(sync: string) {
  git(["fetch", "origin"]);
  git(["checkout", "-B", "next", "origin/next"]);
  git(["merge", "--no-ff", "--no-edit", sync]);
  git(["push", "origin", "next"]);
  return git(["rev-parse", "HEAD"]);
}

/** A squash release of next into main, as the workflow does it: true when git merges main and next with no conflict. */
function squashReleaseIsClean() {
  git(["fetch", "origin"]);
  git(["checkout", "-B", "main", "origin/main"]);
  const merged = spawnSync("git", ["merge", "--squash", "origin/next"], { cwd: clone, encoding: "utf8" });
  return merged.status === 0;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "release-sync-"));
  bare = join(root, "origin.git");
  clone = join(root, "clone");
  // Every run starts as inside a git hook (a missing path, so the real repo is never touched), then drops it.
  vi.stubEnv("GIT_DIR", join(root, "hook-git-dir"));
  for (const key of gitVariableNames(process.env)) vi.stubEnv(key, undefined);
  // The script under test runs git with the process environment, as the workflow does.
  vi.stubEnv("GIT_AUTHOR_NAME", IDENTITY.GIT_AUTHOR_NAME);
  vi.stubEnv("GIT_AUTHOR_EMAIL", IDENTITY.GIT_AUTHOR_EMAIL);
  vi.stubEnv("GIT_COMMITTER_NAME", IDENTITY.GIT_COMMITTER_NAME);
  vi.stubEnv("GIT_COMMITTER_EMAIL", IDENTITY.GIT_COMMITTER_EMAIL);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("sync after squash", () => {
  it("pushes a merge commit with next's tree and the parents next, main; merged into next, it brings main in", () => {
    const { next, main } = setUpSquashRelease();
    const prepared = prepareSync({ next, main, pr: 599, remote: "origin", cwd: clone }) as Result;
    expect(prepared.status).toBe("prepared");
    const commit = prepared.commit as string;
    expect(remoteRef("refs/heads/release-sync/599")).toBe(commit);
    expect(git(["rev-parse", `${commit}^{tree}`])).toBe(git(["rev-parse", `${next}^{tree}`]));
    expect(git(["rev-list", "--parents", "-n1", commit])).toBe(`${commit} ${next} ${main}`);
    expect(git(["log", "-1", "--format=%B", commit])).toBe(MESSAGE);

    const synced = mergeSyncIntoNext(commit);
    expect(remoteRef("refs/heads/next")).toBe(synced);
    expect(git(["rev-parse", `${synced}^{tree}`])).toBe(git(["rev-parse", `${next}^{tree}`]));
    expect(git(["merge-base", "--is-ancestor", main, synced])).toBe("");
  });

  it("refuses and pushes nothing when git cannot build the commit", () => {
    const { next } = setUpSquashRelease();
    // A "main" that is not a commit makes commit-tree fail: the sync is refused with git's own first line.
    const result = prepareSync({ next, main: "0".repeat(40), pr: 599, remote: "origin", cwd: clone }) as Result;
    expect(result.status).toBe("refused");
    expect(result.reason).toMatch(/\S/);
    expect(() => remoteRef("refs/heads/release-sync/599")).toThrow();
  });
});

describe("next moved", () => {
  function moveNextAfterPrepare() {
    const { next, main } = setUpSquashRelease();
    const { commit } = prepareSync({ next, main, pr: 599, remote: "origin", cwd: clone }) as Result;
    git(["checkout", "next"]);
    const moved = commitFile("docs/other.md", "another ticket\n", "another ticket");
    git(["push", "origin", "next"]);
    return { next, commit: commit as string, moved };
  }

  it("merging the sync PR still works: next keeps its newest content and gains main as an ancestor", () => {
    const { commit, moved } = moveNextAfterPrepare();
    const main = remoteRef("refs/heads/main");
    const synced = mergeSyncIntoNext(commit);
    expect(git(["rev-list", "--parents", "-n1", synced])).toBe(`${synced} ${moved} ${commit}`);
    expect(git(["rev-parse", `${synced}^{tree}`])).toBe(git(["rev-parse", `${moved}^{tree}`]));
    expect(git(["merge-base", "--is-ancestor", main, synced])).toBe("");
  });

  it("the next squash release merges with no conflict after the sync, and conflicts without it", () => {
    const { commit } = moveNextAfterPrepare();
    // A later ticket on next edits the same line the last release shipped.
    const laterTicket = (text: string) => {
      git(["fetch", "origin"]);
      git(["checkout", "-B", "next", "origin/next"]);
      commitFile("docs/operations.md", text, "later ticket");
      git(["push", "origin", "next"]);
    };

    laterTicket("changed again\n");
    expect(squashReleaseIsClean()).toBe(false);
    git(["reset", "--hard", "origin/main"]);

    mergeSyncIntoNext(commit);
    laterTicket("changed a third time\n");
    expect(squashReleaseIsClean()).toBe(true);
  });

  it("exits 1 with a message when an option is missing", () => {
    const run = spawnSync(process.execPath, ["scripts/release-sync.mjs", "prepare", "--next", "abc"], {
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--main");
  });
});

describe("the sync texts in release.mjs", () => {
  const cli = (args: string[]) =>
    execFileSync(process.execPath, ["scripts/release.mjs", ...args], { encoding: "utf8" }).trimEnd();

  it("prints the sync message", () => {
    expect(cli(["sync-message", "599"])).toBe(MESSAGE);
  });

  it("prints a one-line hand fix that quotes the message with double quotes", () => {
    const fix = cli(["sync-hand-fix", "599"]);
    expect(fix).not.toContain("\n");
    expect(fix).toContain(`-m "${MESSAGE}"`);
    expect(fix).toContain("release-sync/599");
    expect(fix).toContain("merge it with a merge commit (never a squash)");
    expect(fix).not.toContain("refs/heads/next");
    expect(fix).not.toContain("-m 'Sync");
  });
});
