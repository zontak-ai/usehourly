import { amountCents, formatMoney, type InvoiceLine, type InvoiceSnapshot } from "@/lib/invoice";

/** Whether the client's usual rate is higher than the rate billed on this line (so it is shown struck through). */
export function isStruckLine(s: Pick<InvoiceSnapshot, "listRateCents">, l: InvoiceLine): boolean {
  return s.listRateCents !== undefined && s.listRateCents > l.rateCents;
}

/**
 * What the client saves on this invoice: the lines at the usual rate (never below the billed rate) minus what is billed
 * before tax, so credits and free hours count. Returns undefined when nothing is saved.
 */
export function invoiceSavingsCents(
  s: Pick<InvoiceSnapshot, "lines" | "subtotalCents" | "listRateCents">,
): number | undefined {
  const usual = s.lines.reduce(
    (sum, l) => sum + amountCents(l.minutes, Math.max(s.listRateCents ?? 0, l.rateCents)),
    0,
  );
  const billed = s.subtotalCents ?? s.lines.reduce((sum, l) => sum + l.amountCents, 0);
  const saved = usual - billed;
  return saved > 0 ? saved : undefined;
}

/** The thank-you line shown under the totals and in the email; `amount` is already formatted money. */
export function savingsLine(amount: string): string {
  return `Your rate saves you ${amount} on this invoice.`;
}

/** One entry per line billed under the client's usual rate: its project and both rates as "/h" text. Empty when none. */
export function struckRates(
  s: Pick<InvoiceSnapshot, "lines" | "listRateCents" | "currency">,
): { label: string; rate: string; usual: string }[] {
  const { listRateCents } = s;
  if (listRateCents === undefined) return [];
  return s.lines
    .filter((l) => isStruckLine(s, l))
    .map((l) => ({
      label: l.project,
      rate: `${formatMoney(l.rateCents, s.currency)}/h`,
      usual: `${formatMoney(listRateCents, s.currency)}/h`,
    }));
}
