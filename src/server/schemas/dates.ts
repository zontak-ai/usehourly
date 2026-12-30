import { z } from "zod";

import { DATE_RE, isRealDate, latestEntryDay, latestLocalDay, TOO_FAR_AHEAD } from "@/lib/dates";

/** A real YYYY-MM-DD calendar date, for request inputs. Server only: zod stays out of the browser (issue 425). */
export const dateSchema = z
  .string()
  .regex(DATE_RE, "Use YYYY-MM-DD")
  .refine((s) => isRealDate(s), "That is not a real date.");

// The two limits below read the clock when a value is parsed, never when the module loads: an isolate lives for days.

/** The day an invoice was paid: at most the latest date it can be anywhere. */
export const paidDaySchema = dateSchema.refine(
  (day) => day <= latestLocalDay(new Date()),
  "That paid date is in the future. Enter the day the money arrived.",
);

/** The day of a time entry: it may lie ahead, but not more than a year. */
export const entryDaySchema = dateSchema.refine((day) => day <= latestEntryDay(new Date()), TOO_FAR_AHEAD);
