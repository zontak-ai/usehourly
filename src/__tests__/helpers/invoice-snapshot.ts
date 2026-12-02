import type { InvoiceSnapshot } from "@/lib/invoice";

/** A saved invoice as the PDF draws it: £150.00 for 1.5 h of "Website", no tax, no credits; `over` changes any field. */
export const pdfSnapshot = (over: Partial<InvoiceSnapshot> = {}): InvoiceSnapshot => ({
  currency: "GBP",
  seller: { name: "Jo", ein: null, address: null, email: "jo@example.com", logo: null },
  client: { name: "Acme" },
  number: "INV-1",
  issueDate: "2026-11-01",
  dueDate: null,
  periodFrom: "2026-10-01",
  periodTo: "2026-10-31",
  notes: "",
  includeDetail: false,
  lines: [{ projectId: "p1", project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 }],
  detail: [],
  totalMinutes: 90,
  totalCents: 15000,
  ...over,
});
