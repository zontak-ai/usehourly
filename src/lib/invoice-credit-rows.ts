import type { InvoiceCredit } from "./invoice-credits";

/** A credit as one row of an invoice table: `amountCents` is negative, `minutes` is 0 for a money credit. */
export type CreditDisplayRow = { label: string; minutes: number; rateCents: number; amountCents: number };

/** The rows a table draws for an invoice's credits, in order. Only the sign changes; no figure is worked out here. */
export function creditRowsOf(credits: InvoiceCredit[] | undefined): CreditDisplayRow[] {
  return (credits ?? []).map((c) => ({
    label: c.reason,
    minutes: c.minutes,
    rateCents: c.rateCents,
    amountCents: -c.amountCents,
  }));
}
