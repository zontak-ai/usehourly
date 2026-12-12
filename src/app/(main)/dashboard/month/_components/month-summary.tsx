import { MonthFacts } from "./month-facts";
import { MonthProgress } from "./month-progress";

/**
 * "This month": the month's hours against its goal and the plain line of facts (days worked, busiest, average), as one
 * small tile of the bento grid, under the calendar; it takes any height left so the two columns end on one line (2026-12-12, the owner picked layout B, the bento shelf). Styled like the
 * week card beside it, so the tiles read as one set.
 */
export function MonthSummary(props: {
  month: { first: string; last: string };
  /** Every project's entries (the bar), and the shown month's day totals (the facts, which follow the filter). */
  entries: Parameters<typeof MonthProgress>[0]["entries"];
  goal: Parameters<typeof MonthProgress>[0]["goal"];
  dayTotals: Record<string, number>;
}) {
  const worked = Object.values(props.dayTotals).some((m) => m > 0);
  return (
    <section aria-label="This month" className="order-3 flex flex-col gap-3 rounded-2xl border bg-card p-4 md:flex-1">
      <h2 className="font-semibold text-sm">This month</h2>
      <MonthProgress month={props.month} entries={props.entries} goal={props.goal} />
      {worked ? (
        <MonthFacts dayTotals={props.dayTotals} />
      ) : (
        <p className="text-muted-foreground text-sm">No time logged this month yet.</p>
      )}
    </section>
  );
}
