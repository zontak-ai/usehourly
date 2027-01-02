import { describe, expect, it } from "vitest";

import {
  addedMigrations,
  checksVerdict,
  GUARDED_SPECS,
  heldIssueBody,
  MAX_LISTED_COMMITS,
  newWaveringIssues,
  RELEASE_ISSUE_TITLES,
  releaseAction,
  releaseBody,
  resolvedIssues,
  secondTryDecision,
  syncHandFix,
  unplannedIssue,
  waveringIssues,
} from "../../scripts/release.mjs";
import {
  checkRun,
  ECONNRESET_LINE,
  FAILED_TITLE,
  JOB_ID,
  jobUrl,
  PR_1234_CHECKS,
  PR_1234_OWN_RUNS,
  PR_1234_PUSH_CHECKS,
  PR_1234_PUSH_RUN,
  playwrightReport,
  RUN_ID,
} from "./helpers/held-release";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const run = (name: string, status: string, conclusion: string | null = null) => ({
  workflowName: "CI",
  name,
  status,
  conclusion,
});
const commitStatus = (context: string, state: string) => ({ context, state });

describe("which migrations a release would add", () => {
  it("lists only files added under migrations/", () => {
    expect(addedMigrations(["A\tmigrations/0042_x.sql", "M\tsrc/a.ts"])).toEqual(["migrations/0042_x.sql"]);
  });

  it("is empty for a changed migration that already shipped, or files outside migrations/", () => {
    expect(addedMigrations(["M\tmigrations/0001_init.sql"])).toEqual([]);
    expect(addedMigrations(["A\tsrc/new.ts", "D\tdocs/old.md"])).toEqual([]);
    expect(addedMigrations([])).toEqual([]);
  });
});

describe("what a release run does", () => {
  it("skips when next has nothing new, with or without added migrations", () => {
    expect(releaseAction({ hasChanges: false, addedMigrations: [] })).toBe("skip");
    expect(releaseAction({ hasChanges: false, addedMigrations: ["migrations/0042_x.sql"] })).toBe("skip");
  });

  it("releases when there are changes, with or without an added migration", () => {
    expect(releaseAction({ hasChanges: true, addedMigrations: [] })).toBe("release");
    expect(releaseAction({ hasChanges: true, addedMigrations: ["migrations/0042_x.sql"] })).toBe("release");
  });
});

describe("the verdict on the release PR's checks", () => {
  it("is green when every run ended success, neutral or skipped (gh prints them upper case)", () => {
    expect(
      checksVerdict([
        run("a", "completed", "success"),
        run("b", "completed", "neutral"),
        run("c", "completed", "skipped"),
      ]),
    ).toBe("green");
    expect(checksVerdict([run("a", "COMPLETED", "SUCCESS"), commitStatus("b", "SUCCESS")])).toBe("green");
  });

  it("is red when any run failed, was cancelled or timed out, even while others still run", () => {
    for (const conclusion of ["failure", "cancelled", "timed_out", "FAILURE"]) {
      expect(checksVerdict([run("a", "completed", "success"), run("b", "completed", conclusion)])).toBe("red");
    }
    expect(checksVerdict([run("a", "in_progress"), run("b", "completed", "failure")])).toBe("red");
    expect(checksVerdict([commitStatus("a", "ERROR")])).toBe("red");
  });

  it("is pending while any run is queued or in progress and none is red", () => {
    expect(checksVerdict([run("a", "completed", "success"), run("b", "queued")])).toBe("pending");
    expect(checksVerdict([run("a", "IN_PROGRESS"), run("b", "completed", "skipped")])).toBe("pending");
    expect(checksVerdict([commitStatus("a", "PENDING")])).toBe("pending");
  });

  it("is pending, never green, when there are no checks yet", () => {
    expect(checksVerdict([])).toBe("pending");
  });
});

