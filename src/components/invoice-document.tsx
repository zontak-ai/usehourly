import { InvoiceCreditRows } from "@/components/invoice-credit-rows";
import { InvoiceDocActions } from "@/components/invoice-doc-actions";
import { InvoiceLineCells, NARROW_LINE, WIDE_CELL, WIDE_TEXT } from "@/components/invoice-line-cells";
import { InvoiceOverdueNote } from "@/components/invoice-overdue-note";
import { formatDate } from "@/lib/dates";
import { formatDecimalHours, formatDuration } from "@/lib/duration";
import { formatMoney, type InvoiceSnapshot } from "@/lib/invoice";
import { count } from "@/lib/plural";
import { describeRounding } from "@/lib/rounding";
import { taxNumberLine, taxRowLabel } from "@/lib/tax";

/** What a page can safely read from the stored text, or null if it is not an invoice snapshot. */
export function readSnapshot(json: string): InvoiceSnapshot | null {
  try {
    const s = JSON.parse(json) as InvoiceSnapshot;
    return s && typeof s.number === "string" && Array.isArray(s.lines) && s.seller && s.client ? s : null;
  } catch {
    return null;
  }
}

/**
 * One invoice as a page, from its frozen copy: seller, number and dates, paid or overdue, bill-to, the lines and total,
 * notes, how to pay, the time detail, and Download PDF / Print. The client's private link page and the freelancer's own
 * invoice page both show this, so the two can never differ.
 */
