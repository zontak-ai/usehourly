import { cn } from "cn";

import { NoDollar } from "@/components/no-dollar-icon";
import { formatDuration } from "@/lib/duration";

import { type CellState, cellClass, cellLabel, type DayProject } from "./month-cell";

const MAX_CELL_PROJECTS = 3;

/**
 * One day of the calendar: its number, from 1024px a line per project (dot and hours), and the day total, which from
 * 1024px shows from two projects up.
 */
export function DayCell({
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
      <span className="flex items-center justify-between gap-1 text-xs max-md:text-[12px]">
        {/* Today is a filled amber day number (an outline alone is easy to miss). */}
        <span
          className={
            state.isToday
              ? "bg-amber-fill inline-flex size-6 items-center justify-center rounded-full font-semibold text-white max-md:size-[20px] dark:text-[var(--background)]"
              : `inline-flex h-6 items-center max-md:h-[20px] ${state.isWeekend || !state.inMonth ? "text-muted-foreground" : "text-foreground/75"}`
          }
        >
          {Number(d.slice(8))}
        </span>
        {nonBillable && <NoDollar className="size-3" />}
      </span>

      {projects.length > 0 && (
        // The cell's name already lists the projects, so a screen reader skips these lines.
        <span aria-hidden className="hidden flex-col gap-0.5 lg:flex">
          {projects.slice(0, MAX_CELL_PROJECTS).map((p) => (
            <span key={p.projectId} data-day-project className="flex items-center gap-1 font-mono text-xs tabular-nums">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
              {formatDuration(p.minutes)}
            </span>
          ))}
          {projects.length > MAX_CELL_PROJECTS && (
            <span className="text-muted-foreground text-xs">+{projects.length - MAX_CELL_PROJECTS} more</span>
          )}
        </span>
      )}

      {mins > 0 ? (
        // With one project its line already shows this time. Below 1024px the lines are hidden, so the total stays.
        <span
          data-day-total
          className={cn(
            "text-foreground/85 mt-auto text-right font-mono text-xs font-medium tracking-tight tabular-nums max-md:text-[12px] max-md:leading-4",
            projects.length === 1 && "lg:hidden",
          )}
        >
          {formatDuration(mins)}
        </span>
      ) : state.isGap ? (
        // A weekday that went by with nothing logged: a quiet dashed frame, as on Week (the cell's name says so in words).
        <span
          aria-hidden
          className="border-foreground/15 pointer-events-none absolute inset-1 rounded-[6px] border border-dashed"
        />
      ) : null}
    </button>
  );
}