describe("#1212: only the newest entry of each check counts", () => {
  const EARLIER = "2026-12-26T14:50:00Z";
  const LATER = "2026-12-26T18:55:00Z";
  const e2e = (conclusion: string, startedAt?: string) => ({
    ...run("e2e 1/4", "COMPLETED", conclusion),
    startedAt,
  });
  /** The verdict on the list as given and reversed: the order must not matter. */
  const bothOrders = (checks: object[]) => [checksVerdict(checks), checksVerdict([...checks].reverse())];

  it("is green when a newer success replaced a failure, and red when a newer failure replaced a success", () => {
    expect(bothOrders([e2e("FAILURE", EARLIER), e2e("SUCCESS", LATER)])).toEqual(["green", "green"]);
    expect(bothOrders([e2e("SUCCESS", EARLIER), e2e("FAILURE", LATER)])).toEqual(["red", "red"]);
  });

  it.each(["QUEUED", "IN_PROGRESS"])("is pending while the newer run is %s", (status) => {
    const newer = { ...run("e2e 1/4", status), startedAt: LATER };
    expect(bothOrders([e2e("FAILURE", EARLIER), newer])).toEqual(["pending", "pending"]);
  });

  it.each([
    ["absent", {}],
    ["null", { startedAt: null }],
    ["empty", { startedAt: "" }],
    ["the zero time", { startedAt: "0001-01-01T00:00:00Z" }],
  ])("takes a queued run as the newest when its start time is %s", (_form, start) => {
    const queued = { ...run("e2e 1/4", "QUEUED"), ...start };
    for (const older of ["FAILURE", "SUCCESS"]) {
      expect(bothOrders([e2e(older, EARLIER), queued])).toEqual(["pending", "pending"]);
    }
  });

  it("keeps the same name in two workflows apart", () => {
    const other = { ...e2e("SUCCESS", LATER), workflowName: "Nightly" };
    expect(bothOrders([e2e("FAILURE", EARLIER), other])).toEqual(["red", "red"]);
  });

  it("knows a commit status by its context", () => {
    const failed = { ...commitStatus("deploy", "FAILURE"), startedAt: EARLIER };
    const passed = { ...commitStatus("deploy", "SUCCESS"), startedAt: LATER };
    expect(bothOrders([failed, passed])).toEqual(["green", "green"]);
    expect(bothOrders([failed, { ...passed, context: "preview" }])).toEqual(["red", "red"]);
  });

  it("never hides a failure that it cannot order: no start time, or the same one", () => {
    expect(bothOrders([e2e("FAILURE"), e2e("SUCCESS", LATER)])).toEqual(["red", "red"]);
    expect(bothOrders([e2e("FAILURE", LATER), e2e("SUCCESS", LATER)])).toEqual(["red", "red"]);
  });
});

describe("#1237: the verdict on the release PR needs its own runs", () => {
  const WORKFLOWS: string[] = JSON.parse(readFileSync("scripts/release-pr-workflows.json", "utf8"));
  const verdictOn = (runs: object[], checks: object[] = PR_1234_PUSH_CHECKS) =>
    JSON.parse(
      execFileSync(process.execPath, ["scripts/release.mjs", "release-verdict"], {
        input: JSON.stringify({ checks, runs, workflows: WORKFLOWS }),
        encoding: "utf8",
      }),
    );
  const ALL_RUNS = [...PR_1234_OWN_RUNS, PR_1234_PUSH_RUN];
  /** All runs of #1234, with the own run of one workflow changed. */
  const withOwnRun = (workflow: string, changes: object) =>
    ALL_RUNS.map((run) =>
      run.event === "pull_request" && run.workflowName === workflow ? { ...run, ...changes } : run,
    );

  it("is pending, not green, when only the push run of next is listed with its nine checks", () => {
    expect(PR_1234_PUSH_CHECKS).toHaveLength(9);
    expect(checksVerdict(PR_1234_PUSH_CHECKS)).toBe("green");
    expect(verdictOn([PR_1234_PUSH_RUN])).toEqual({ verdict: "pending", awaitedWorkflows: WORKFLOWS });
  });

  it("is green with all checks and all five runs of the release PR", () => {
    expect(verdictOn(ALL_RUNS, PR_1234_CHECKS)).toEqual({ verdict: "green", awaitedWorkflows: [] });
  });

  it.each(["CI", "Security", "AI review", "CodeQL"])("waits for the own run of %s, and names it", (workflow) => {
    const without = ALL_RUNS.filter((run) => run.event === "push" || run.workflowName !== workflow);
    const unfinished = ["queued", "in_progress"].map((status) => withOwnRun(workflow, { status, conclusion: "" }));
    for (const runs of [without, ...unfinished]) {
      expect(verdictOn(runs)).toEqual({ verdict: "pending", awaitedWorkflows: [workflow] });
    }
  });

  it("is red for a red check, also without own runs, and for a red own run that the checks do not show yet", () => {
    const failed = checkRun("e2e 1/4", { startedAt: "2026-12-28T02:50:00Z" });
    expect(verdictOn([PR_1234_PUSH_RUN], [...PR_1234_PUSH_CHECKS, failed]).verdict).toBe("red");
    expect(verdictOn(withOwnRun("Security", { conclusion: "failure" })).verdict).toBe("red");
  });

  it("counts only the newest own run of a workflow, in either order", () => {
    const [codeql] = PR_1234_OWN_RUNS;
    const earlier = { ...codeql, createdAt: "2026-12-28T02:00:00Z" };
    const bothOrders = (older: object, newer: object) => {
      const others = ALL_RUNS.filter((run) => run !== codeql);
      return [verdictOn([...others, older, newer]).verdict, verdictOn([newer, older, ...others]).verdict];
    };
    expect(bothOrders({ ...earlier, conclusion: "cancelled" }, codeql)).toEqual(["green", "green"]);
    const running = { ...codeql, status: "in_progress", conclusion: "" };
    expect(bothOrders(earlier, running)).toEqual(["pending", "pending"]);
  });

  it.each(["skipped", "neutral"])("takes an own run that ended %s as green", (conclusion) => {
    expect(verdictOn(withOwnRun("AI review", { conclusion })).verdict).toBe("green");
  });

  it("names the awaited workflows in the held issue, which is a new fact", () => {
    const hold = { reason: "timeout" as const, nextSha: NEXT_SHA, prUrl: "", checks: [], reports: {} };
    const plain = heldIssueBody(hold);
    expect(plain).not.toContain("missing or has not ended");
    const named = heldIssueBody({ ...hold, awaitedWorkflows: ["CI", "AI review"] });
    expect(named).toContain("The release PR's own run is missing or has not ended: `CI`, `AI review`.");
    const changed = execFileSync(process.execPath, ["scripts/release.mjs", "hold-changed"], {
      input: JSON.stringify({ openBody: plain, body: named }),
      encoding: "utf8",
    });
    expect(changed).toBe("true\n");
  });
});

