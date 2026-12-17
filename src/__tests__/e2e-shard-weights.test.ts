import { describe, expect, it } from "vitest";

import { weightsFromResults } from "../../scripts/e2e-shard-weights.mjs";

const attempt = (duration: number) => ({ status: "passed", duration });
const test = (projectName: string, durations: number[]) => ({ projectName, results: durations.map(attempt) });

// One CI run's shard: clients-split runs on desktop and phone inside a nested `describe`, and its phone test needed a
// retry (two attempts); team runs on desktop only; the shared-account setup is in every shard's results.
const firstRun = {
  suites: [
    {
      file: "clients-split.spec.ts",
      specs: [{ file: "clients-split.spec.ts", tests: [test("desktop", [10_000])] }],
      suites: [
        {
          specs: [{ file: "clients-split.spec.ts", tests: [test("desktop", [4_000]), test("phone", [30_000, 6_240])] }],
          suites: [{ specs: [{ file: "clients-split.spec.ts", tests: [test("phone", [1_000])] }] }],
        },
      ],
    },
    { file: "team.spec.ts", specs: [{ file: "team.spec.ts", tests: [test("desktop", [20_000])] }] },
    {
      file: "shared-account.setup.ts",
      specs: [{ file: "shared-account.setup.ts", tests: [test("shared-account", [9_000])] }],
    },
  ],
};

// A second run: clients-split was quicker, team did not run here (another shard had it), public is new.
const secondRun = {
  suites: [
    {
      file: "clients-split.spec.ts",
      specs: [{ file: "clients-split.spec.ts", tests: [test("desktop", [12_000]), test("phone", [28_000])] }],
    },
    {
      file: "public.spec.ts",
      specs: [
        { file: "public.spec.ts", tests: [test("desktop", [1_240])] },
        { file: "public.spec.ts", tests: [{ projectName: "phone", results: [{ status: "skipped", duration: 0 }] }] },
      ],
    },
  ],
};

describe("seconds per spec file from CI's browser-test results", () => {
  it("sums every project and retry of a file, however deep its suites are nested", () => {
    // 10 + 4 + 30 + 6.24 + 1 = 51.24 s, kept to one decimal
    expect(weightsFromResults([firstRun])).toEqual({ "e2e/clients-split.spec.ts": 51.2, "e2e/team.spec.ts": 20 });
  });

  it("averages a file over the results it ran in, and lists the files in order", () => {
    const seconds = weightsFromResults([secondRun, firstRun]);
    // clients-split: (51.24 + 40) / 2 = 45.62; team ran once (20); public ran once (1.24)
    expect(seconds).toEqual({ "e2e/clients-split.spec.ts": 45.6, "e2e/public.spec.ts": 1.2, "e2e/team.spec.ts": 20 });
    expect(Object.keys(seconds)).toEqual(["e2e/clients-split.spec.ts", "e2e/public.spec.ts", "e2e/team.spec.ts"]);
  });

  it("leaves out files that are not specs, and gives nothing for results with no tests", () => {
    expect(weightsFromResults([firstRun])).not.toHaveProperty("e2e/shared-account.setup.ts");
    expect(weightsFromResults([{ suites: [] }, {}])).toEqual({});
    expect(weightsFromResults([])).toEqual({});
  });
});
