import { describe, expect, it } from "vitest";

import {
  addedMigrations,
  checksVerdict,
  MAX_LISTED_COMMITS,
  RELEASE_ISSUE_TITLES,
  releaseAction,
  releaseBody,
  resolvedIssues,
  unplannedIssue,
} from "../../scripts/release.mjs";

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
