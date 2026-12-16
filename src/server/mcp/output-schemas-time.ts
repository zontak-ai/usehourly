import { z } from "zod";

import { entry, obj } from "./output-schema-parts";

/** An entry that is not saved yet: what `preview: true` shows. */
const entryDraft = entry.omit({
  id: true,
  running: true,
  started_at: true,
  logged_by: true,
  logged_by_token_id: true,
});

const previewFlag = z.literal(true).describe("True when this is a preview: nothing was saved");

/** Output schemas of the tools that log time in bulk or by day. */
export const TIME_OUTPUT_SCHEMAS: Record<string, z.ZodType> = {
  log_time: obj({
    logged: entry.optional().describe("The saved entry (absent in a preview)"),
    preview: previewFlag.optional(),
    would_log: entryDraft.optional().describe("What would be saved (preview only)"),
  }),
  set_day_totals: obj({
    project: z.string().describe('"Client / Project"'),
    created: z.number(),
    updated: z.number(),
    deleted: z.number(),
    skipped: z
      .array(z.string())
      .describe(
        "Days skipped: several entries, a running timer, or time already on an invoice (add a new entry for extra time)",
      ),
  }),
};

/** Output schema of log_time_on_days, offered only while the multiDay switch is on. */
export const MULTI_DAY_OUTPUT_SCHEMAS: Record<string, z.ZodType> = {
  log_time_on_days: obj({
    project: z.string().describe('"Client / Project"'),
    minutes: z.number().describe("Minutes logged on each day"),
    created: z.number().optional().describe("Days that got an entry (absent in a preview)"),
    skipped: z.array(z.string()).describe("Days skipped because they already had time"),
    preview: previewFlag.optional(),
    would_log: z.array(entryDraft).optional().describe("The entries that would be saved, by date (preview only)"),
  }),
};
