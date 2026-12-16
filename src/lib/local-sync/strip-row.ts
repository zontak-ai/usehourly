import type { EntryRow } from "./types";

/** The server answers writes with the entry plus its project; the copy keeps only the entry's own fields. */
export function stripToRow(saved: EntryRow & Record<string, unknown>): EntryRow {
  const {
    id,
    user_id,
    project_id,
    date,
    minutes,
    note,
    started_at,
    created_at,
    updated_at,
    author_id,
    invoice_id,
    logged_by,
  } = saved;
  return {
    id,
    user_id,
    project_id,
    date,
    minutes,
    note,
    started_at,
    created_at,
    updated_at,
    author_id: author_id ?? null,
    invoice_id: invoice_id ?? null,
    logged_by: logged_by ?? null,
  };
}
