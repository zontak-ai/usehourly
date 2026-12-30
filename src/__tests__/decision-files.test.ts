import { describe, expect, it } from "vitest";

import { readdirSync, readFileSync, statSync } from "node:fs";

/** One shared monthly file made every two open jobs conflict (issue 1408): each decision has its own file. */
const NEW_FORM =
  "A new decision gets a file of its own: `docs/decisions/<YYYY-MM>/<issue number>-<short-slug>.md`, first line `# <title> (issue <number>, <date>)`. The monthly files `2026-10.md`, `2026-11.md` and `2026-12.md` are closed: search them, never add to them.";

/** The closed monthly files and the number of `## ` sections each one keeps. */
const CLOSED_MONTHLY_FILES = { "2026-10.md": 86, "2026-11.md": 3, "2026-12.md": 49 };

const DECISIONS = "docs/decisions";
const DECISION_PATH = /^\d{4}-\d{2}\/(\d+)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const FIRST_LINE = /^# .+ \(issue (\d+), \d{4}-\d{2}-\d{2}\)$/;

const read = (path: string) => readFileSync(path, "utf8");

describe("decision files (issue 1408)", () => {
  it("adds no section and no file to the closed monthly files", () => {
    const sectionCounts = Object.fromEntries(
      readdirSync(DECISIONS)
        .filter((name) => name.endsWith(".md"))
        .map((name) => [name, read(`${DECISIONS}/${name}`).match(/^## /gm)?.length ?? 0]),
    );

    expect(sectionCounts, NEW_FORM).toEqual(CLOSED_MONTHLY_FILES);
  });

  it.each(["CLAUDE.md", `${DECISIONS}/2026-12.md`])("%s names the new form", (path) => {
    expect(read(path)).toContain(NEW_FORM);
  });

  it("keeps every other decision in a file named and titled after its issue", () => {
    const paths = readdirSync(DECISIONS, { recursive: true, encoding: "utf8" }).filter(
      (path) => path.includes("/") && statSync(`${DECISIONS}/${path}`).isFile(),
    );

    expect(paths).toContain("2026-12/1408-one-file-per-decision.md");
    for (const path of paths) {
      const issueInName = DECISION_PATH.exec(path)?.[1];
      const issueInTitle = FIRST_LINE.exec(read(`${DECISIONS}/${path}`).split("\n", 1)[0] ?? "")?.[1];
      expect(issueInName, `${path}: ${NEW_FORM}`).toBeDefined();
      expect(issueInTitle, `${path}: ${NEW_FORM}`).toBe(issueInName);
    }
  });
});