describe("the issue of a run that failed without one", () => {
  const REFUSED = "Pull request #1169 is not mergeable: the head branch is not up to date with the base branch";
  const describeRun = (outcomes: string[], options: { issueTitle?: string; mergeOutput?: string } = {}) =>
    unplannedIssue({ issueTitle: "", mergeOutput: "", ...options, outcomes: `${outcomes.join("\n")}\n` });

  it("names the first step that failed or was cancelled, and says which of the two it was", () => {
    expect(
      describeRun(["Install the packages=success", "Open the release PR=failure", "Release is live=cancelled"]),
    ).toBe("ISSUE_TITLE=Release: a step failed\nISSUE_BODY=The release run failed at the step `Open the release PR`.");
    expect(describeRun(["Check out the code=cancelled", "Set up Node=skipped", "Install the packages="])).toBe(
      "ISSUE_TITLE=Release: a step failed\nISSUE_BODY=The release run was cancelled (by hand or by a timeout) at the step `Check out the code`.",
    );
  });

  it("writes nothing when a step already set its own title", () => {
    expect(describeRun(["Report a failed live check=failure"], { issueTitle: "Release: deploy run failed" })).toBe("");
  });

  it("gives the cause and the remedy when next is behind main, only for the merge step, without GitHub's text", () => {
    const merge = describeRun(["Merge the release PR=failure"], { mergeOutput: REFUSED });
    expect(merge).toContain("`next` is behind `main`");
    expect(merge).toContain("merge `main` into `next` through a PR with a merge commit, never a squash");
    expect(merge).not.toContain("#1169");
    expect(merge.split("\n")).toHaveLength(2);

    const other = describeRun(["Merge the release PR=success", "Read the merge commit=failure"], {
      mergeOutput: REFUSED,
    });
    expect(other).not.toContain("behind");
    expect(describeRun(["Merge the release PR=failure"], { mergeOutput: "HTTP 502" })).not.toContain("behind");
  });

  it("says that the step is not known when none failed", () => {
    expect(describeRun(["Check out the code=success"])).toContain("the step is not known");
  });

  it("refuses an outcome line it cannot read, and quotes it", () => {
    for (const line of ["Check out the code", "Check out the code=exploded", "=failure"]) {
      expect(() => describeRun([line])).toThrow(`"${line}"`);
    }
  });
});

describe("the issues a live release resolves", () => {
  const issues = [...RELEASE_ISSUE_TITLES, "Release: my own plan", "Live site broken after deploy abcdef1"].map(
    (title, index) => ({ number: index + 1, title }),
  );

  it("are the ones with an exact release title", () => {
    expect(resolvedIssues({ issues, syncSha: "abc" })).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(resolvedIssues({ issues: [], syncSha: "abc" })).toEqual([]);
  });

  it("leave out the sync issue when this run opened no sync PR", () => {
    const sync = issues.find(({ title }) => title === "Release: next not synced with main")?.number;
    const resolved = resolvedIssues({ issues, syncSha: "" });
    expect(resolved).toHaveLength(7);
    expect(resolved).not.toContain(sync);
  });
});

