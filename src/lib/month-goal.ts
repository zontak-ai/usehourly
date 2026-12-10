import { addDays, fromISODate } from "./dates";

/** A working day when there is not enough logged time to learn a usual one: 8 hours. */
export const DEFAULT_DAY_MINUTES = 480;
/** Days with time needed before the usual day is learned from them. */
export const MIN_LOGGED_DAYS = 5;
/** How far back the usual day looks: 8 weeks. */
export const USUAL_DAY_WINDOW_DAYS = 56;

/**
 * The usual day: the median of the days that have time (zeros are ignored, an even count takes the mean of the two
 * middle values, rounded to whole minutes). With fewer than 5 such days it is 8 hours.
 */
export function usualDayMinutes(dayTotals: number[]): number {
  const worked = dayTotals.filter((m) => m > 0).sort((a, b) => a - b);
  if (worked.length < MIN_LOGGED_DAYS) return DEFAULT_DAY_MINUTES;
  const mid = Math.floor(worked.length / 2);
  return worked.length % 2 ? worked[mid] : Math.round((worked[mid - 1] + worked[mid]) / 2);
}

/** The Monday to Friday dates from `from` to `to` (YYYY-MM-DD), both ends included. */
export function workingDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const weekday = fromISODate(d).getDay();
    if (weekday !== 0 && weekday !== 6) days.push(d);
  }
  return days;
}

/**
 * The month's goal (its working days times the usual day) and, when `today` is inside the month, the share of the
 * goal that is due by today (working days up to and including today over the month's working days).
 */
export function monthGoal(opts: { first: string; last: string; today: string; usualDay: number }): {
  goalMinutes: number;
  paceFraction: number | undefined;
} {
  const { first, last, today, usualDay } = opts;
  const days = workingDays(first, last);
  const inMonth = today >= first && today <= last;
  return {
    goalMinutes: days.length * usualDay,
    paceFraction: inMonth ? workingDays(first, today).length / days.length : undefined,
  };
}

/** Minutes in words for the progress line: 270 → "4 h 30", 65 → "1 h 05", 10560 → "176 h". */
export function formatHoursWords(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")}`;
}
