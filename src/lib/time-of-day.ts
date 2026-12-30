import { formatDuration } from "./duration";

const DAY = 24 * 60;

/** Minutes after midnight for a time such as "17:30", or null when it is not a time of day. */
export function minutesAfterMidnight(clock: string): number | null {
  const [hours, minutes] = clock.split(":");
  const hour = Number(hours);
  // Without a colon, `minutes` is undefined and becomes NaN, so the result is null.
  const minute = Number(minutes);
  const inDay = Number.isInteger(hour) && hour >= 0 && hour < 24;
  const inHour = Number.isInteger(minute) && minute >= 0 && minute < 60;
  return inDay && inHour ? hour * 60 + minute : null;
}

/** The value a time field takes for this many minutes after midnight: "09:00". */
export function timeFieldValue(minutes: number): string {
  return formatDuration(minutes).padStart(5, "0");
}

/** Minutes from one time of day to another. An end before the start is on the next day; equal times give 0. */
export function minutesBetween(start: number, end: number): number {
  return (end - start + DAY) % DAY;
}