describe("#1218: the body of the issue of a held release", () => {
  const SHA = "49997b9".padEnd(40, "0");
  const PR_URL = "https://github.com/zontak-ai/usehourly/pull/1210";
  const TITLE = "Release held: checks on next are not green";
  const ORDER =
    "Find and repair the cause in a pull request into `next`; the release then starts by itself. Do not merge, start or skip a release by hand. Never delete, skip or loosen a test or a check to make it pass.";

  const held = (overrides: Partial<Parameters<typeof heldIssueBody>[0]> = {}) =>
    heldIssueBody({
      reason: "failed-check",
      nextSha: SHA,
      prUrl: PR_URL,
      checks: [checkRun("e2e 1/4")],
      reports: { [JOB_ID]: playwrightReport({}) },
      ...overrides,
    });

  it("names the reason, the commit, the PR, the check with its link, the failed test and the order", () => {
    const body = held();
    for (const part of [
      "Not merged: a check failed.",
      `Commit of \`next\`: ${SHA}`,
      `Release PR: ${PR_URL}`,
      `- \`e2e 1/4\`: ${jobUrl(JOB_ID)}`,
      `- \`e2e 1/4\`: \`persona-fixes.spec.ts\`, \`${FAILED_TITLE} (phone)\`: \`${ECONNRESET_LINE}\``,
      ORDER,
    ]) {
      expect(body).toContain(part);
    }
    expect(body).not.toContain("\u001b");
    expect(body).not.toContain("Call log");
  });

  it("lists every failed check, and tests only for the browser job", () => {
    const check = checkRun("check", { detailsUrl: jobUrl("1") });
    const body = held({
      checks: [check, checkRun("e2e 3/4")],
      reports: { [JOB_ID]: playwrightReport({}), "1": playwrightReport({ title: "not a browser test" }) },
    });
    expect(body).toContain(`- \`check\`: ${jobUrl("1")}`);
    expect(body).toContain(`- \`e2e 3/4\`: ${jobUrl(JOB_ID)}`);
    expect(body).toContain("- `e2e 3/4`: `persona-fixes.spec.ts`");
    expect(body).not.toContain("not a browser test");
  });

  it("lists neither a flaky test nor a check that a newer success replaced", () => {
    const body = held({
      checks: [
        checkRun("e2e 1/4"),
        checkRun("check", { detailsUrl: jobUrl("1") }),
        checkRun("check", { detailsUrl: jobUrl("2"), conclusion: "SUCCESS", startedAt: "2026-12-26T18:56:02Z" }),
      ],
      reports: { [JOB_ID]: playwrightReport({}, { title: "passed on its retry", status: "flaky" }) },
    });
    expect(body).toContain(FAILED_TITLE);
    expect(body).not.toContain("passed on its retry");
    expect(body).not.toContain("`check`");
  });

  it("lists a failed commit status by its context, without a link", () => {
    expect(held({ checks: [{ context: "preview", state: "ERROR" }] })).toContain("- `preview`\n");
  });

  it.each([
    ["is missing", undefined, "the report is missing"],
    ["is not JSON", "<html>", "the report could not be read"],
    ["names no failed test", JSON.stringify({ suites: [], errors: [] }), "it names no failed test"],
  ])("says so when the report %s, and keeps the check and its link", (_case, report, words) => {
    const body = held({ reports: report === undefined ? {} : { [JOB_ID]: report } });
    expect(body).toContain(words);
    expect(body).toContain("so its failed tests are not known");
    expect(body).toContain(`- \`e2e 1/4\`: ${jobUrl(JOB_ID)}`);
  });

  it("gives a person the steps for a conflict, not the order for a failed check", () => {
    const body = held({ reason: "conflict", checks: [], reports: {}, lastReleasePr: 1210 });
    expect(body).toContain("Not merged: the release PR conflicts with main.");
    expect(body).toContain("a merge commit: a squash merge would bring the conflict back");
    expect(body).toContain(
      "1. When a pull request from `release-sync/1210` into `next` is still open, a person merges",
    );
    expect(body).toContain("2. Run `git fetch && git log --oneline origin/next..origin/main`");
    expect(body).toContain("3. Bring each of these into `next` through a pull request and merge it first");
    expect(body).toContain(`4. Run this line:\n\n\`\`\`\n${syncHandFix(1210)}\n\`\`\``);
    expect(body).not.toContain(ORDER);
  });

  it("names a timeout, with the order for a failed check", () => {
    const body = held({ reason: "timeout", checks: [], reports: {} });
    expect(body).toContain("Not merged: timeout");
    expect(body).toContain(ORDER);
  });

  const linesWith = (body: string, part: string) => body.split("\n").filter((line) => line.includes(part));

  it("cuts a long list of failed tests, and says how many are not listed", () => {
    const tests = Array.from({ length: 100 }, (_, i) => ({ title: `test number ${i} ${"x".repeat(80)}` }));
    const body = held({ reports: { [JOB_ID]: playwrightReport(...tests) } });
    expect(TITLE.length + body.length).toBeLessThan(4000);
    expect(body).toContain(`- \`e2e 1/4\`: ${jobUrl(JOB_ID)}`);
    expect(body).toContain(ORDER);
    const listed = linesWith(body, "test number");
    expect(listed.length).toBeGreaterThan(0);
    for (const line of listed) expect(line).toMatch(/`Error: apiRequestContext\.get: read ECONNRESET`$/);
    expect(body).toContain(`failed tests: ${100 - listed.length}.`);
    expect(body).not.toContain("failed checks:");
  });

  it("cuts a long list of failed checks, and says how many are not listed", () => {
    const checks = Array.from({ length: 100 }, (_, i) =>
      checkRun(`job ${i}`, { detailsUrl: jobUrl(String(i), RUN_ID) }),
    );
    const body = held({ checks, reports: {} });
    expect(TITLE.length + body.length).toBeLessThan(4000);
    expect(body).toContain(ORDER);
    const listed = linesWith(body, "`job ");
    expect(listed.length).toBeGreaterThan(0);
    for (const line of listed) expect(line).toMatch(/\/job\/\d+$/);
    expect(body).toContain(`failed checks: ${100 - listed.length}.`);
  });
});

