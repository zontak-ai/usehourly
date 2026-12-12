import type { ComponentProps, ReactNode } from "react";

import { PeriodStepper } from "@/components/period-stepper";
import { Button } from "@/components/ui/button";
import { addMonths, fromISODate } from "@/lib/dates";

import { MonthCalendar } from "./month-calendar";

const monthTitle = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

/**
 * The calendar tile of the bento grid: "‹ November 2026 ›" (and "This month" when away) over the calendar, at its own
 * compact height (a stretched grid made the rows tall and pushed drop targets off a laptop screen).
 */
export function MonthCalendarTile({
  first,
  thisMonth,
  goMonth,
  ...calendar
}: ComponentProps<typeof MonthCalendar> & {
  first: string;
  thisMonth: string;
  goMonth: (first: string) => void;
}) {
  return (
    <section aria-label="Calendar" className="order-1 flex min-w-0 flex-col gap-3">
      <div className="flex items-center gap-2">
        <PeriodStepper
          className="flex-1"
          label={monthTitle.format(fromISODate(first))}
          prev="Previous month"
          next="Next month"
          onPrev={() => goMonth(addMonths(first, -1))}
          onNext={() => goMonth(addMonths(first, 1))}
        />
        {/* Only when looking at another month. */}
        {first !== thisMonth && (
          <Button variant="outline" className="h-10" onClick={() => goMonth(thisMonth)}>
            This month
          </Button>
        )}
      </div>
      <MonthCalendar {...calendar} />
    </section>
  );
}

/**
 * The bento grid's left column: the calendar, then "This month" (which grows, so both columns end on one line). In the
 * whole-month view the list beside it is long, so the column keeps its own height and stays in view (`sticky`, under
 * the top bar). On a phone it dissolves (`contents`), so the tiles stack as calendar, day, this month, week.
 */
export function MonthLeftColumn({ sticky, children }: { sticky: boolean; children: ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col gap-4 max-md:contents ${sticky ? "md:sticky md:top-24 md:self-start" : ""}`}>
      {children}
    </div>
  );
}