export function InvoiceDocument({
  s,
  paidDate,
  inApp = false,
  preview = false,
}: {
  s: InvoiceSnapshot;
  paidDate: string | null;
  /** Shown inside the app (the page has its own title): the invoice's title is a second-level heading. */
  inApp?: boolean;
  /** A preview under the invoice's own header (Invoices, 2026-10-24): headings one level down, no Download / Print. */
  preview?: boolean;
}) {
  const Title = preview ? "h3" : inApp ? "h2" : "h1";
  const Sub = preview ? "h4" : "h2";
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {s.seller.logo && (
            // biome-ignore lint/performance/noImgElement: a small data-URL logo from the invoice itself
            <img src={s.seller.logo} alt="" className="size-14 rounded-md object-contain" />
          )}
          <div>
            <p className="text-lg font-semibold">{s.seller.name}</p>
            {s.seller.address && (
              <p className="text-muted-foreground text-sm whitespace-pre-line">{s.seller.address}</p>
            )}
            {s.seller.ein && <p className="text-muted-foreground text-sm">EIN {s.seller.ein}</p>}
            {s.seller.taxNumber && <p className="text-muted-foreground text-sm">{taxNumberLine(s.seller.taxNumber)}</p>}
            <p className="text-muted-foreground text-sm">{s.seller.email}</p>
          </div>
        </div>
        <div className="text-right">
          <Title className="text-2xl font-semibold tracking-tight">Invoice {s.number}</Title>
          <p className="text-muted-foreground text-sm">Issued {formatDate(s.issueDate, "day")}</p>
          {s.dueDate && <p className="text-muted-foreground text-sm">Due {formatDate(s.dueDate, "day")}</p>}
          <p className="text-muted-foreground text-sm">
            For {formatDate(s.periodFrom, "day")} – {formatDate(s.periodTo, "day")}
          </p>
        </div>
      </div>

      {paidDate ? (
        <p className="border-success-bright/60 bg-success-soft text-success rounded-xl border p-3 text-sm font-medium">
          Paid on {formatDate(paidDate, "day")}. Thank you.
        </p>
      ) : (
        <InvoiceOverdueNote dueDate={s.dueDate} paidDate={paidDate} />
      )}

      <section className="bg-card relative rounded-xl border p-4">
        {paidDate && (
          <span
            aria-hidden
            className="font-display text-success ring-success-bright pointer-events-none absolute top-3 right-4 rotate-[-10deg] rounded-md px-3 text-2xl font-extrabold tracking-widest opacity-90 ring-4 ring-inset motion-safe:animate-[stamp_.45s_cubic-bezier(.2,1.6,.4,1)]"
          >
            PAID
          </span>
        )}
        <p className="text-muted-foreground text-sm">Bill to</p>
        <p className="font-medium">{s.client.legalName || s.client.name}</p>
        {s.client.address && <p className="text-muted-foreground text-sm whitespace-pre-line">{s.client.address}</p>}
      </section>

      <div className="bg-card overflow-x-auto rounded-xl border">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-muted-foreground border-b text-left">
              <th className="px-3 py-2 font-medium">Project</th>
              <th className={`px-3 py-2 text-right font-medium ${WIDE_CELL}`}>
                <span className={WIDE_TEXT}>Hours</span>
              </th>
              <th className={`px-3 py-2 text-right font-medium ${WIDE_CELL}`}>
                <span className={WIDE_TEXT}>Rate</span>
              </th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={l.projectId} className="border-b last:border-0">
                <InvoiceLineCells label={l.project} minutes={l.minutes} rateCents={l.rateCents} currency={s.currency} />
                <td className="px-3 py-2 text-right max-sm:whitespace-nowrap">
                  {formatMoney(l.amountCents, s.currency)}
                </td>
              </tr>
            ))}
            <InvoiceCreditRows credits={s.credits} currency={s.currency} />
          </tbody>
          <tfoot>
            {(s.tax || (s.credits?.length ?? 0) > 0) && (
              <>
                <tr>
                  <td className="px-3 pt-3" colSpan={3}>
                    Subtotal
                  </td>
                  <td className="px-3 pt-3 text-right max-sm:whitespace-nowrap">
                    {formatMoney(s.subtotalCents ?? 0, s.currency)}
                  </td>
                </tr>
                {s.tax && (
                  <tr>
                    <td className="px-3 pt-1 max-sm:[overflow-wrap:anywhere]" colSpan={3}>
                      {taxRowLabel(s.tax)}
                    </td>
                    <td className="px-3 pt-1 text-right max-sm:whitespace-nowrap">
                      {formatMoney(s.tax.cents, s.currency)}
                    </td>
                  </tr>
                )}
              </>
            )}
            <tr className="font-semibold">
              <td className="px-3 py-3">
                Total
                <span className={NARROW_LINE}>{`${formatDecimalHours(s.totalMinutes)} h`}</span>
              </td>
              <td className={`px-3 py-3 text-right ${WIDE_CELL}`}>
                <span className={WIDE_TEXT}>{formatDecimalHours(s.totalMinutes)}</span>
              </td>
              <td />
              <td className="px-3 py-3 text-right text-base max-sm:whitespace-nowrap">
                {formatMoney(s.totalCents, s.currency)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {s.rounding && (
        <p className="text-muted-foreground text-sm">
          {describeRounding(s.rounding)}
          {s.loggedMinutes !== undefined && ` Logged: ${formatDecimalHours(s.loggedMinutes)} h.`}
        </p>
      )}

      {s.notes && <p className="text-sm break-words whitespace-pre-wrap">{s.notes}</p>}

      {s.seller.paymentInstructions && !paidDate && (
        <section className="bg-card rounded-xl border p-4">
          <Sub className="text-base font-semibold">How to pay</Sub>
          <p className="mt-1 text-sm break-words whitespace-pre-wrap">{s.seller.paymentInstructions}</p>
        </section>
      )}

      {s.includeDetail && s.detail.length > 0 && (
        <details className="bg-card rounded-xl border p-4">
          <summary className="cursor-pointer text-base font-semibold">
            Time detail ({count(s.detail.length, "entry", "entries")})
          </summary>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {s.detail.map((d) => (
              <li key={`${d.date}|${d.project}|${d.note}|${d.minutes}`} className="grid gap-0.5">
                <span className="text-muted-foreground tabular-nums">
                  {formatDate(d.date, "day")} · {d.project} · {formatDuration(d.minutes)}
                </span>
                {d.note && <span className="break-words whitespace-pre-wrap">{d.note}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {!preview && <InvoiceDocActions snapshot={s} />}
    </>
  );
}