describe("#1218: the artifact with the report of a failed browser job", () => {
  const artifact = (id: number, name: string, createdAt: string, expired = false) => ({
    id,
    name,
    expired,
    created_at: createdAt,
  });
  // Run 51347442728: two attempts, `e2e 4/4` ran again.
  const SECOND = artifact(17671481116, "e2e-timings-4", "2026-12-23T14:09:48Z");
  const FIRST = artifact(17669960814, "e2e-timings-4", "2026-12-23T13:51:36Z");
  const OTHER = artifact(17669081851, "e2e-timings-3", "2026-12-23T14:30:00Z");

  const pick = (artifacts: object[], startedAt: string | null = "2026-12-23T14:04:34Z") =>
    execFileSync(process.execPath, ["scripts/release.mjs", "report-artifact", JOB_ID], {
      input: JSON.stringify({
        checks: [checkRun("e2e 4/4", { startedAt })],
        artifacts: { total_count: artifacts.length, artifacts },
      }),
      encoding: "utf8",
    }).trim();

  it("is the newest one of the shard that was made after the job started, in either order", () => {
    expect(pick([SECOND, FIRST, OTHER])).toBe("17671481116");
    expect(pick([OTHER, FIRST, SECOND])).toBe("17671481116");
  });

  it("is none for an older attempt, an expired artifact or a job without a start time", () => {
    expect(pick([FIRST, OTHER])).toBe("");
    expect(pick([{ ...SECOND, expired: true }, FIRST])).toBe("");
    expect(pick([SECOND], null)).toBe("");
  });

  const pickForJob = (startedAt: string, completedAt: string) =>
    execFileSync(process.execPath, ["scripts/release.mjs", "report-artifact", JOB_ID], {
      input: JSON.stringify({
        checks: [checkRun("e2e 4/4", { startedAt, completedAt })],
        artifacts: { artifacts: [SECOND, FIRST, OTHER] },
      }),
      encoding: "utf8",
    }).trim();

  it("#1215: is each attempt's own one: none made after the job of that attempt ended", () => {
    expect(pickForJob("2026-12-23T13:47:02Z", "2026-12-23T13:52:10Z")).toBe("17669960814");
    expect(pickForJob("2026-12-23T14:04:34Z", "2026-12-23T14:10:20Z")).toBe("17671481116");
  });

  it("#1249: is found for a green job too, by the same shard name and time window", () => {
    const green = checkRun("e2e 4/4", {
      conclusion: "SUCCESS",
      startedAt: "2026-12-23T13:47:02Z",
      completedAt: "2026-12-23T13:52:10Z",
    });
    const picked = execFileSync(process.execPath, ["scripts/release.mjs", "report-artifact", JOB_ID], {
      input: JSON.stringify({ checks: [green], artifacts: { artifacts: [SECOND, FIRST, OTHER] } }),
      encoding: "utf8",
    });
    expect(picked.trim()).toBe("17669960814");
  });
});

