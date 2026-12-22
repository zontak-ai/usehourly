/** The rules of the Inbox page: the drafts by day, what an approval names, where the focus goes, and the week's split. */
import type { inferRouterOutputs } from "@trpc/server";

import { type DayGroup, groupByDay } from "@/lib/work-items";
import type { AppRouter } from "@/server/routers/_app";

/** A draft as `entry.drafts` lists it. In the browser its two timestamps are text (tRPC has no transformer). */
export type InboxDraft = inferRouterOutputs<AppRouter>["entry"]["drafts"]["drafts"][number];

/** An open question as `question.list` lists it. */
export type InboxQuestion = inferRouterOutputs<AppRouter>["question"]["list"]["open"][number];

/** How the page names a draft's project: its "Client / Project" label, which is null once the project is deleted. */
export const draftProjectName = (project: string | null): string => project ?? "Deleted project";

/** The drafts by day, newest day first, each day with its minutes; the order within a day stays. */
export function draftsByDay<T extends { date: string; minutes: number }>(drafts: readonly T[]): DayGroup<T>[] {
  const newestFirst = [...drafts].sort((a, b) => b.date.localeCompare(a.date));
  return groupByDay(newestFirst, newestFirst);
}

type Shown = { id: string; started_at: Date | string | null; updated_at: Date | string };

/** What an approval sends for each draft that can be approved: its id and the version shown. Running timers are left out. */
export function approvable(drafts: readonly Shown[]): { id: string; updatedAt: string }[] {
  return drafts
    .filter((d) => d.started_at === null)
    .map((d) => ({ id: d.id, updatedAt: new Date(d.updated_at).toISOString() }));
}

/** The line whose Approve gets the focus once `id` has left: the next one, else the one before it, else null (none left). */
export function nextToApprove(days: readonly DayGroup<Shown>[], id: string): string | null {
  const ids = days.flatMap((day) => day.items.filter((d) => d.started_at === null || d.id === id)).map((d) => d.id);
  const at = ids.indexOf(id);
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/** The minutes of a week's entries, split into confirmed ones and drafts that wait. */
export function splitByState(entries: readonly { state: string; minutes: number }[]) {
  let confirmed = 0;
  let waiting = 0;
  for (const { state, minutes } of entries) {
    if (state === "draft") waiting += minutes;
    else confirmed += minutes;
  }
  return { confirmed, waiting };
}
