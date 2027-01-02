import { WaitingLink } from "@/components/waiting-link";
import { formatHoursWords } from "@/lib/month-goal";
import { PALETTE } from "@/lib/palette";
import { splitByState } from "@/lib/timesheet";

import type { shownMonthWords } from "./shown-month-words";

/**
 * The month's approved hours against its goal: the words ("37 h 30 of 184 h (your usual month) · 20%") and a thin
 * progress bar. A faint tick marks where today's pace would put the bar (only in the month that is under way). The words
 * always say what the bar shows.
 */
export function MonthProgress(props: {
  month: { first: string; last: string };
  /** What the shown month is called. */
  words: ReturnType<typeof shownMonthWords>;
  /**
   * Every project's entries; days outside the month (the grid shows some of the months around it) are left out. Drafts
   * are not counted, only named beside the words.
   */
  entries: { date: string; minutes: number; state?: string }[] | undefined;
  goal: { goal?: { goalMinutes: number; paceFraction: number | undefined }; error?: unknown };
}) {
  const { month, entries } = props;
  const goal = props.goal.goal;
  if (props.goal.error) {
    return <p className="text-destructive text-sm">Couldn't work out {props.words.name}'s goal.</p>;
  }
  if (!goal || !entries) return null;
  const { confirmed: totalMinutes, waiting } = splitByState(
    entries.filter((e) => e.date >= month.first && e.date <= month.last),
  );
  const percent = Math.round((totalMinutes / goal.goalMinutes) * 100);
  const goalNameAndPercent = `(your usual month) · ${percent}%`;
  const words = `${formatHoursWords(totalMinutes)} of ${formatHoursWords(goal.goalMinutes)} ${goalNameAndPercent}`;
  const pace = goal.paceFraction;
  const paceWords =
    pace === undefined ? "" : ` · today's pace: ${formatHoursWords(Math.round(goal.goalMinutes * pace))}`;
  return (
    <div className="flex flex-col gap-1.5 px-1">
      <div className="flex flex-wrap items-center gap-x-2">
        <p className="text-foreground/75 text-sm tabular-nums">
          <strong className="text-foreground font-semibold">{formatHoursWords(totalMinutes)}</strong> of{" "}
          {formatHoursWords(goal.goalMinutes)} {/* One piece, so a narrow tile never leaves the percentage alone. */}
          <span className="whitespace-nowrap">{goalNameAndPercent}</span>
        </p>
        <WaitingLink minutes={waiting} />
      </div>
      <div
        role="progressbar"
        aria-label={`Hours ${props.words.during}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(100, percent)}
        aria-valuetext={words + paceWords}
        className="bg-foreground/10 relative h-[6px] w-full rounded-full sm:h-[8px]"
      >
        <div
          className="h-full rounded-full transition-[width] duration-500"
          style={{ width: `${Math.min(100, percent)}%`, background: PALETTE.progress }}
        />
        {pace !== undefined && (
          <span
            data-testid="month-pace-tick"
            aria-hidden
            className="bg-foreground/40 absolute -inset-y-0.5 w-0.5"
            style={{ left: `calc(${pace * 100}% - 1px)` }}
          />
        )}
      </div>
    </div>
  );
}
