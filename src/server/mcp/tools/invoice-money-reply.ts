import type { InvoiceSnapshot } from "@/lib/invoice";

import { round2 } from "./format";

const dollars = (cents: number) => round2(cents / 100);

/** The credit, tax and subtotal part of an invoice reply, in dollars. Empty or null when the invoice has none. */
export function describeInvoiceMoney(s: Pick<InvoiceSnapshot, "subtotalCents" | "tax" | "credits">) {
  return {
    subtotal: s.subtotalCents === undefined ? null : dollars(s.subtotalCents),
    tax: s.tax ? { name: s.tax.name, rate: s.tax.rate, amount: dollars(s.tax.cents) } : null,
    credits: (s.credits ?? []).map((c) => ({
      kind: c.kind,
      project_id: c.projectId,
      reason: c.reason,
      minutes: c.minutes,
      rate: dollars(c.rateCents),
      amount: dollars(c.amountCents),
    })),
  };
}
