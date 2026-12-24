import { addDays, fromISODate, startOfWeek } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { buildSheet, dateRange, type SheetEntry } from "@/lib/timesheet";

const weekOf = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// One soft band per project, no grid lines. Wide: name, seven days and the total on ONE line (the header row shares the
// same columns). Phone: name and total on top, the seven days under them in the same band, each with its day letters.
const BAND_COLUMNS = "grid-cols-7 md:grid-cols-[minmax(8rem,1.6fr)_repeat(7,minmax(0,1fr))_4rem]";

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
    <section aria-label={title} className="bg-card order-4 flex flex-col gap-3 rounded-2xl border p-4 md:col-span-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span data-week-total-card className="font-mono text-sm font-semibold tabular-nums">
          {formatDuration(sheet.total)}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No time this week.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div
            aria-hidden
            className={`text-muted-foreground hidden gap-1 px-3 text-right text-xs uppercase md:grid ${BAND_COLUMNS}`}
          >
            <span />
            {DAY_NAMES.map((n) => (
              <span key={n}>{n}</span>
            ))}
            <span>Total</span>
          </div>
          {rows.map((r) => (
            <div
              key={r.projectId}
              data-week-project
              className={`bg-muted/50 grid items-center gap-x-1 gap-y-2 rounded-xl px-3 py-2.5 font-mono text-xs tabular-nums ${BAND_COLUMNS}`}
            >
              <p className="order-1 col-span-5 flex min-w-0 items-center gap-2 font-sans text-sm md:col-span-1">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: r.color }} />
                <span className="truncate">{r.project}</span>
              </p>
              {days.map((d, i) => {
                const minutes = r.cells[d]?.minutes;
                return (
                  <span
                    key={d}
                    data-week-day={DAY_NAMES[i]}
                    data-day-name={DAY_NAMES[i].slice(0, 2)}
                    className={`text-foreground/85 before:text-muted-foreground order-3 flex flex-col items-end before:text-[10px] before:uppercase before:content-[attr(data-day-name)] md:order-2 md:before:hidden ${minutes ? "" : "after:text-muted-foreground/40 after:content-['·']"}`}
                  >
                    {minutes ? formatDuration(minutes) : ""}
                  </span>
                );
              })}
              <span
                data-week-project-total
                className="order-2 col-span-2 text-right text-sm font-semibold md:order-3 md:col-span-1 md:text-xs"
              >
                {formatDuration(r.total)}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
