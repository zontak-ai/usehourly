import { formatDecimalHours } from "@/lib/duration";
import type { InvoiceSnapshot } from "@/lib/invoice";
import { formatMoneyForPdf as formatMoney } from "@/lib/money";
import { taxRowLabel } from "@/lib/tax";

/**
 * The rows of the PDF's totals foot: Subtotal and the tax row (only with a tax), then Total, which carries the hours.
 * `plainRows` is how many rows above Total are drawn plain; only Total is bold.
 */
export function invoicePdfFoot(s: InvoiceSnapshot): { rows: string[][]; plainRows: number } {
  const rows = [
    ...(s.tax || s.credits?.length ? [["Subtotal", "", "", formatMoney(s.subtotalCents ?? 0, s.currency)]] : []),
    ...(s.tax ? [[taxRowLabel(s.tax), "", "", formatMoney(s.tax.cents, s.currency)]] : []),
    ["Total", formatDecimalHours(s.totalMinutes), "", formatMoney(s.totalCents, s.currency)],
  ];
  return { rows, plainRows: rows.length - 1 };
}
