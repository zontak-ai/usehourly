import { isRealDate, startOfWeek } from "@/lib/dates";

/**
 * Where the old Today and Week addresses go since the one Month page (issue 676), so bookmarks and the links in old
 * emails keep working. Today's `?date=` opens that day; Week's opens the Monday of its week; no date opens today (the
 * browser knows it, the server does not). A project filter carries over.
 */
export function monthAddressFor(page: "today" | "week", params: { date?: string; project?: string }): string {
  const q = new URLSearchParams();
  const date = params.date && isRealDate(params.date) ? params.date : null;
  if (date) q.set("date", page === "week" ? startOfWeek(date) : date);
  if (params.project) q.set("project", params.project);
  const query = q.toString();
  return query ? `/dashboard/month?${query}` : "/dashboard/month";
}
