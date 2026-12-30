import { afterEach, describe, expect, it } from "vitest";

import {
  auditReport,
  closeFakeGithubs,
  EFFECT,
  fakeGithub,
  openSecurityIssue,
  REPO,
  runNight,
} from "./helpers/fake-github";
import { readFileSync } from "node:fs";
import vm from "node:vm";

/**
 * The audit watch's safety: it sees every open audit-watch issue (paging, pull requests and hand-written issues
 * skipped), never closes anything after an incomplete audit, fails loudly on a GitHub error, and its workflow keeps
 * the narrow triggers and permissions. Also which events run each job of security.yml: the audit must not hold a
 * release or its sync pull request. Nothing leaves 127.0.0.1.
 */
afterEach(closeFakeGithubs);

const EFFECT_ISSUE_BODY = "npm audit reports effect.\n\n<!-- audit-watch pkg=effect ids=1101 -->";
const PAGE_SIZE = 100;

describe("audit watch: which issues it touches", () => {
  it("leaves a hand-written security issue and a security pull request alone on a clean audit", async () => {
    const handWritten = openSecurityIssue(5, "Rotate the session secret.");
    const pullRequest = openSecurityIssue(6, "Bump effect. <!-- not audit-watch -->", {
      pull_request: { url: "https://example.test/pull/6" },
    });
    const prWithMarker = openSecurityIssue(8, EFFECT_ISSUE_BODY, { pull_request: { url: "https://example.test/8" } });
    const { apiUrl, writes } = await fakeGithub({ issues: [handWritten, pullRequest, prWithMarker] });

    await runNight(apiUrl, auditReport());
    expect(writes()).toEqual([]);
  });

  it("pages through 100 issues per page and closes the effect issue it finds on page 2", async () => {
    const others = Array.from({ length: PAGE_SIZE }, (_, i) => openSecurityIssue(1000 + i, `Hand-written ${i}.`));
    const effectIssue = openSecurityIssue(2000, EFFECT_ISSUE_BODY);
    const { apiUrl, world, writes } = await fakeGithub({ issues: [...others, effectIssue] });

    await runNight(apiUrl, auditReport());
    const listing = world.seen.filter((r) => r.method === "GET" && r.path === "/issues");
    expect(listing.map((r) => r.query.toString())).toEqual([
      "state=open&labels=security&per_page=100&page=1",
      "state=open&labels=security&per_page=100&page=2",
    ]);
    expect(writes().map((r) => `${r.method} ${r.path}`)).toEqual(["POST /issues/2000/comments", "PATCH /issues/2000"]);
    expect(writes()[1]?.body).toEqual({ state: "closed" });
  });
});

describe("audit watch: failures stop the run", () => {
  it("rejects naming the audit step when the audit is not JSON, and writes nothing", async () => {
    const { apiUrl, world, writes } = await fakeGithub({ issues: [openSecurityIssue(9, EFFECT_ISSUE_BODY)] });

    await expect(runNight(apiUrl, "npm ERR! network request to registry failed")).rejects.toThrow(
      /^audit step: npm audit gave no parseable JSON/,
    );
    await expect(runNight(apiUrl, JSON.stringify({ error: { code: "ENOTFOUND" } }))).rejects.toThrow(/^audit step:/);
    expect(writes()).toEqual([]);
    expect(world.seen).toEqual([]);
    expect(world.issues[0]?.state).toBe("open");
  });

  it("fails naming the package and status 500 when creating the issue fails", async () => {
    const { apiUrl, world } = await fakeGithub();
    world.failures.set("POST /issues", 500);

    await expect(runNight(apiUrl, auditReport(EFFECT))).rejects.toThrow(
      "create issue failed for effect: HTTP status 500",
    );
    expect(world.issues).toEqual([]);
  });
});

/** The fields of GitHub's `github` context that the job conditions of security.yml read. */
type Run = {
  event_name: string;
  base_ref: string;
  head_ref: string;
  event: { pull_request?: { head: { repo: { full_name: string } | null } } };
};

