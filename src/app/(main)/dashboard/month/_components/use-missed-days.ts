import { missedDays, missedLookback } from "@/lib/day-nav";
import { trpc } from "@/lib/trpc";

/**
 * The recent weekdays with no time (Today's rule, issue 99), for the day panel's nudge. Called by the page in its first
 * render, so the reads go out with the first batch (one request).
 */
export function useMissedDays(today: string | null): string[] {
  const lookback = today ? missedLookback(today) : { from: "", to: "" };
  const recent = trpc.entry.list.useQuery(lookback, { enabled: !!today });
  const marked = trpc.entry.nonBillableDays.useQuery(lookback, { enabled: !!today });
  return today && recent.data ? missedDays(recent.data, today, new Set(marked.data ?? [])) : [];
}
