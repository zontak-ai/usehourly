import { TRPCError } from "@trpc/server";

import { entryMinutes } from "@/lib/duration";

import { proofLines } from "../../entry-origin";
import { hours } from "./format";

export type EntryRow = {
  id: string;
  date: string;
  minutes: number;
  note: string;
  started_at: Date | null;
  /** The access token's name, or null/absent for an entry logged in the app. */
  logged_by?: string | null;
  /** The id of the access token that logged it, or null/absent for an entry logged in the app. */
  logged_by_token_id?: string | null;
  /** "draft" or "confirmed"; absent is read as "confirmed". */
  state?: string;
  /** The stored proof lines joined with "\n", or null/absent when none. */
  proof?: string | null;
  project: { id: string; name: string; client: { id: string; name: string } };
  /** Set by `entry.list` only: the number of the invoice the entry is on, or null. Other calls do not look it up. */
  invoice_number?: string | null;
};

export function shapeEntry(e: EntryRow) {
  return {
    id: e.id,
    date: e.date,
    minutes: e.minutes,
    hours: hours(e.minutes),
    note: e.note,
    running: Boolean(e.started_at),
    started_at: e.started_at ? e.started_at.toISOString() : null,
    logged_by: e.logged_by ?? null,
    logged_by_token_id: e.logged_by_token_id ?? null,
    state: e.state ?? "confirmed",
    proof: proofLines(e.proof ?? null),
    project: { id: e.project.id, name: e.project.name },
    client: { id: e.project.client.id, name: e.project.client.name },
    ...(e.invoice_number !== undefined && { billed: e.invoice_number }),
  };
}

export function summarize(entries: EntryRow[]) {
  const total = entries.reduce((n, e) => n + e.minutes, 0);
  const byProject = new Map<string, { project: string; client: string; minutes: number }>();
  const byDate = new Map<string, number>();
  for (const e of entries) {
    const k = e.project.id;
    const cur = byProject.get(k) ?? { project: e.project.name, client: e.project.client.name, minutes: 0 };
    cur.minutes += e.minutes;
    byProject.set(k, cur);
    byDate.set(e.date, (byDate.get(e.date) ?? 0) + e.minutes);
  }
  return {
    total_minutes: total,
    total_hours: hours(total),
    by_project: [...byProject.values()]
      .sort((a, b) => b.minutes - a.minutes)
      .map((p) => ({ ...p, hours: hours(p.minutes) })),
    by_date: [...byDate.entries()].sort().map(([d, m]) => ({ date: d, minutes: m, hours: hours(m) })),
  };
}

export function minutesFromArgs(a: { minutes?: number; duration?: string }): number | undefined {
  if (a.minutes !== undefined) return a.minutes;
  if (a.duration === undefined) return undefined;
  const read = entryMinutes({ duration: a.duration });
  if ("error" in read) throw new TRPCError({ code: "BAD_REQUEST", message: read.error });
  return read.minutes;
}

export const needsDuration = (v: { minutes?: number; duration?: string }) =>
  v.minutes !== undefined || v.duration !== undefined;
