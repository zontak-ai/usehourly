import { describe, expect, it } from "vitest";
import { z } from "zod";

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The mutation run takes too long for the gate. These pin the parts of its setup that stopped it from measuring.
// This file imports nothing from src/: Stryker then leaves it out of its sandbox, which has no git index.
const strykerConfig = z.object({ ignorePatterns: z.array(z.string()) });

/** The tracked files that Stryker leaves out for one entry: it matches at every depth and ignores case. */
const trackedFilesHiddenBy = (pattern: string) =>
  execFileSync("git", ["ls-files", "--", `:(glob,icase)**/${pattern}`, `:(glob,icase)**/${pattern}/**`], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);

describe("the mutation testing setup", () => {
  it("#1217: Stryker's copy leaves out no committed file", () => {
    const { ignorePatterns } = strykerConfig.parse(JSON.parse(readFileSync("stryker.config.json", "utf8")));

    const offences = ignorePatterns.flatMap((pattern) => {
      const [example, ...others] = trackedFilesHiddenBy(pattern);
      return example ? [`"${pattern}" hides ${example} and ${others.length} more tracked files`] : [];
    });

    expect(offences, offences.join("\n")).toEqual([]);
  });

  it("runs on pull requests into next that change the setup, and still weekly and by hand", () => {
    const workflow = readFileSync(".github/workflows/mutation.yml", "utf8");
    // The `on:` block: its indented lines, without comments.
    const triggers = workflow
      .match(/^on:\n((?: .*\n|\n)+)/m)?.[1]
      ?.replace(/^ *#.*\n/gm, "")
      .trimEnd();

    expect(triggers?.split("\n")).toEqual([
      "  schedule:",
      '    - cron: "41 5 * * 0"',
      "  workflow_dispatch:",
      "  pull_request:",
      "    branches: [next]",
      "    paths:",
      "      - stryker.config.json",
      "      - .github/workflows/mutation.yml",
    ]);
  });
});
