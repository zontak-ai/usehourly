"use client";

import { NoDollar } from "@/components/no-dollar-icon";
import { fromISODate } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import type { SheetRow } from "@/lib/timesheet";

import { type CellState, cellClass, cellLabel, type DayProject } from "./month-cell";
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

function DayCell({
  d,
  mins,
  projects,
  state,
  nonBillable,
  selectMode,
  dropHandlers,
  onPointerDown,
  onPointerEnter,
  onClick,
}: {
  d: string;
  mins: number;
  projects: DayProject[];
  state: CellState;
  nonBillable: boolean;
  selectMode: boolean;
  dropHandlers: Partial<React.DOMAttributes<HTMLButtonElement>>;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerEnter: () => void;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      onPointerEnter={onPointerEnter}
      onClick={onClick}
      {...dropHandlers}
      // Pressed = the day showing on the right (or, while picking several days, one of the picked days).
      aria-pressed={selectMode ? state.isPicked : state.isOpen}
      aria-current={state.isToday ? "date" : undefined}
      aria-label={cellLabel(d, mins, state, nonBillable, projects)}
      data-drop-target={state.isDropTarget || undefined}
      className={cellClass(state)}
    >
      <span className="flex items-center justify-between gap-1 text-xs">
        {/* Today is a filled amber day number (an outline alone is easy to miss). */}
        <span
          className={
            state.isToday
              ? "inline-flex size-6 items-center justify-center rounded-full bg-amber-fill font-semibold text-white dark:text-[var(--background)]"
              : `inline-flex h-6 items-center ${state.isWeekend || !state.inMonth ? "text-muted-foreground" : "text-foreground/75"}`
          }
        >
          {Number(d.slice(8))}
        </span>
        {nonBillable && <NoDollar className="size-3" />}
      </span>

      {mins > 0 ? (
        <span className="mt-auto text-right font-medium font-mono text-foreground/85 text-xs tabular-nums tracking-tight">
          {formatDuration(mins)}
        </span>
      ) : state.isGap ? (
        // A weekday that went by with nothing logged: a quiet dashed frame, as on Week (the cell's name says so in words).
        <span
          aria-hidden
          className="pointer-events-none absolute inset-1 rounded-[6px] border border-foreground/15 border-dashed"
        />
      ) : null}
    </button>
  );
}

const weekOf = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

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
      <div className="grid select-none grid-cols-7 text-sm sm:grid-cols-[repeat(7,minmax(0,1fr))_3.25rem]">
        {[...weekdayNames, "Week"].map((n, i) => (
          <div
            key={n}
            className={`border-b px-0.5 py-2 text-center font-mono text-xs uppercase tracking-wider ${
              n === "Week"
                ? "hidden bg-band-2 text-foreground/75 sm:block"
                : i >= 5
                  ? "text-muted-foreground"
                  : "text-foreground/75"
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
              <div className="hidden flex-col items-end justify-end border-b bg-band-2 p-1 sm:flex">
                <span className="sr-only">Week of {weekOf.format(fromISODate(w[0]))}: </span>
                <span className="font-mono font-semibold text-foreground/85 text-xs tabular-nums tracking-tight">
                  {/* An empty week is blank, not a bold "0:00". */}
                  {weekTotal ? formatDuration(weekTotal) : ""}
                </span>
              </div>
              {/* On a phone there is no room for a "Week" column, so the week's total is a small line under its row. */}
              {weekTotal > 0 && (
                <div className="col-span-7 flex justify-end gap-1 border-b px-2 py-1 text-foreground/70 text-xs sm:hidden">
                  <span className="sr-only">Week of {weekOf.format(fromISODate(w[0]))}: </span>
                  <span aria-hidden>Week</span>
                  <span className="font-mono font-semibold text-foreground/85 tabular-nums">
                    {formatDuration(weekTotal)}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
