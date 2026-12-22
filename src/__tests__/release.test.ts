import { describe, expect, it } from "vitest";

import {
  addedMigrations,
  checksVerdict,
  MAX_LISTED_COMMITS,
  releaseAction,
  releaseBody,
} from "../../scripts/release.mjs";

const run = (status: string, conclusion: string | null = null) => ({ status, conclusion });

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
    expect(checksVerdict([run("completed", "success"), run("completed", "neutral"), run("completed", "skipped")])).toBe(
      "green",
    );
    expect(checksVerdict([run("COMPLETED", "SUCCESS"), { state: "SUCCESS" }])).toBe("green");
  });

  it("is red when any run failed, was cancelled or timed out, even while others still run", () => {
    for (const conclusion of ["failure", "cancelled", "timed_out", "FAILURE"]) {
      expect(checksVerdict([run("completed", "success"), run("completed", conclusion)])).toBe("red");
    }
    expect(checksVerdict([run("in_progress"), run("completed", "failure")])).toBe("red");
    expect(checksVerdict([{ state: "ERROR" }])).toBe("red");
  });

  it("is pending while any run is queued or in progress and none is red", () => {
    expect(checksVerdict([run("completed", "success"), run("queued")])).toBe("pending");
    expect(checksVerdict([run("IN_PROGRESS"), run("completed", "skipped")])).toBe("pending");
    expect(checksVerdict([{ state: "PENDING" }])).toBe("pending");
  });

  it("is pending, never green, when there are no checks yet", () => {
    expect(checksVerdict([])).toBe("pending");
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