const NEXT_SHA = "49997b9".padEnd(40, "0");
const inboxReport = (...tests: Parameters<typeof playwrightReport>) =>
  playwrightReport(...tests.map((test) => ({ file: "inbox.spec.ts", ...test })));
/** A report of a spec file that is not guarded. */
const searchReport = (...tests: Parameters<typeof playwrightReport>) =>
  playwrightReport(...tests.map((test) => ({ file: "global-search.spec.ts", ...test })));
const SEARCH_TITLE = `Wavering test: global-search.spec.ts › ${FAILED_TITLE}`;

describe("#1215: whether a red push run of next gets a second try", () => {
  type Run = Parameters<typeof secondTryDecision>[0];
  const decide = (overrides: Partial<Run> = {}) =>
    secondTryDecision({
      attempt: 1,
      checks: [checkRun("e2e 1/4"), checkRun("check", { conclusion: "success", detailsUrl: jobUrl("1") })],
      reports: { [JOB_ID]: searchReport({}) },
      openIssueTitles: ["Wavering test: global-search.spec.ts › another test"],
      nextSha: NEXT_SHA,
      branchSha: NEXT_SHA,
      ...overrides,
    });

  it("gives one when all six conditions hold", () => {
    expect(decide()).toEqual({ retry: true });
  });

  it.each<[string, Partial<Run>, string, string]>([
    ["a second attempt", { attempt: 2 }, "not-first-attempt", "the run already had its second try"],
    [
      "another failed job",
      { checks: [checkRun("e2e 1/4"), checkRun("check", { detailsUrl: jobUrl("1") })] },
      "other-job",
      "a job that is not a browser test failed: `check`",
    ],
    ["a missing report", { reports: {} }, "tests-unknown", "the report is missing"],
    [
      "a guarded spec file",
      { reports: { [JOB_ID]: inboxReport({}) } },
      "guarded",
      "`inbox.spec.ts` is a guarded spec file",
    ],
    ["an open issue for the test", { openIssueTitles: [SEARCH_TITLE] }, "open-issue", SEARCH_TITLE],
  ])("holds the release for %s", (_case, broken, code, why) => {
    expect(decide(broken)).toEqual({ retry: false, isHeld: true, code, why: expect.stringContaining(why) });
  });

  it("ends without a hold, and so without an issue, when next moved", () => {
    expect(decide({ branchSha: "f".repeat(40) })).toEqual({
      retry: false,
      isHeld: false,
      code: "next-moved",
      why: "`next` no longer points to the commit of this release",
    });
    // The other five conditions hold the release, whether or not next moved.
    const guarded = decide({ branchSha: "f".repeat(40), reports: { [JOB_ID]: inboxReport({}) } });
    expect(guarded).toMatchObject({ isHeld: true, code: "guarded" });
  });

  const outside = { suites: [], errors: [{ message: "SyntaxError: bad spec" }] };
  const besideOutside = { ...JSON.parse(searchReport({})), errors: outside.errors };
  const noFile = JSON.stringify({
    suites: [{ specs: [{ title: "a test", tests: [{ projectName: "phone", status: "unexpected", results: [] }] }] }],
  });

  it.each([
    ["is missing", undefined],
    ["is not JSON", "<html>"],
    ["has only an error outside any test", JSON.stringify(outside)],
    ["has an error outside any test beside a failed test", JSON.stringify(besideOutside)],
    ["has a failed test without a file", noFile],
  ])("does not know the failed tests when the report %s", (_case, report) => {
    const reports: Record<string, string> = report === undefined ? {} : { [JOB_ID]: report };
    expect(decide({ reports })).toMatchObject({ retry: false, code: "tests-unknown" });
  });

  it("never gives one to a red run without any failed job", () => {
    expect(decide({ checks: [] })).toMatchObject({ retry: false, code: "tests-unknown" });
  });

  it("gives none for a failed test of slide-to-delete.spec.ts", () => {
    const reports = { [JOB_ID]: playwrightReport({ file: "slide-to-delete.spec.ts" }) };
    expect(decide({ reports })).toMatchObject({ retry: false, code: "guarded" });
  });

  it("finds the open issue of a test that failed on the other screen", () => {
    for (const projectName of ["desktop", "phone"]) {
      const reports = { [JOB_ID]: searchReport({ projectName }) };
      expect(decide({ reports, openIssueTitles: [SEARCH_TITLE] }), projectName).toMatchObject({
        code: "open-issue",
      });
    }
  });

  it("guards exactly these spec files, and each of them exists", () => {
    expect([...GUARDED_SPECS].sort()).toEqual(
      [
        ...["auth-error", "login-captcha", "oauth-consent", "claim-demo", "confirm-email-claim", "public"],
        ...["proxy-file-ending", "first-day-1-start", "user-menu", "offline-app"],
        ...["invoice-credits", "invoice-tax", "invoice-running-timer", "invoice-schedule", "client-list-rate"],
        ...["client-currency", "currency", "first-day-2-rate", "first-day-3-invoice", "ready-to-bill"],
        ...["expenses", "nonbillable-check", "inbox", "clients-split", "invoices-all", "persona-fixes"],
        ...["agents", "team", "share-panels", "first-day-4-share-delete", "slide-to-delete", "timesheet-data"],
        "invoice-mail-app",
      ].sort(),
    );
    expect(GUARDED_SPECS).toHaveLength(33);
    expect(GUARDED_SPECS.filter((name) => !existsSync(`e2e/${name}.spec.ts`))).toEqual([]);
  });
});

