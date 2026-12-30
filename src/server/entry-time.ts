import { TRPCError } from "@trpc/server";

import { entryDaySchema } from "./schemas/dates";

/** Throws BAD_REQUEST with the save's own words when `date` is not a day a time entry may be put on. */
export function assertEntryDay(date: string): void {
  const checked = entryDaySchema.safeParse(date);
  if (!checked.success) throw new TRPCError({ code: "BAD_REQUEST", message: checked.error.issues[0].message });
}

/** The local calendar date of a moment, for a browser `getTimezoneOffset()` value (minutes behind UTC). */
export function localDate(at: Date, tzOffset: number): string {
  return new Date(at.getTime() - tzOffset * 60_000).toISOString().slice(0, 10);
}

/** A day is the most one entry can hold (the same limit every other way of adding time has). */
export const MAX_ENTRY_MINUTES = 24 * 60;

function elapsedMinutes(from: Date, to: Date): number {
  return Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 60_000));
}

/** What a stopped timer leaves in its entry: the minutes already there plus the elapsed time, never over a day. */
export function stoppedMinutes(banked: number, from: Date, to: Date): number {
  return Math.min(MAX_ENTRY_MINUTES, banked + elapsedMinutes(from, to));
}
