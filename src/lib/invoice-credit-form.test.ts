import { describe, expect, it } from "vitest";

import type { InvoiceLine } from "./invoice";
import { type CreditRow, defaultCreditProjectId, readCreditRows } from "./invoice-credit-form";
import { FREE_HOURS_REASON } from "./invoice-credits";

const line = (projectId: string, minutes: number): InvoiceLine => ({
  projectId,
  project: projectId.toUpperCase(),
  minutes,
  rateCents: 6000,
  amountCents: minutes * 100,
});

const row = (over: Partial<CreditRow> = {}): CreditRow => ({
  id: "r1",
  kind: "credit",
  unit: "amount",
  value: "20",
  reason: "counted too high",
  projectId: "p1",
  ...over,
});

describe("defaultCreditProjectId", () => {
  it("is the line with the most minutes, the first of a tie, and undefined with no lines", () => {
    expect(defaultCreditProjectId([line("p1", 60), line("p2", 90)])).toBe("p2");
    expect(defaultCreditProjectId([line("p1", 90), line("p2", 90)])).toBe("p1");
    expect(defaultCreditProjectId([])).toBeUndefined();
  });
});

describe("readCreditRows", () => {
  const lines = [line("p1", 60), line("p2", 90)];
  const read = (r: CreditRow) => readCreditRows({ rows: [r], lines });

  it("reads an amount as cents and a trimmed reason", () => {
    expect(read(row({ reason: "  too high  " })).inputs).toEqual([
      { kind: "credit", projectId: "p1", reason: "too high", amountCents: 2000 },
    ]);
  });

  it("passes the id of a credit kept on the client into the input", () => {
    expect(read(row({ value: "20.00", reason: "Late delivery", pendingCreditId: "cc1" })).inputs).toEqual([
      { kind: "credit", projectId: "p1", reason: "Late delivery", amountCents: 2000, pendingCreditId: "cc1" },
    ]);
  });

  it("reads hours as 1,5 and 1:30 alike", () => {
    for (const value of ["1,5", "1:30", "90m", "1.5"]) {
      expect(read(row({ unit: "hours", value })).inputs[0]?.minutes).toBe(90);
    }
  });

  it("gives a row its own error and leaves it out for 0, empty, negative or too long", () => {
    for (const value of ["0", "", "-5"]) {
      const r = read(row({ value }));
      expect(r.inputs).toEqual([]);
      expect(r.errors.r1).toBeTruthy();
    }
    expect(read(row({ unit: "hours", value: "25.5" })).errors.r1).toBe("One credit can be up to 24 hours");
    expect(read(row({ reason: "  " })).errors.r1).toBe("Say why the credit is given");
    expect(read(row({ reason: "x".repeat(121) })).errors.r1).toBe("Keep the reason to 120 characters");
  });

  it("moves a row for a project that is gone to the default project", () => {
    expect(read(row({ projectId: "gone" })).inputs[0]?.projectId).toBe("p2");
  });

  it("sends free hours with the fixed reason and no reason typed", () => {
    expect(read(row({ kind: "freeHours", unit: "hours", value: "0.5", reason: "" })).inputs).toEqual([
      { kind: "freeHours", projectId: "p1", reason: FREE_HOURS_REASON, minutes: 30 },
    ]);
  });

  it("keeps the good rows when another fails", () => {
    const r = readCreditRows({ rows: [row({ id: "a" }), row({ id: "b", value: "" })], lines });
    expect(r.inputs).toHaveLength(1);
    expect(Object.keys(r.errors)).toEqual(["b"]);
  });
});
