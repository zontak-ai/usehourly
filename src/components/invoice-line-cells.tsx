import { formatDecimalHours } from "@/lib/duration";
import { formatMoney } from "@/lib/money";

/** An hours or rate cell below `sm` on screen: it keeps its column, so `colSpan` stays right, but takes no room. */
export const WIDE_CELL = "max-sm:not-print:p-0";
/** Text of an hours or rate column: shown from `sm` up and on paper. */
export const WIDE_TEXT = "hidden sm:inline print:inline";
/** The line under a name that replaces those columns: shown only below `sm` on screen. */
export const NARROW_LINE = "text-muted-foreground block font-normal sm:hidden print:hidden";

/**
 * The name, hours and rate cells of one invoice row. Below `sm` on screen the hours and rate stand under the name, so the
 * amount stays inside the card; from `sm` up and on paper they have their own columns. `minutes` null leaves hours and
 * rate blank. This file is not a client module: the shared invoice page draws it on the server, so it must not call a
 * hook.
 */
export function InvoiceLineCells({
  label,
  minutes,
  rateCents,
  currency,
}: {
  label: string;
  minutes: number | null;
  rateCents: number;
  currency: string | undefined;
}) {
  const hours = minutes === null ? "" : formatDecimalHours(minutes);
  const rate = formatMoney(rateCents, currency);
  return (
    <>
      {/* The name is the person's own text: without a space to break at, it would push the amount out of the card. */}
      <td className="px-3 py-2 font-medium max-sm:[overflow-wrap:anywhere]">
        {label}
        {hours && <span className={NARROW_LINE}>{`${hours} h at ${rate}/h`}</span>}
      </td>
      <td className={`px-3 py-2 text-right ${WIDE_CELL}`}>{hours && <span className={WIDE_TEXT}>{hours}</span>}</td>
      <td className={`px-3 py-2 text-right ${WIDE_CELL}`}>
        {hours && <span className={WIDE_TEXT}>{`${rate}/h`}</span>}
      </td>
    </>
  );
}
