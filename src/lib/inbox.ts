/**
 * The rules of the Inbox page: the drafts by day, what an approval names, where the focus goes, the week's split, and
 * the words and times of the agents' log.
 */
import type { inferRouterOutputs } from "@trpc/server";

import { addDays, DATE_LOCALE, formatInstant, toISODate } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { type DayGroup, groupByDay } from "@/lib/work-items";
import type { AppRouter } from "@/server/routers/_app";

/** A draft as `entry.drafts` lists it. In the browser its two timestamps are text (tRPC has no transformer). */
export type InboxDraft = inferRouterOutputs<AppRouter>["entry"]["drafts"]["drafts"][number];

/** An open question as `question.list` lists it. */
export type InboxQuestion = inferRouterOutputs<AppRouter>["question"]["list"]["open"][number];

/** One line of "What the agents did", as `agentLog.list` lists it. */
export type InboxEvent = inferRouterOutputs<AppRouter>["agentLog"]["list"]["items"][number];

/**
 * How the page names a draft's project: its "Client / Project" label, or in the log its client's name. Both are null
 * once the project is deleted.
 */
export const draftProjectName = (project: string | null): string => project ?? "Deleted project";

/** The drafts by day, newest day first, each day with its minutes; the order within a day stays. */
export function draftsByDay<T extends { date: string; minutes: number }>(drafts: readonly T[]): DayGroup<T>[] {
  const newestFirst = [...drafts].sort((a, b) => b.date.localeCompare(a.date));
  return groupByDay(newestFirst, newestFirst);
}

type Shown = { id: string; started_at: Date | string | null; updated_at: Date | string };

/**
 * What an approval sends for each draft that can be approved: its id and the version shown. Running timers are left out.
 * A rejection in the Inbox sends the same pairs.
 */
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

type DecidedEvent = Extract<InboxEvent, { kind: "decided" }>;

function decidedText({ decision, client, minutes, minutesBefore }: DecidedEvent): string {
  const target = `for ${draftProjectName(client)}`;
  const time = formatDuration(minutes);
  // Only the note, the day or the project may have changed: then the line names one time.
  const before = minutesBefore === null || minutesBefore === minutes ? null : formatDuration(minutesBefore);
  switch (decision) {
    case "rejected":
      return minutes === 0 ? `You rejected a timer ${target}` : `You rejected ${time} ${target}`;
    case "reopened":
      // No record says which token made the change, so the line names none.
      return before ? `An agent changed ${before} to ${time} ${target}` : `An agent changed ${time} ${target}`;
    case "changed":
      return before ? `You changed ${before} to ${time} ${target}` : `You approved ${time} ${target}`;
    case "approved":
      return `You approved ${time} ${target}`;
  }
}

/** An event of the log as one plain sentence. */
export function eventText(event: InboxEvent): string {
  switch (event.kind) {
    case "drafted": {
      const client = draftProjectName(event.client);
      return event.minutes
        ? `${event.agent} drafted ${formatDuration(event.minutes)} for ${client}`
        : `${event.agent} started a timer for ${client}`;
    }
    case "decided":
      return decidedText(event);
    case "asked":
      return `${event.agent} asked: ${event.question}`;
    case "closed":
      return event.answer === null
        ? `You skipped a question from ${event.agent}`
        : `You answered ${event.agent}: ${event.answer}`;
    case "signedOff":
      return event.byAgent
        ? `An agent signed off "${event.title}" on behalf of ${event.name}`
        : `${event.name} signed off "${event.title}"`;
  }
}

/** When an event was, in the browser's zone: "Today 11:32", "Tue 17:15" for the six days before, else "Oct 1, 2026". */
export function eventTime(at: string, today: string): string {
  const moment = new Date(at);
  const day = toISODate(moment);
  if (day > today || day < addDays(today, -6)) return formatInstant(at, "day");
  const time = moment.toLocaleTimeString(DATE_LOCALE, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${day === today ? "Today" : moment.toLocaleDateString(DATE_LOCALE, { weekday: "short" })} ${time}`;
}