describe("#1215: the held issue after the second-try decision", () => {
  const hold = (secondTry: { code: string; why: string } | null, reports: Record<string, string>) =>
    heldIssueBody({
      reason: "failed-check",
      nextSha: NEXT_SHA,
      prUrl: "",
      checks: [checkRun("e2e 1/4")],
      reports,
      secondTry,
    });
  const changed = (openBody: string, body: string) =>
    execFileSync(process.execPath, ["scripts/release.mjs", "hold-changed"], {
      input: JSON.stringify({ openBody, body }),
      encoding: "utf8",
    }).trim();
  const read = { [JOB_ID]: inboxReport({}) };
  const guarded = { code: "guarded", why: "`inbox.spec.ts` is a guarded spec file" };

  it("says why there was no second try, and that no release PR is open", () => {
    const body = hold(guarded, read);
    expect(body).toContain("Not merged: a check failed.\nNo second try: `inbox.spec.ts` is a guarded spec file.\n");
    expect(body).toContain("Release PR: none is open yet.");
    expect(body).toContain(" try=guarded -->");
  });

  it("still reads a marker without a second-try code", () => {
    const body = hold(null, read);
    expect(body).not.toContain("try=");
    expect(changed(body, body)).toBe("false");
    expect(changed(body, hold(guarded, read))).toBe("true");
  });

  it("is a new fact when only the second-try code changed", () => {
    const later = { code: "not-first-attempt", why: "the run already had its second try" };
    expect(changed(hold(guarded, read), hold(later, read))).toBe("true");
    expect(changed(hold(guarded, read), hold(null, read))).toBe("true");
    expect(changed(hold(guarded, read), hold(guarded, read))).toBe("false");
  });

  it("is no new fact when a report that was read before cannot be read now", () => {
    const unknown = { code: "tests-unknown", why: "the report is missing" };
    expect(changed(hold(guarded, read), hold(unknown, {}))).toBe("false");
  });
});

