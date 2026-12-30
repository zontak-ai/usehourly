import { addDays, DATE_RE, fromISODate } from "@/lib/dates";

/*
 * The rules behind Month's day panel (first written for the Today page, 2026-10-23; Today became part of Month in
 * issue 676): the recent weekdays with no time ("missed days"), the calm nudge about the last one, and "Not now".
 */

/** How far back Month's day panel looks for weekdays with no time. */
const MISSED_LOOKBACK_DAYS = 7;

/** The days the missed-day nudge reads: the week before today (the pre-cache asks for exactly this range). */
export function missedLookback(today: string): { from: string; to: string } {
  return { from: addDays(today, -MISSED_LOOKBACK_DAYS), to: addDays(today, -1) };
}
/** At most this many missed days are shown as buttons; the rest are counted. */
export const MISSED_SHOWN = 3;

const isWeekday = (d: string) => {
  const day = fromISODate(d).getDay();
  return day !== 0 && day !== 6;
};

/** The weekdays in the last week (before today) with no time logged, oldest first: the day panel's line and chips. */
export function missedDays(
  entries: readonly { date: string; minutes: number }[],
  today: string,
  nonBillable: ReadonlySet<string> = new Set(),
): string[] {
  return missedDaysBetween(entries, { from: addDays(today, -MISSED_LOOKBACK_DAYS), today }, nonBillable);
}

/**
 * The weekdays from `span.from` up to (not including) `span.today` with no time logged, oldest first. Only days AFTER
 * the first day with time in that span count, so a new account, or someone back from a break, is not told off for days
 * before they started. Days marked non-billable are never missed.
 */
export function missedDaysBetween(
  entries: readonly { date: string; minutes: number }[],
  span: { from: string; today: string },
  nonBillable: ReadonlySet<string> = new Set(),
): string[] {
  const { from, today } = span;
  const logged = new Set(entries.filter((e) => e.minutes > 0 && e.date >= from && e.date < today).map((e) => e.date));
  const first = [...logged].sort()[0];
  if (!first) return [];
  const out: string[] = [];
  for (let d = addDays(first, 1); d < today; d = addDays(d, 1)) {
    if (isWeekday(d) && !logged.has(d) && !nonBillable.has(d)) out.push(d);
  }
  return out;
}

/** The last weekday before `today` (Friday when today is Saturday, Sunday or Monday). */
export function lastWorkday(today: string): string {
  let d = addDays(today, -1);
  while (!isWeekday(d)) d = addDays(d, -1);
  return d;
}

/**
 * The day the gentle "Nothing logged on Thursday" line on Today points at (issue 99): the last weekday before today,
 * when it is one of the missed days (so it had no time, was not marked non-billable, and came after the person started)
 * and the line's "Not now" was not pressed for it. Null otherwise. Older missed days stay as the quiet "No time:"
 * buttons, and so does this day after that "Not now" (the buttons have a "Not now" of their own).
 */
export function nudgeDay(missed: readonly string[], today: string, notNow: ReadonlySet<string>): string | null {
  const d = lastWorkday(today);
  return missed.includes(d) && !notNow.has(d) ? d : null;
}

/** Where the nudge line's "Not now" is remembered (the day stays a "No time:" button): dates only, in this browser. */
export const NOT_NOW_KEY = "hourly:missedNotNow";
/** Where the "Not now" of the "No time:" buttons is remembered (those days leave the line): dates only, too. */
export const CHIPS_NOT_NOW_KEY = "hourly:missedChipsNotNow";
const MAX_NOT_NOW = 30;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** The dates "Not now" was pressed for (empty when none or storage is unreadable). `key` picks which line's list. */
export function loadNotNow(storage: StorageLike | null, key = NOT_NOW_KEY): Set<string> {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(key) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((d): d is string => typeof d === "string" && DATE_RE.test(d)) : []);
  } catch {
    return new Set();
  }
}

/** Remembers "Not now" for these dates (the newest few are kept). `key` picks which line's list. */
export function saveNotNow(storage: StorageLike | null, dates: readonly string[], key = NOT_NOW_KEY): Set<string> {
  const next = new Set([...loadNotNow(storage, key), ...dates]);
  try {
    storage?.setItem(key, JSON.stringify([...next].sort().slice(-MAX_NOT_NOW)));
  } catch {
    // storage blocked: the line comes back on the next visit, nothing worse
  }
  return next;
}