/** A pull request event; `headRepo` is null when the fork it came from was deleted. */
const pullRequestRun = (head: string, base: string, headRepo: string | null = REPO): Run => ({
  event_name: "pull_request",
  base_ref: base,
  head_ref: head,
  event: { pull_request: { head: { repo: headRepo === null ? null : { full_name: headRepo } } } },
});

/** Whether the one-line `if:` of this job in security.yml lets the job run. */
function jobRuns(job: string, run: Run): boolean {
  const workflow = readFileSync(".github/workflows/security.yml", "utf8");
  const block = workflow.split(new RegExp(`^ {2}${job}:\\n`, "m"))[1]?.split(/^ {2}\S/m)[0];
  const condition = block?.match(/^ {4}if: (.+)$/m)?.[1];
  if (!condition) throw new Error(`security.yml: job ${job} has no one-line if:`);
  // GitHub reads a missing property as empty, but JavaScript throws: so every `.` becomes `?.`.
  return vm.runInNewContext(condition.replaceAll(".", "?."), {
    github: { repository: REPO, ...run },
    startsWith: (text: string, prefix: string) => text.startsWith(prefix),
  });
}

describe("the security workflow", () => {
  it.each([
    ["the release, next into main", pullRequestRun("next", "main"), false],
    ["this repository's sync into next", pullRequestRun("release-sync/9", "next"), false],
    ["a fork's release-sync/9 into next", pullRequestRun("release-sync/9", "next", "someone/usehourly"), true],
    ["release-sync/9 of a deleted fork into next", pullRequestRun("release-sync/9", "next", null), true],
    ["an ordinary branch into next", pullRequestRun("forge/J-1", "next"), true],
    ["release-sync/9 into another branch", pullRequestRun("release-sync/9", "feature"), true],
  ])("on %s: decides on the audit and reviews the new dependencies", (_name, run, audits) => {
    expect(jobRuns("audit", run)).toBe(audits);
    expect(jobRuns("dependency-review", run)).toBe(true);
  });

  it.each(["schedule", "workflow_dispatch"])("runs the audit on %s, which has no pull request", (event_name) => {
    expect(jobRuns("audit", { event_name, base_ref: "", head_ref: "", event: {} })).toBe(true);
  });

  it("starts on every pull request: the trigger has no filter", () => {
    const security = readFileSync(".github/workflows/security.yml", "utf8");
    expect(security).toMatch(/^ {2}pull_request:\n(?! {4})/m);
  });
});

describe("the audit watch workflow", () => {
  const workflow = readFileSync(".github/workflows/audit-watch.yml", "utf8");
  const security = readFileSync(".github/workflows/security.yml", "utf8");
  const pins = (text: string) => text.match(/uses: \S+@[0-9a-f]{40} # v[\d.]+/g) ?? [];

  it("runs nightly at 07:00 UTC or by hand, never on push or pull request", () => {
    expect(workflow).toContain('- cron: "0 7 * * *"');
    expect(workflow).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(workflow).not.toMatch(/^\s*push:/m);
    expect(workflow).not.toMatch(/^\s*pull_request:/m);
  });

  it("has only contents: read and issues: write, and uses no secret but GITHUB_TOKEN", () => {
    const permissions = workflow
      .match(/^permissions:\n((?: {2}.+\n)+)/m)?.[1]
      .trim()
      .split(/\n\s*/);
    expect(permissions).toEqual(["contents: read", "issues: write"]);
    expect(workflow.match(/secrets\.\w+/g)).toEqual(["secrets.GITHUB_TOKEN"]);
  });

  it("checks out next with the same pinned actions as security.yml and runs the watch script", () => {
    expect(workflow).toMatch(/with:\n {10}ref: next\n/);
    expect(pins(workflow)).toEqual(pins(security).slice(0, 2));
    // Names and a full commit only: an update of the pins must not need a change here.
    expect(pins(workflow)).toEqual([
      expect.stringMatching(/^uses: actions\/checkout@[0-9a-f]{40} # v/),
      expect.stringMatching(/^uses: actions\/setup-node@[0-9a-f]{40} # v/),
    ]);
    expect(workflow).toContain("run: npm ci --ignore-scripts");
    expect(workflow).toContain("run: node scripts/audit-watch.mjs");
    expect(workflow).toContain("concurrency: audit-watch");
  });
});
