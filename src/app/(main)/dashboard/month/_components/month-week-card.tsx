import { addDays, fromISODate, startOfWeek } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { buildSheet, dateRange, type SheetEntry } from "@/lib/timesheet";

const weekOf = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// Seven days and the project's total: the name sits on its own line so these fit a 390px phone.
const COLUMNS = "grid grid-cols-8 gap-1 text-right font-mono text-xs tabular-nums";

/**
 * The open day's Monday–Sunday week by project: one row per project (biggest first) with its hours on each day and its
 * total, and the week total. Counts the entries it is given, so it follows the project filter.
 */
export function MonthWeekCard({ day, entries }: { day: string; entries: SheetEntry[] }) {
  const start = startOfWeek(day);
  const days = dateRange(start, addDays(start, 6), addDays);
  const sheet = buildSheet(entries.filter((e) => e.date >= days[0] && e.date <= days[6]));
  const rows = [...sheet.rows].sort((a, b) => b.total - a.total);
  const title = `Week of ${weekOf.format(fromISODate(start))}`;

  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-2xl border bg-card p-4 order-4 md:col-span-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold text-sm">{title}</h2>
        <span data-week-total-card className="font-mono font-semibold text-sm tabular-nums">
          {formatDuration(sheet.total)}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No time this week.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div aria-hidden className={`${COLUMNS} text-muted-foreground uppercase`}>
            {[...DAY_NAMES, "Total"].map((n) => (
              <span key={n}>{n}</span>
            ))}
          </div>
          {rows.map((r) => (
            <div key={r.projectId} data-week-project className="flex flex-col gap-1">
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: r.color }} />
                <span className="truncate">{r.project}</span>
              </p>
              <div className={COLUMNS}>
                {days.map((d, i) => (
                  <span key={d} data-week-day={DAY_NAMES[i]} className="text-foreground/85">
                    {r.cells[d]?.minutes ? formatDuration(r.cells[d].minutes) : ""}
                  </span>
                ))}
                <span data-week-project-total className="font-semibold">
                  {formatDuration(r.total)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