describe("#1215: the issues of wavering tests", () => {
  const firstJob = (name: string, jobId: string, completedAt = "2026-12-26T14:59:50Z") =>
    checkRun(name, { detailsUrl: jobUrl(jobId), completedAt });
  const passedJob = (name: string, jobId: string, completedAt: string) =>
    checkRun(name, { detailsUrl: jobUrl(jobId), conclusion: "SUCCESS", completedAt });
  const issuesOf = (newestChecks: object[]) =>
    waveringIssues({
      sha: NEXT_SHA,
      firstChecks: [firstJob("e2e 1/4", "101"), firstJob("e2e 2/4", "102")],
      newestChecks,
      reports: { "101": searchReport({ projectName: "desktop" }), "102": searchReport({ projectName: "phone" }) },
    });

  it("ends when the newest attempt of the failed job ended, the latest one for two jobs", () => {
    const [issue, ...rest] = issuesOf([
      passedJob("e2e 1/4", "201", "2026-12-26T15:20:00Z"),
      passedJob("e2e 2/4", "202", "2026-12-26T15:12:00Z"),
    ]);
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ title: SEARCH_TITLE, endedAt: "2026-12-26T15:20:00Z" });
    for (const link of ["101", "102", "201", "202"].map((id) => jobUrl(id))) expect(issue.body).toContain(link);
    // The commit and the screens that the release counts the test on.
    expect(issue).toMatchObject({ sha: NEXT_SHA, projects: ["desktop", "phone"] });
  });

  it("is an error that names the job when the newest attempt does not have it", () => {
    expect(() => issuesOf([passedJob("e2e 1/4", "201", "2026-12-26T15:20:00Z")])).toThrow(
      'the newest attempt has no job "e2e 2/4"',
    );
  });

  const flaky = (projectName: string, message: string) =>
    searchReport({ status: "flaky", projectName, message: `Error: ${message}` });
  const greenRun = (checks: object[], reports: Record<string, string>) =>
    waveringIssues({ sha: NEXT_SHA, firstChecks: checks, newestChecks: checks, reports });

  it("#1249: makes one entry of a test that was flaky on desktop and phone, with each error and link once", () => {
    const checks = [
      passedJob("e2e 1/4", "101", "2026-12-26T15:20:00Z"),
      passedJob("e2e 2/4", "102", "2026-12-26T15:12:00Z"),
    ];
    const [issue, ...rest] = greenRun(checks, {
      "101": flaky("desktop", "on the desktop"),
      "102": flaky("phone", "on the phone"),
    });
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ title: SEARCH_TITLE, endedAt: "2026-12-26T15:20:00Z" });
    for (const part of ["`Error: on the desktop`", "`Error: on the phone`"]) {
      expect(issue.body.split(part)).toHaveLength(2);
    }
    for (const id of ["101", "102"]) expect(issue.body.split(jobUrl(id))).toHaveLength(2);
  });

  it("#1249: gives a test that failed a whole job and was also flaky the one entry of the failed job", () => {
    const first = [firstJob("e2e 1/4", "101"), passedJob("e2e 2/4", "102", "2026-12-26T14:59:50Z")];
    const newest = [
      passedJob("e2e 1/4", "201", "2026-12-26T15:20:00Z"),
      passedJob("e2e 2/4", "202", "2026-12-26T14:59:50Z"),
    ];
    const reports = { "101": searchReport({}), "102": flaky("desktop", "at the retry") };
    const [issue, ...rest] = waveringIssues({ sha: NEXT_SHA, firstChecks: first, newestChecks: newest, reports });
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ sha: NEXT_SHA, projects: ["phone"] });
    expect(issue.body).toContain("passed when its job ran again");
    expect(issue.body).not.toContain("at the retry");
  });

  it("#1249: names the job of a flaky test that has no end time", () => {
    const checks = [passedJob("e2e 1/4", "101", "")];
    expect(() => greenRun(checks, { "101": flaky("phone", "x") })).toThrow('"completedAt" of job "e2e 1/4" is missing');
  });

  const marker = (runId: string) => `<!-- release-wavering run=${runId} -->`;
  const entry = {
    title: SEARCH_TITLE,
    body: marker("7"),
    endedAt: "2026-12-26T14:59:50Z",
    sha: NEXT_SHA,
    projects: ["phone"],
  };
  const closed = (closedAt: string, runId = "6", title = SEARCH_TITLE) => ({
    title,
    state: "CLOSED" as const,
    body: marker(runId),
    closedAt,
  });

  it.each([
    ["an open issue", { title: SEARCH_TITLE, state: "OPEN" as const, body: "" }, []],
    ["an issue closed after the run ended", closed("2026-12-26T16:00:00Z"), []],
    ["an issue closed when the run ended", closed("2026-12-26T14:59:50Z"), []],
    ["an issue closed before another run ended", closed("2026-12-26T14:00:00Z"), [entry]],
    ["an issue closed before the same run ended again", closed("2026-12-26T14:00:00Z", "7"), []],
    ["a closed issue with another title", closed("2026-12-26T16:00:00Z", "7", "Wavering test: x › y"), [entry]],
  ])("needs one or none beside %s", (_case, issue, needed) => {
    expect(newWaveringIssues({ issues: [issue], wavering: [entry] })).toEqual(needed);
  });
});

describe("the release PR body", () => {
  it("lists the changed files, then the commit subjects, and ends with one newline", () => {
    const body = releaseBody({ files: ["src/a.ts"], commits: ["A", "B"] });
    expect(body).toContain("src/a.ts");
    expect(body).toMatch(/\n- A\n- B\n$/);
    expect(body).not.toContain("Rollback version");
  });

  it(`lists at most ${MAX_LISTED_COMMITS} commits, newest first as given`, () => {
    const commits = Array.from({ length: 60 }, (_, i) => `commit-${i + 1}`);
    const body = releaseBody({ files: ["src/a.ts"], commits });
    const listed = body.match(/^- commit-\d+$/gm) ?? [];
    expect(MAX_LISTED_COMMITS).toBe(50);
    expect(listed).toHaveLength(50);
    expect(listed[0]).toBe("- commit-1");
    expect(listed[49]).toBe("- commit-50");
    expect(body).toContain("(and 10 more)");
  });
});
