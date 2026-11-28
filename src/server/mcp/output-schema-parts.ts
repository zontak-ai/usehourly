import { z } from "zod";

/** A loose object schema: a field added later never makes an older client reject a result. */
export const obj = <T extends z.ZodRawShape>(shape: T) => z.looseObject(shape);

/** One time entry, as `shapeEntry` returns it. */
export const entry = obj({
  id: z.string().describe("Entry id"),
  date: z.string().describe("Local calendar date, YYYY-MM-DD"),
  minutes: z.number().describe("Whole minutes"),
  hours: z.number().describe("Hours, rounded to 2 decimals"),
  note: z.string().describe("What was done"),
  running: z.boolean().describe("True while the timer is running"),
  started_at: z.string().nullable().describe("ISO time the timer started, or null"),
  project: obj({ id: z.string(), name: z.string() }),
  client: obj({ id: z.string(), name: z.string() }),
});
