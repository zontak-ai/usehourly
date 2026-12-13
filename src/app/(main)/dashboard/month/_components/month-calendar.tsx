"use client";

import { fromISODate } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import type { SheetRow } from "@/lib/timesheet";

import type { CellState, DayProject } from "./month-cell";
import { DayCell } from "./month-day-cell";
import type { DaySelection } from "./use-day-selection";
import type { EntryDrag } from "./use-entry-drag";

const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The projects worked on each day, biggest first: named in the cell's label for a screen reader. */
function projectsByDay(rows: SheetRow[]): Record<string, DayProject[]> {
  const out: Record<string, DayProject[]> = {};
  for (const r of rows) {
    for (const [d, cell] of Object.entries(r.cells)) {
      if (cell.minutes <= 0) continue;
      const list = out[d] ?? [];
      list.push({ projectId: r.projectId, project: r.project, color: r.color, minutes: cell.minutes });
      out[d] = list;
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => b.minutes - a.minutes);
  return out;
}

const weekOf = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
/**
 * The week column is one soft ribbon down the calendar's right edge (2026-12-12, the owner: "highlighted so it stands
 * out but elegantly"): a low wash of the accent, no lines inside it, set 2px apart from Sunday so the summary reads
 * apart from the days. Its header and totals are in the accent.
 */
const WEEK_RIBBON = "ml-0.5 bg-amber/[0.07] dark:bg-amber/[0.10]";

export function MonthCalendar({
  weeks,
  today,
  dayTotals,
  rows,
  inMonth,
  openDay,
  selectMode,
  rangeSelect,
  selection,
  shownPicked,
  nonBillable,
  missed,
  drag,
  onOpenDay,
}: {
  weeks: string[][];
  today: string | null;
  dayTotals: Record<string, number>;
  /** The month's project rows (`buildSheet`), for the dots in each day. */
  rows: SheetRow[];
  inMonth: (d: string) => boolean;
  /** The day showing on the right (an ink ring). */
  openDay: string;
  selectMode: boolean;
  /** Dragging a rectangle of days with the mouse picks them ("Add to several days"); off with that feature. */
  rangeSelect: boolean;
  selection: DaySelection;
  shownPicked: Set<string>;
  /** Dates marked non-billable: the cell carries a small mark. */
  nonBillable: ReadonlySet<string>;
  /** Missed working days (`missedDaysBetween`): a past weekday with no hours gets the dashed frame. */
  missed: ReadonlySet<string>;
  /** An entry dragged from the open day card: every other day accepts it. */
  drag: EntryDrag;
  /** Shows a day on the right (also from a neighbouring month's padding day: that month opens). */
  onOpenDay: (d: string) => void;
}) {
  const { picked, setPicked, drag: rect, setDrag: setRect, suppressClick } = selection;
  const byDay = projectsByDay(rows);

  const dropHandlers = (d: string): Partial<React.DOMAttributes<HTMLButtonElement>> => {
    const moving = drag.dragged;
    if (!moving || moving.date === d) return {};
    return {
      onDragEnter: (e) => {
        e.preventDefault();
        drag.setOverDay(d);
      },
      onDragOver: (e) => {
        e.preventDefault(); // this is what makes the cell accept the drop
        e.dataTransfer.dropEffect = "move";
        if (drag.overDay !== d) drag.setOverDay(d);
      },
      onDragLeave: (e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        if (drag.overDay === d) drag.setOverDay(null);
      },
      onDrop: (e) => {
        e.preventDefault();
        drag.dropOn(d);
      },
    };
  };

  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-[var(--shadow-sheet)]">
      <div className="grid select-none grid-cols-[repeat(7,minmax(0,1fr))_40px] text-sm sm:grid-cols-[repeat(7,minmax(0,1fr))_3.25rem]">
        {[...weekdayNames, "Week"].map((n, i) => (
          <div
            key={n}
            className={`border-b px-0.5 py-2 text-center font-mono uppercase ${
              n === "Week"
                ? `${WEEK_RIBBON} border-b-amber/15 text-[10px] text-amber tracking-normal sm:text-xs sm:tracking-wider`
                : i >= 5
                  ? "text-muted-foreground text-xs tracking-wider"
                  : "text-foreground/75 text-xs tracking-wider"
            }`}
          >
            {n}
          </div>
        ))}
        {weeks.map((w, ri) => {
          const weekTotal = w.reduce((a, d) => a + (dayTotals[d] ?? 0), 0);
          return (
            <div key={w[0]} className="contents">
              {w.map((d, ci) => {
                const here = inMonth(d);
                const mins = here ? (dayTotals[d] ?? 0) : 0;
                const isWeekend = ci >= 5;
                const state: CellState = {
                  inMonth: here,
                  isToday: d === today,
                  isOpen: d === openDay,
                  isWeekend,
                  isGap: here && missed.has(d),
                  isPicked: shownPicked.has(d),
                  isDropTarget: drag.overDay === d,
                };
                return (
                  <DayCell
                    key={d}
                    d={d}
                    mins={mins}
                    projects={here ? (byDay[d] ?? []) : []}
                    state={state}
                    nonBillable={nonBillable.has(d)}
                    selectMode={selectMode}
                    dropHandlers={dropHandlers(d)}
                    onPointerDown={(e) => {
                      if (!rangeSelect || e.pointerType !== "mouse" || e.button !== 0) return;
                      suppressClick.current = false;
                      setRect({
                        r0: ri,
                        c0: ci,
                        r1: ri,
                        c1: ci,
                        additive: e.ctrlKey || e.metaKey || e.shiftKey,
                        base: new Set(picked),
                        moved: false,
                      });
                    }}
                    onPointerEnter={() => {
                      if (!rect || (rect.r1 === ri && rect.c1 === ci)) return;
                      setRect({ ...rect, r1: ri, c1: ci, moved: rect.moved || ri !== rect.r0 || ci !== rect.c0 });
                    }}
                    onClick={() => {
                      if (suppressClick.current) {
                        suppressClick.current = false;
                        return;
                      }
                      if (!selectMode) return onOpenDay(d);
                      if (!here) return;
                      setPicked((prev) => {
                        const next = new Set(prev);
                        next.has(d) ? next.delete(d) : next.add(d);
                        return next;
                      });
                    }}
                  />
                );
              })}
              {/* The week's total (the whole Monday–Sunday week, days of the other month too), at the end of its row. */}
              <div data-week-total className={`flex items-center justify-center p-1 ${WEEK_RIBBON}`}>
                <span className="sr-only">Week of {weekOf.format(fromISODate(w[0]))}: </span>
                {weekTotal ? (
                  <span className="font-mono font-semibold text-amber text-sm tabular-nums tracking-tight max-md:text-[12px]">
                    {formatDuration(weekTotal)}
                  </span>
                ) : (
                  // An empty week is a faint dash, not a bold "0:00".
                  <span aria-hidden className="font-mono text-amber/35 text-sm">
                    –
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
