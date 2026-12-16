import { TRPCError } from "@trpc/server";

import { dateSchema } from "@/server/schemas/dates";

import type { Caller } from "./core";
import { type EntryRow, minutesFromArgs } from "./entry-shape";
import { hours } from "./format";
import type { FlatProject } from "./lookup";

type Minutes = { minutes?: number; duration?: string };

/**
 * The fields `shapeEntry` gives an entry, minus the ones only a stored entry has
 * (id, running, started_at and who logged it).
 */
export type EntryDraft = {
  date: string;
  minutes: number;
  hours: number;
  note: string;
  project: { id: string; name: string };
  client: { id: string; name: string };
};

/** Throws BAD_REQUEST with the save's own words when `date` is not a real YYYY-MM-DD day. */
export function assertRealDate(date: string): void {
  const checked = dateSchema.safeParse(date);
  if (!checked.success) throw new TRPCError({ code: "BAD_REQUEST", message: checked.error.issues[0].message });
}

function draftFor(p: FlatProject, entry: { date: string; minutes: number; note: string }): EntryDraft {
  return {
    date: entry.date,
    minutes: entry.minutes,
    hours: hours(entry.minutes),
    note: entry.note,
    project: { id: p.id, name: p.name },
    client: { id: p.client_id, name: p.client },
  };
}

/** What `log_time` would save for one entry, without saving. Throws BAD_REQUEST for a bad date or duration. */
export function previewEntry(p: FlatProject, a: Minutes & { date: string; note: string }) {
  assertRealDate(a.date);
  const minutes = minutesFromArgs(a) as number;
  return { preview: true as const, would_log: draftFor(p, { date: a.date, minutes, note: a.note }) };
}

/**
 * What `log_time_on_days` would save, without saving: one draft per distinct date in date order, and the days
 * `skipExisting` would leave alone (one read of the entries between the first and last date).
 * Throws BAD_REQUEST when any date or the duration is bad.
 */
export async function previewDays(
  c: Caller,
  p: FlatProject,
  a: Minutes & { dates: string[]; note: string; skipExisting: boolean },
) {
  a.dates.forEach(assertRealDate);
  const minutes = minutesFromArgs(a) as number;
  const dates = [...new Set(a.dates)].sort();
  const taken = a.skipExisting ? await daysWithTime(c, p.id, dates) : new Set<string>();
  return {
    preview: true as const,
    project: p.label,
    minutes,
    would_log: dates.filter((d) => !taken.has(d)).map((date) => draftFor(p, { date, minutes, note: a.note })),
    skipped: dates.filter((d) => taken.has(d)),
  };
}

async function daysWithTime(c: Caller, projectId: string, dates: string[]): Promise<Set<string>> {
  const rows = (await c.entry.list({ from: dates[0], to: dates[dates.length - 1] })) as EntryRow[];
  return new Set(rows.filter((r) => r.project.id === projectId).map((r) => r.date));
}
