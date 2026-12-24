import { formatDuration } from "@/lib/duration";
import { formatMoney } from "@/lib/money";
import type { ShareSnapshot } from "@/lib/timesheet-share";

type Bill = NonNullable<ShareSnapshot["bill"]>;

/**
 * The bill frozen with the link: one row per project (hours, rate, amount) and one total, in the bill's currency.
 * Every figure is written as stored, never worked out again, so the client approves exactly what the freelancer saw.
 * It has no `print:hidden`, and the card is kept whole on one printed page so no row is cut off from the total.
 */
export function BillTable({ bill }: { bill: Bill }) {
  return (
    <section aria-label="Bill" className="bg-card break-inside-avoid overflow-hidden rounded-xl border">
      <h2 className="bg-band-2 border-b px-4 py-3 text-base font-semibold">Bill</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-muted-foreground border-b text-left">
              <th className="px-3 py-2 font-medium">Project</th>
              <th className="px-3 py-2 text-right font-medium">Hours</th>
              <th className="px-3 py-2 text-right font-medium">Rate</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {bill.lines.map((line) => (
              <tr key={line.project} className="border-b">
                <td className="px-3 py-2 font-medium">{line.project}</td>
                <td className="px-3 py-2 text-right">{formatDuration(line.minutes)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {`${formatMoney(line.rateCents, bill.currency)}/h`}
                </td>
                <td className="px-3 py-2 text-right">{formatMoney(line.amountCents, bill.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="px-3 py-2">Total</td>
              <td className="px-3 py-2 text-right">{formatDuration(bill.totalMinutes)}</td>
              <td className="px-3 py-2" />
              <td className="px-3 py-2 text-right">{formatMoney(bill.totalCents, bill.currency)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
