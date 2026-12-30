import { InvoiceLineCells } from "@/components/invoice-line-cells";
import { formatDecimalHours } from "@/lib/duration";
import { creditRowsOf } from "@/lib/invoice-credit-rows";
import type { InvoiceCredit } from "@/lib/invoice-credits";
import { formatMoney } from "@/lib/money";

/**
 * The credit and free-hours rows of an invoice table, after the project lines. Amounts are negative ("−$40.00"); hours
 * and rate are blank for a money credit. `columns` is 4 for the invoice page (Project, Hours, Rate, Amount; below `sm`
 * the hours and rate stand under the name, `InvoiceLineCells`) and 3 for the form's preview (name, "h × rate", amount).
 * The amounts are written in `currency`. This file is not a client module: the shared invoice page draws it on the
 * server, so it must not call a hook. The reason is the freelancer's own text: drawn as text only.
 */
export function InvoiceCreditRows({
  credits,
  currency,
  columns = 4,
}: {
  credits: InvoiceCredit[] | undefined;
  /** Required, so no caller leans on the page's currency; an old invoice without one reads as the default. */
  currency: string | undefined;
  columns?: 3 | 4;
}) {
  const rows = creditRowsOf(credits);
  const show = (cents: number) => `−${formatMoney(-cents, currency)}`;
  const rate = (cents: number) => formatMoney(cents, currency);
  const cell = columns === 4 ? "px-3 py-2" : "px-4 py-2";
  const amountCell = `${cell} text-right font-mono font-medium${columns === 4 ? " max-sm:whitespace-nowrap" : ""}`;
  return (
    <>
      {rows.map((r, i) => {
        const hours = r.minutes > 0 ? formatDecimalHours(r.minutes) : "";
        return (
          // The rows have no id of their own; they never reorder on a page.
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list drawn from a frozen invoice
          <tr key={i} className="border-b last:border-0">
            {columns === 4 ? (
              <InvoiceLineCells
                label={r.label}
                minutes={r.minutes > 0 ? r.minutes : null}
                rateCents={r.rateCents}
                currency={currency}
              />
            ) : (
              <>
                <td className={`${cell} font-medium`}>{r.label}</td>
                <td className={`${cell} text-muted-foreground text-right font-mono`}>
                  {hours && `${hours} h × ${rate(r.rateCents)}`}
                </td>
              </>
            )}
            <td className={amountCell}>{show(r.amountCents)}</td>
          </tr>
        );
      })}
    </>
  );
}
