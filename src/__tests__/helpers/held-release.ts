// The shapes that GitHub and Playwright answer with for a held release, cut from real runs (2026-12-26): a check run of
// statusCheckRollup, and a results.json with nested suites and terminal colour codes in the error.

const ESC = "\u001b";

export const RUN_ID = "51963783492";
export const JOB_ID = "160663054848";

export const jobUrl = (jobId: string, runId = RUN_ID) =>
  `https://github.com/zontak-ai/usehourly/actions/runs/${runId}/job/${jobId}`;

export const checkRun = (name: string, overrides: Record<string, unknown> = {}) => ({
  __typename: "CheckRun",
  name,
  workflowName: "CI",
  status: "COMPLETED",
  conclusion: "FAILURE",
  startedAt: "2026-12-26T14:51:30Z",
  completedAt: "2026-12-26T14:59:50Z",
  detailsUrl: jobUrl(JOB_ID),
  ...overrides,
});

/** A job as `gh run view --json jobs` gives it. */
export const runJob = (name: string, overrides: Record<string, unknown> = {}) => ({
  name,
  status: "completed",
  conclusion: "failure",
  startedAt: "2026-12-26T14:51:30Z",
  completedAt: "2026-12-26T14:59:50Z",
  url: jobUrl(JOB_ID),
  ...overrides,
});

export const FAILED_TITLE = "Save says it was deleted, keeps the form closed and drops the row";
export const ECONNRESET_LINE = "Error: apiRequestContext.get: read ECONNRESET";
export const ECONNRESET = `${ECONNRESET_LINE}\nCall log:\n${ESC}[2m  - → GET http://localhost:3029/api${ESC}[22m\n`;

interface FakeTest {
  title?: string;
  status?: "expected" | "unexpected" | "flaky" | "skipped";
  message?: string;
  file?: string;
  projectName?: string;
}

/** The text of a results.json: a file suite, a describe inside it, and one spec per test. */
export function playwrightReport(...tests: FakeTest[]) {
  const file = "persona-fixes.spec.ts";
  const specs = tests.map((fake) => {
    const { title = FAILED_TITLE, status = "unexpected", message = ECONNRESET, projectName = "phone" } = fake;
    return {
      title,
      ok: status !== "unexpected",
      file: fake.file ?? file,
      line: 174,
      tests: [
        {
          projectName,
          status,
          results: [{ status: "failed", retry: 0, error: { message: `${ESC}[31m${message}${ESC}[39m` } }],
        },
      ],
    };
  });
  return JSON.stringify({
    config: {},
    suites: [{ title: file, file, specs: [], suites: [{ title: "the row", file, specs }] }],
    errors: [],
    stats: {},
  });
}
