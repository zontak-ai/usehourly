// Reads a Playwright JSON report (the json reporter): which tests failed or passed only at the retry, and why. Used by
// scripts/live-walk.mjs (the live site's check) and scripts/release.mjs (the issue of a held release and the issues of
// wavering tests). No disk, network or processes, and Node built-ins only: both run without `npm ci`.
import { stripVTControlCharacters } from "node:util";

const MAX_ERROR_LENGTH = 200;

/**
 * The first non-empty line of an error, safe to put in a public issue: no colour codes, no query strings (they can
 * hold a token), no backticks, and at most MAX_ERROR_LENGTH characters. Empty when the text has no such line.
 */
export function plainLine(text) {
  const lines = stripVTControlCharacters(text).split(/\r?\n/);
  const line = (lines.find((candidate) => candidate.trim() !== "") ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(\/[^\s?#]*)[?#]\S*/g, "$1")
    .replaceAll("`", "'");
  return line.length > MAX_ERROR_LENGTH ? `${line.slice(0, MAX_ERROR_LENGTH - 1)}…` : line;
}

/** `value` when it is a list; throws an error that names `field` otherwise. */
export function listOf(value, field) {
  if (!Array.isArray(value)) throw new Error(`"${field}" is not a list`);
  return value;
}

/** `value` when it is a text; throws an error that names `field` otherwise. */
export function textOf(value, field) {
  if (typeof value !== "string") throw new Error(`"${field}" is not a text`);
  return value;
}

/** The first usable error line of Playwright error objects; `message` is optional in Playwright's own type. */
function firstErrorLine(errors) {
  const lines = errors.map((error) => (typeof error?.message === "string" ? plainLine(error.message) : ""));
  return lines.find((line) => line !== "") ?? "no error message in the report";
}

/** Every test under a suite of the report, with its spec's title and file. Suites nest (a file, then its describes). */
function testsOf(suite) {
  const own = listOf(suite?.specs, "specs").flatMap((spec) =>
    listOf(spec?.tests, "tests").map((test) => ({ title: textOf(spec.title, "title"), file: spec.file, test })),
  );
  return [...own, ...listOf(suite.suites ?? [], "suites").flatMap(testsOf)];
}

function errorsOf(test) {
  return listOf(test.results, "results").flatMap((result) => [
    ...listOf(result?.errors ?? [], "errors"),
    result?.error,
  ]);
}

/** Each test of a parsed report that ended with `status`, with the first error line of its tries. */
function testsWithStatus(report, status) {
  return listOf(report?.suites, "suites")
    .flatMap(testsOf)
    .filter(({ test }) => textOf(test?.status, "status") === status)
    .map(({ title, file, test }) => ({
      ...(file !== undefined && { file: textOf(file, "file") }),
      title: plainLine(title),
      test: plainLine(`${title} (${textOf(test.projectName, "projectName")})`),
      error: firstErrorLine(errorsOf(test)),
    }));
}

/**
 * The tests in the text of a Playwright JSON report that failed and then passed at Playwright's own retry (`flaky`).
 * `error` is the one of the failed try. Empty when there is none; throws when the report is invalid.
 * @returns {{ file?: string, title: string, test: string, error: string }[]}
 */
export function flakyTestsIn(reportText) {
  return testsWithStatus(JSON.parse(reportText), "flaky");
}

/**
 * The failures in the text of a Playwright JSON report: each test that failed in the end (a test that passed on a retry
 * is `flaky`, not failed) and each error outside any test. Throws when the report is invalid or names no failure.
 * `test` names the test with its project; `title` is the same without it. An error outside any test has no `title` and
 * no `file`.
 * @returns {{ file?: string, title?: string, test: string, error: string }[]}
 */
export function failuresIn(reportText) {
  const report = JSON.parse(reportText);
  const failedTests = testsWithStatus(report, "unexpected");
  // Errors outside any test, for example a spec file that does not load.
  const otherErrors = listOf(report.errors ?? [], "errors").map((error) => ({
    test: "Outside any test",
    error: firstErrorLine([error]),
  }));
  const failures = [...failedTests, ...otherErrors];
  if (failures.length === 0) throw new Error("it names no failed test");
  return failures;
}
