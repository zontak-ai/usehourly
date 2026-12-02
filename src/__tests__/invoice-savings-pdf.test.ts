import { describe, expect, it } from "vitest";

import { buildInvoicePdf } from "@/lib/invoice-pdf";

import { pdfSnapshot } from "./helpers/invoice-snapshot";

/** The worked example: Design, 10 h at $80/h, usual rate $100/h, a $50 credit and 2 h free hours ($410 saved). */
const worked = () =>
  pdfSnapshot({
    currency: "USD",
    lines: [{ projectId: "p1", project: "Design", minutes: 600, rateCents: 8000, amountCents: 80000 }],
    totalMinutes: 600,
    listRateCents: 10000,
    credits: [
      { kind: "credit", projectId: "p1", reason: "counted too high", minutes: 0, rateCents: 8000, amountCents: 5000 },
      {
        kind: "freeHours",
        projectId: "p1",
        reason: "Free hours, on us",
        minutes: 120,
        rateCents: 8000,
        amountCents: 16000,
      },
    ],
    subtotalCents: 59000,
    totalCents: 59000,
  });

describe("the PDF with a usual rate", () => {
  it("shows both rates and the savings line with the exact amount", async () => {
    const pdf = (await buildInvoicePdf(worked())).output();
    expect(pdf).toContain("$100.00/h");
    expect(pdf).toContain("$80.00/h");
    expect(pdf).toContain("Your rate saves you $410.00 on this invoice.");
  });

  it("shows nothing about savings with no usual rate, credit or free hours", async () => {
    const pdf = (await buildInvoicePdf(pdfSnapshot())).output();
    expect(pdf).not.toContain("saves you");
    expect(pdf).not.toContain("$100.00/h");
  });

  it("still prints HOW TO PAY and its text, after the savings line", async () => {
    const snap = worked();
    snap.seller.paymentInstructions = "Bank transfer to IBAN 123";
    const pdf = (await buildInvoicePdf(snap)).output();
    expect(pdf).toContain("HOW TO PAY");
    expect(pdf).toContain("Bank transfer to IBAN 123");
    expect(pdf.indexOf("saves you")).toBeLessThan(pdf.indexOf("HOW TO PAY"));
  });
});
