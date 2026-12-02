import { describe, expect, it } from "vitest";

import type { InvoiceCreditInput } from "./invoice-credits";
import { buildInvoiceRequest } from "./invoice-request";

const form = {
  from: "2026-12-01",
  to: "2026-12-02",
  number: "2026-001",
  netDays: "30",
  notes: "thanks",
  includeDetail: true,
  compactNotes: false,
  includeInvoiced: false,
  addTax: false,
};

describe("buildInvoiceRequest", () => {
  it("makes the body preview and create take, with the credits as given", () => {
    const credits: InvoiceCreditInput[] = [{ kind: "credit", projectId: "p1", reason: "x", amountCents: 2000 }];
    expect(buildInvoiceRequest({ client: { id: "c1" }, today: "2026-12-02", form, credits })).toEqual({
      clientId: "c1",
      from: "2026-12-01",
      to: "2026-12-02",
      number: "2026-001",
      issueDate: "2026-12-02",
      dueDate: "2027-01-01",
      notes: "thanks",
      includeDetail: true,
      compactNotes: false,
      includeInvoiced: false,
      addTax: false,
      credits,
    });
  });

  it("has no due date for terms that are not a number, and no request without a client or a date", () => {
    const base = { client: { id: "c1" }, today: "2026-12-02", form: { ...form, netDays: "" }, credits: [] };
    expect(buildInvoiceRequest(base)?.dueDate).toBeNull();
    expect(buildInvoiceRequest({ ...base, client: undefined })).toBeNull();
    expect(buildInvoiceRequest({ ...base, today: null })).toBeNull();
  });
});
