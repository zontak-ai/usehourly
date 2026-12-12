import { formatDuration } from "@/lib/duration";

/** One project's time on a day, for the cell's label. */
export type DayProject = { projectId: string; project: string; color: string; minutes: number };

export type CellState = {
  inMonth: boolean;
  isToday: boolean;
  isOpen: boolean;
  isWeekend: boolean;
  /** A missed working day (`missedDaysBetween`). */
  isGap: boolean;
  isPicked: boolean;
  isDropTarget: boolean;
};

/**
 * The classes of a day cell: one background at a time, by state. Phones use pixel sizes (their rem is 18 px), so a row
 * stays about 48 px high (issue 675).
 */
export function cellClass(s: CellState): string {
  const base =
    "group relative flex min-h-12 lg:min-h-24 cursor-pointer flex-col gap-0.5 overflow-hidden border-r border-b p-1 text-left max-md:min-h-[48px] max-md:p-[3px] transition-colors hover:bg-muted focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2";
  const quiet = !s.inMonth
    ? "bg-foreground/[0.04] text-muted-foreground/70"
    : s.isWeekend
      ? "bg-foreground/[0.025]"
      : "";
  // Only one background at a time (two bg classes would fight over the order in the stylesheet).
  const tone = s.isDropTarget || s.isPicked ? "" : quiet;
  // The open day has an ink ring (amber is for today's date and the main button); a drop target stays amber.
  const ring = s.isOpen && !s.isDropTarget ? "z-[1] ring-2 ring-foreground ring-inset" : "";
  const drop = s.isDropTarget ? "bg-amber-soft ring-2 ring-amber ring-inset" : "";
  const picked = s.isPicked ? "bg-tint outline-2 outline-primary -outline-offset-2" : "";
  return [base, tone, ring, drop, picked].filter(Boolean).join(" ");
}

/** The cell's name for a screen reader: date, hours, projects, and "no hours" on a missed day. */
export function cellLabel(d: string, mins: number, s: CellState, nonBillable: boolean, projects: DayProject[]): string {
  const parts = [`${d}: ${formatDuration(mins)}`];
  if (projects.length) parts.push(projects.map((p) => p.project).join(", "));
  if (s.isGap) parts.push("no hours");
  if (nonBillable) parts.push("non-billable");
  if (s.isToday) parts.push("today");
  return parts.join(", ");
}
