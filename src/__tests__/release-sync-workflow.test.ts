import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

// Static checks of the sync steps in release.yml and of the shell scripts they source. The sync only runs on GitHub;
// these pin what keeps it safe: no failure fails the step, the token is masked, nothing forces a push.
const workflow = readFileSync(".github/workflows/release.yml", "utf8");
const steps = workflow.split(/\n {6}- /).slice(1);
const stepNamed = (name: string) => steps.find((step) => step.startsWith(`name: ${name}`)) ?? "";
const fail = readFileSync("scripts/release-sync-fail.sh", "utf8");
const auth = readFileSync("scripts/release-git-auth.sh", "utf8");
const issue = readFileSync("scripts/release-issue.sh", "utf8");
const syncScript = readFileSync("scripts/release-sync.mjs", "utf8");

const OPEN = "Open the sync PR";
const MERGE_SYNC = "Merge the sync PR into next";
const syncSteps = [OPEN, MERGE_SYNC];
const runOf = (name: string) => (stepNamed(name).split("\n        run: |\n")[1] ?? "").replace(/^ {10}/gm, "");
const guardOf = (name: string) =>
  stepNamed(name)
    .match(/\n {8}if: (.+)\n/)?.[1]
    .replace(/^"|"$/g, "");
/** Where the pattern first matches; a text without a match counts as "after everything". */
const firstAt = (text: string, pattern: RegExp) => {
  const at = text.search(pattern);
  return at < 0 ? Number.POSITIVE_INFINITY : at;
};

describe("both sync steps never fail the step", () => {
  it.each(syncSteps)("%s has continue-on-error and the failure trap before any git, gh or node call", (name) => {
    const step = stepNamed(name);
    const run = runOf(name);
    expect(step).toContain("continue-on-error: true");
    const sourced = run.indexOf("source scripts/release-sync-fail.sh");
    expect(sourced).toBeGreaterThanOrEqual(0);
    expect(run).toMatch(/trap 'fail_sync .*' ERR/);
    const trap = run.indexOf("trap 'fail_sync");
    expect(sourced).toBeLessThan(trap);
    expect(trap).toBeLessThan(firstAt(run, /\b(git|gh|node) /));
  });

  it.each(syncSteps)("%s gives every git, gh and release-sync call its own `|| fail_sync`", (name) => {
    const calls = runOf(name)
      .split("\n")
      .filter((line) => /git fetch|gh pr create|gh pr view|gh pr merge|scripts\/release-sync\.mjs/.test(line));
    expect(calls.length).toBeGreaterThan(0);
    for (const line of calls) expect(line, line).toContain("|| fail_sync");
  });

  it("Open the sync PR sets up the token for git before its first git command", () => {
    const run = runOf(OPEN);
    const useToken = run.indexOf("\nuse_release_token_for_git");
    expect(run).toContain("source scripts/release-git-auth.sh");
    expect(useToken).toBeGreaterThan(0);
    expect(useToken).toBeLessThan(firstAt(run, /\bgit [a-z]/));
  });

  it.each(syncSteps)("%s never writes STOP, ISSUE_TITLE or ISSUE_BODY", (name) => {
    const run = runOf(name);
    for (const written of ["STOP=1", "ISSUE_TITLE=", "ISSUE_BODY="]) expect(run).not.toContain(written);
  });

  it("opens the issue from fail_sync, ends with exit 0 and writes nothing to GITHUB_ENV", () => {
    expect(fail).toContain("Release: next not synced with main");
    expect(fail).toContain("scripts/release-issue.sh");
    expect(fail).toContain("exit 0");
    expect(fail).toContain("::error::Could not open the sync issue");
    expect(fail).not.toContain("GITHUB_ENV");
    expect(fail).toContain("sync-hand-fix");
  });
});

