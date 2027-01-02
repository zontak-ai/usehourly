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

// Release PR #1234 (issue 1237, 2026-12-28): the runs of its commit, as `gh run list` answers them, and its
// statusCheckRollup. The push run of next started first; the PR's own four runs were created at 02:42:28Z.
const at = (time: string) => `2026-12-28T${time}Z`;
const OWN_RUNS_CREATED = at("02:42:28");

const listedRun = (workflowName: string, updatedAt: string) => ({
  workflowName,
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  createdAt: OWN_RUNS_CREATED,
  updatedAt: at(updatedAt),
});

export const PR_1234_OWN_RUNS = [
  listedRun("CodeQL", "02:43:30"),
  listedRun("CI", "02:45:36"),
  listedRun("AI review", "02:42:54"),
  listedRun("Security", "02:43:08"),
];

export const PR_1234_PUSH_RUN = {
  ...listedRun("CI", "02:42:03"),
  event: "push",
  createdAt: at("02:26:50"),
};

const rollupEntry = (workflowName: string, name: string, [startedAt, completedAt]: string[], skipped?: "SKIPPED") => ({
  __typename: "CheckRun",
  name,
  workflowName,
  status: "COMPLETED",
  conclusion: skipped ?? "SUCCESS",
  startedAt: at(startedAt),
  completedAt: at(completedAt),
});

// biome-ignore lint/suspicious/noTemplateCurlyInString: the name GitHub gives a skipped matrix job, as answered
const SKIPPED_MATRIX = "e2e ${{ matrix.shard }}/4";

export const PR_1234_CHECKS = [
  rollupEntry("AI review", "review", ["02:42:47", "02:42:53"]),
  rollupEntry("CI", "check", ["02:42:35", "02:45:36"]),
  rollupEntry("CI", "check", ["02:26:57", "02:29:10"]),
  rollupEntry("CodeQL", "Analyze (JavaScript and TypeScript)", ["02:42:34", "02:43:29"]),
  rollupEntry("Security", "npm audit (production dependencies)", ["02:42:35", "02:43:07"]),
  rollupEntry("CI", "e2e-proof", ["02:42:35", "02:42:43"]),
  rollupEntry("CI", "e2e-proof", ["02:26:58", "02:27:05"]),
  rollupEntry("Security", "Review new dependencies", ["02:42:34", "02:42:40"]),
  rollupEntry("CI", SKIPPED_MATRIX, ["02:42:43", "02:42:43"], "SKIPPED"),
  rollupEntry("CI", "e2e 1/4", ["02:27:12", "02:35:07"]),
  rollupEntry("CI", "e2e 2/4", ["02:36:04", "02:42:02"]),
  rollupEntry("CI", "e2e 3/4", ["02:27:11", "02:33:06"]),
  rollupEntry("CI", "e2e 4/4", ["02:36:04", "02:41:03"]),
  rollupEntry("CI", SKIPPED_MATRIX, ["02:35:57", "02:27:05"], "SKIPPED"),
  rollupEntry("CI", "e2e 1/4", ["02:42:49", "02:42:51"]),
  rollupEntry("CI", "e2e 2/4", ["02:42:49", "02:42:51"]),
  rollupEntry("CI", "e2e 3/4", ["02:42:49", "02:42:52"]),
  rollupEntry("CI", "e2e 4/4", ["02:42:50", "02:42:54"]),
  rollupEntry("CI", "deploy", ["02:45:36", "02:45:36"], "SKIPPED"),
  rollupEntry("CI", "deploy", ["02:42:02", "02:42:02"], "SKIPPED"),
  rollupEntry("CI", "Report the broken live site", ["02:45:36", "02:45:36"], "SKIPPED"),
  rollupEntry("CI", "Report the broken live site", ["02:42:02", "02:42:02"], "SKIPPED"),
  rollupEntry("", "CodeQL", ["02:43:21", "02:43:23"]),
];

/** The checks of the push run alone: what the list held before the PR's own runs existed. */
export const PR_1234_PUSH_CHECKS = PR_1234_CHECKS.filter((check) => check.startedAt < OWN_RUNS_CREATED);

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
  /** Several runs of the one test, as `--repeat-each` leaves them: Playwright merges them into one spec. */
  runs?: Pick<FakeTest, "status" | "message" | "projectName">[];
  /** Not a test: an error outside any test, such as a server that did not start. */
  outsideError?: string;
}

function testEntry({ status = "unexpected", message = ECONNRESET, projectName = "phone" }: FakeTest) {
  const failedTry = { status: "failed", retry: 0, error: { message: `${ESC}[31m${message}${ESC}[39m` } };
  // A flaky test failed and then passed at the retry: Playwright keeps a result for each try.
  const results = status === "flaky" ? [failedTry, { status: "passed", retry: 1, errors: [] }] : [failedTry];
  return { projectName, status, results: status === "expected" || status === "skipped" ? [] : results };
}

/** The text of a results.json: a file suite, a describe inside it, and one spec per test. */
export function playwrightReport(...tests: FakeTest[]) {
  const file = "persona-fixes.spec.ts";
  const specs = tests
    .filter((fake) => fake.outsideError === undefined)
    .map((fake) => ({
      title: fake.title ?? FAILED_TITLE,
      ok: fake.status !== undefined && fake.status !== "unexpected",
      file: fake.file ?? file,
      line: 174,
      tests: (fake.runs ?? [fake]).map(testEntry),
    }));
  const errors = tests.flatMap(({ outsideError }) => (outsideError === undefined ? [] : [{ message: outsideError }]));
  return JSON.stringify({
    config: {},
    suites: [{ title: file, file, specs: [], suites: [{ title: "the row", file, specs }] }],
    errors,
    stats: {},
  });
}
