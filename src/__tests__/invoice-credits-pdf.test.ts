import { describe, expect, it } from "vitest";

import { buildInvoicePdf } from "@/lib/invoice-pdf";
import { describeRounding } from "@/lib/rounding";

import { pdfSnapshot } from "./helpers/invoice-snapshot";

/**
 * A saved invoice with credits, to its printed PDF: the credit and free-hours rows come after the project lines, then
 * Subtotal (with a credit or a tax), the tax row (with a tax) and Total. Snapshots are built by hand, as the server
 * freezes them (the maths itself is proved in the credits and tax journeys).
 */
const credit = {
  kind: "credit" as const,
  projectId: "p1",
  reason: "counted too high on one day",
  minutes: 0,
  rateCents: 10000,
  amountCents: 2000,
};
const free = {
  kind: "freeHours" as const,
  projectId: "p1",
  reason: "Free hours, on us",
  minutes: 30,
  rateCents: 10000,
  amountCents: 5000,
};

describe("the PDF of an invoice with credits", () => {
  it("prints both credit rows, the subtotal, the tax row and the total on a taxed invoice", async () => {
    const pdf = (
      await buildInvoicePdf(
        pdfSnapshot({
          credits: [credit, free],
          subtotalCents: 8000,
          tax: { name: "VAT", rate: 2000, cents: 1600 },
          totalCents: 9600,
        }),
      )
    ).output();
    expect(pdf).toContain("counted too high on one day");
    expect(pdf).toContain("Free hours, on us");
    expect(pdf).toContain("-£20.00");
    expect(pdf).toContain("-£50.00");
    expect(pdf).toContain("0.5");
    expect(pdf).toContain("Subtotal");
    expect(pdf).toContain("£80.00");
    expect(pdf).toContain("VAT \\(20%\\)");
    expect(pdf).toContain("£16.00");
    expect(pdf).toContain("£96.00");
  });

  it("prints a Subtotal on an untaxed invoice that has a credit", async () => {
    const pdf = (
      await buildInvoicePdf(pdfSnapshot({ credits: [credit], subtotalCents: 13000, totalCents: 13000 }))
    ).output();
    expect(pdf).toContain("Subtotal");
    expect(pdf).toContain("counted too high on one day");
    expect(pdf).toContain("-£20.00");
    expect(pdf).toContain("£130.00");
    expect(pdf).not.toContain("VAT");
  });

  it("prints the rounding rule and the logged time under the table", async () => {
    const rounding = { step: 15, mode: "up" as const, min: 0 };
    const pdf = (await buildInvoicePdf(pdfSnapshot({ rounding, loggedMinutes: 90 }))).output();
    expect(pdf).toContain(describeRounding(rounding));
    expect(pdf).toContain("Logged: 1.50 h.");
  });

  it("prints an invoice with no credits exactly as before", async () => {
    const pdf = (await buildInvoicePdf(pdfSnapshot())).output();
    expect(pdf).not.toContain("Subtotal");
    expect(pdf).not.toContain("Free hours");
    expect(pdf).toContain("£150.00");
  });
});
