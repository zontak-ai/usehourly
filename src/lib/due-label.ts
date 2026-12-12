import { addDays, fromISODate } from "@/lib/dates";

const dueFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });

/** "Due on receipt" for 0 days, else "Due Mon, Jan 11": `today` (YYYY-MM-DD) plus the net days, clamped to 0–365. */
export function dueLabel(today: string, netDays: string): string {
  const days = Math.min(365, Math.max(0, Number.parseInt(netDays, 10) || 0));
  return days === 0 ? "Due on receipt" : `Due ${dueFormat.format(fromISODate(addDays(today, days)))}`;
}