describe("Open the sync PR", () => {
  const run = runOf(OPEN);

  it("runs unless the run stopped or is a dry run, and opens the PR into next as the release token", () => {
    expect(guardOf(OPEN)).toBe("env.STOP != '1' && env.DRY_RUN != 'true'");
    expect(run).toMatch(/GH_TOKEN="\$RELEASE_TOKEN" gh pr create .*--base next/);
    expect(stepNamed(OPEN)).toContain("GIT_COMMITTER_EMAIL: 41898282+github-actions[bot]@users.noreply.github.com");
  });

  it("writes SYNC_SHA only after the PR exists, and an empty merge commit fails the sync first", () => {
    const write = run.indexOf("SYNC_SHA=");
    expect(write).toBeGreaterThan(run.indexOf("gh pr create"));
    expect(run.indexOf('if [ -z "$MERGE_SHA" ]')).toBeLessThan(write);
    expect(run).toMatch(/if \[ -z "\$MERGE_SHA" \]; then fail_sync "the merge commit was not found"/);
    expect(run.indexOf("use_release_token_for_git")).toBeLessThan(run.indexOf("git fetch origin main"));
    expect(run).toContain("SYNC_PR_NUMBER=");
    expect(run).toContain("SYNC_PR_URL=");
  });
});

describe(MERGE_SYNC, () => {
  const run = runOf(MERGE_SYNC);

  it("also runs after a failed deploy: its guard reads SYNC_SHA, not STOP", () => {
    const guard = guardOf(MERGE_SYNC);
    expect(guard).toBe("!cancelled() && env.DRY_RUN != 'true' && env.SYNC_SHA != ''");
    expect(guard).not.toContain("STOP");
  });

  it("polls the sync PR's checks and head, then merges exactly that SHA with a merge commit, as the release token", () => {
    expect(run).toContain("SYNC_CHECKS_TIMEOUT_MINUTES");
    expect(run).toContain("release.mjs verdict");
    expect(run).toContain("headRefOid");
    expect(run).toContain(
      'GH_TOKEN="$RELEASE_TOKEN" gh pr merge "$SYNC_PR_NUMBER" --merge --match-head-commit "$SYNC_SHA"',
    );
    expect(run).not.toContain("--squash");
    expect(run).not.toContain("refs/heads/next");
  });
});

describe("Merge the release PR", () => {
  it("squashes (main requires linear history and refuses merge commits) and merges only the checked head", () => {
    expect(stepNamed("Merge the release PR")).toContain(
      'run: gh pr merge "$PR_NUMBER" --squash --match-head-commit "$NEXT_SHA"',
    );
  });
});

describe("no force push, no leaked token", () => {
  it("never forces a push in the sync steps or in release-sync.mjs", () => {
    for (const code of [runOf(OPEN), runOf(MERGE_SYNC), syncScript]) {
      expect(code).not.toContain("--force");
      expect(code).not.toContain("--force-with-lease");
      expect(code).not.toMatch(/\+refs|\+\$\{?\w+\}?:|\+<sha>:/);
    }
  });

  it("masks the derived header value before it is exported", () => {
    const mask = auth.indexOf("::add-mask::");
    expect(mask).toBeGreaterThanOrEqual(0);
    expect(mask).toBeLessThan(auth.indexOf("export GIT_CONFIG_VALUE_0"));
    expect(auth).toContain("export GIT_CONFIG_COUNT=1");
    expect(auth).not.toContain("git config");
  });

  it("never traces or prints the token", () => {
    const texts = [runOf(OPEN), runOf(MERGE_SYNC), fail, auth, issue];
    for (const text of texts) {
      for (const banned of ["set -x", "GIT_TRACE", "GIT_CURL_VERBOSE"]) expect(text).not.toContain(banned);
      const printed = text
        .split("\n")
        .filter((line) => /^\s*(echo|printf)\b/.test(line) && /GIT_CONFIG_VALUE_0|RELEASE_TOKEN/.test(line))
        .filter((line) => !line.includes("::add-mask::"));
      expect(printed).toEqual([]);
    }
  });
});

describe("the issue script", () => {
  it("looks the open issue up by exact title with jq, and passes the body quoted", () => {
    expect(issue).toContain('jq -r --arg title "$1"');
    expect(issue).toContain('body="$2');
    expect(issue).toContain("actions/runs/$GITHUB_RUN_ID");
    expect(issue).toContain('--body "$body"');
    expect(issue).not.toContain("$ENV.ISSUE_TITLE");
  });

  it("is the only place that looks issues up, and the final step only calls it", () => {
    const final = steps.at(-1) ?? "";
    expect(final).toContain("if: always() && env.ISSUE_TITLE != '' && env.DRY_RUN != 'true'");
    expect(final).toContain('run: bash scripts/release-issue.sh "$ISSUE_TITLE" "$ISSUE_BODY"');
    expect(workflow.match(/gh issue list/g)).toBeNull();
    expect(issue.match(/gh issue list/g)).toHaveLength(1);
  });
});
