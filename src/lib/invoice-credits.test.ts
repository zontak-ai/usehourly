import { describe, expect, it } from "vitest";

import type { InvoiceLine } from "./invoice";
import { FREE_HOURS_REASON, type InvoiceCreditInput, invoiceMoney, priceCredits } from "./invoice-credits";

const line = (projectId: string, minutes: number, rateCents: number): InvoiceLine => ({
  projectId,
  project: projectId,
  minutes,
  rateCents,
  amountCents: Math.round((minutes * rateCents) / 60),
});

const VAT = { name: "VAT", rate: 2000 };
const credit = (over: Partial<InvoiceCreditInput>): InvoiceCreditInput => ({
  kind: "credit",
  projectId: "a",
  reason: "counted too high on one day",
  ...over,
});

describe("invoiceMoney", () => {
  const lines = [line("a", 600, 10000)];
  const credits = priceCredits(
    [credit({ minutes: 60 }), { kind: "freeHours", projectId: "a", reason: "", minutes: 120 }],
    lines,
  );

  it("takes credits and free hours off before tax", () => {
    expect(invoiceMoney({ servicesCents: 100000, credits, tax: VAT })).toEqual({
      creditCents: 30000,
      subtotalCents: 70000,
      tax: { name: "VAT", rate: 2000, cents: 14000 }, // on 70000, not on 100000 (20000)
      totalCents: 84000,
      leftoverCents: 0,
    });
  });

  it("adds no tax when there is none", () => {
    const money = invoiceMoney({ servicesCents: 100000, credits, tax: null });
    expect(money.tax).toBeNull();
    expect(money.totalCents).toBe(70000);
  });

  it("cuts a credit larger than the invoice to fit and returns the leftover", () => {
    const big = priceCredits([credit({ amountCents: 125000 })], lines);
    expect(invoiceMoney({ servicesCents: 100000, credits: big, tax: null })).toEqual({
      creditCents: 100000,
      subtotalCents: 0,
      tax: null,
      totalCents: 0,
      leftoverCents: 25000,
    });
  });

  it("takes an invoice to exactly zero with no leftover and no tax", () => {
    const exact = priceCredits([credit({ amountCents: 100000 })], lines);
    const money = invoiceMoney({ servicesCents: 100000, credits: exact, tax: VAT });
    expect(money).toMatchObject({ totalCents: 0, leftoverCents: 0, subtotalCents: 0 });
    expect(money.tax?.cents).toBe(0);
  });
});

describe("priceCredits", () => {
  it("names free hours, whatever reason was sent, and prices 90 minutes at 7500/h as 11250", () => {
    const [free] = priceCredits(
      [{ kind: "freeHours", projectId: "a", reason: "my own words", minutes: 90 }],
      [line("a", 90, 7500)],
    );
    expect(free).toEqual({
      kind: "freeHours",
      projectId: "a",
      reason: FREE_HOURS_REASON,
      minutes: 90,
      rateCents: 7500,
      amountCents: 11250,
    });
  });

  it("keeps a money credit's amount, with 0 minutes and the project's rate", () => {
    const [c] = priceCredits([credit({ amountCents: 777 })], [line("a", 60, 7500)]);
    expect(c).toMatchObject({ minutes: 0, rateCents: 7500, amountCents: 777, reason: "counted too high on one day" });
  });

  it("prices each credit at the rate of the project it names", () => {
    const lines = [line("a", 60, 10000), line("b", 60, 5000)];
    const [free, hours] = priceCredits(
      [{ kind: "freeHours", projectId: "b", reason: "", minutes: 60 }, credit({ projectId: "a", minutes: 60 })],
      lines,
    );
    expect(free).toMatchObject({ amountCents: 5000, rateCents: 5000 });
    expect(hours).toMatchObject({ amountCents: 10000, rateCents: 10000 });
  });

  it("throws for a project that is not on the invoice", () => {
    expect(() => priceCredits([credit({ projectId: "zzz", minutes: 5 })], [line("a", 60, 10000)])).toThrow(
      "That credit names a project that is not on this invoice.",
    );
  });
});
