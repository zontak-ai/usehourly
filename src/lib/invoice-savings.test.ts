import { describe, expect, it } from "vitest";

import type { InvoiceSnapshot } from "@/lib/invoice";
import { invoiceSavingsCents, isStruckLine, savingsLine, struckRates } from "@/lib/invoice-savings";

const line = { projectId: "p1", project: "Design", minutes: 600, rateCents: 8000, amountCents: 80000 };
// A $50.00 credit (5000) and 2 h of free hours at $80/h (16000) leave 59000 before tax.
const worked: Pick<InvoiceSnapshot, "lines" | "subtotalCents" | "listRateCents" | "currency"> = {
  currency: "USD",
  lines: [line],
  subtotalCents: 59000,
  listRateCents: 10000,
};

describe("invoiceSavingsCents", () => {
  it("is the usual-rate total minus what is billed, counting the credit and free hours", () => {
    expect(invoiceSavingsCents(worked)).toBe(41000);
  });
  it("leaves a 20% tax out: the same on a taxed invoice, whose subtotal is before tax", () => {
    const taxed = { ...worked, tax: { name: "VAT", rate: 2000, cents: 11800 }, totalCents: 70800 };
    expect(invoiceSavingsCents(taxed)).toBe(41000);
  });
  it("counts only the credit and free hours with no usual rate", () => {
    expect(invoiceSavingsCents({ ...worked, listRateCents: undefined })).toBe(21000);
  });
  it("counts only the rate difference with no credits", () => {
    expect(invoiceSavingsCents({ lines: [line], listRateCents: 10000 })).toBe(20000);
  });
  it("is undefined with nothing saved, or a usual rate below the billed rate", () => {
    expect(invoiceSavingsCents({ lines: [line] })).toBeUndefined();
    expect(invoiceSavingsCents({ lines: [line], listRateCents: 7000 })).toBeUndefined();
  });
});

describe("the struck rate and the savings sentence", () => {
  it("says the sentence exactly", () => {
    expect(savingsLine("$410.00")).toBe("Your rate saves you $410.00 on this invoice.");
  });
  it("lists one entry per line billed under the usual rate", () => {
    expect(struckRates(worked)).toEqual([{ label: "Design", rate: "$80.00/h", usual: "$100.00/h" }]);
    expect(isStruckLine(worked, line)).toBe(true);
  });
  it("is empty with a usual rate below the billed rate or none", () => {
    expect(struckRates({ ...worked, listRateCents: 7000 })).toEqual([]);
    expect(struckRates({ ...worked, listRateCents: undefined })).toEqual([]);
  });
});
