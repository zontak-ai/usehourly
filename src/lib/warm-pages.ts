import { monthBounds, monthGridBounds } from "@/lib/dates";
import { missedLookback } from "@/lib/day-nav";

/**
 * The date ranges Month asks for when it opens on today (month-view.tsx and use-missed-days.ts): its whole grid, Monday
 * to Sunday, and the week before today for the missed-day nudge. The pre-cache (components/warm-pages.tsx) must use
 * exactly these, or the page would not find the answers in the cache.
 */
export function warmRanges(today: string): {
  lookback: { from: string; to: string };
  month: { from: string; to: string };
} {
  return { lookback: missedLookback(today), month: monthGridBounds(monthBounds(today).from) };
}
