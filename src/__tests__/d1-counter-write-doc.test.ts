import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

/** Triage finds the D1 counter-write error from the log table; the note and both links must stay exact. */
const INCIDENT = "docs/incidents/2026-12-18-d1-counter-write-invalid-array-buffer.md";
const incident = readFileSync(INCIDENT, "utf8");
const tableRows = readFileSync("docs/operations.md", "utf8")
  .split("\n")
  .filter((line) => line.startsWith("|"));
const rowWith = (event: string) => tableRows.find((line) => line.includes(`\`${event}\``)) ?? "";

describe("D1 'Invalid array buffer length' incident note (issue #595)", () => {
  it("names the error, the call, the incident id, the log events and the status", () => {
    for (const text of [
      "Invalid array buffer length",
      "prisma.rateLimit.updateMany()",
      "usehourly:a4348c3200ca8cee",
      "mcp_rate_limit_failed",
      "mcp_fail_counter_failed",
      "drill_limit_failed",
      "src/lib/rate-limit.ts",
      "Status: no root-cause hunt. Reopen only if it recurs.",
    ]) {
      expect(incident, `incident note lacks "${text}"`).toContain(text);
    }
  });

  it("is linked from the mcp_rate_limit_failed and drill_limit_failed rows of docs/operations.md", () => {
    expect(rowWith("mcp_rate_limit_failed")).toContain(INCIDENT);
    expect(rowWith("mcp_rate_limit_failed")).toContain("reopen only if it recurs");
    expect(rowWith("drill_limit_failed")).toContain(INCIDENT);
  });
});
