import { isPendingId } from "@/lib/optimistic-entries";

/*
 * "Log first, note later": time goes in with no description, and the note is added afterwards from the row's
 * "+ Add note" in any entries list.
 */

type NoteEntry = { id: string; note: string; started_at: Date | string | null };

/**
 * An entry that still needs a note: stopped (a running timer is not finished yet), confirmed by the server (a row
 * still on its way has no id to change), and with nothing but spaces in its note.
 */
export function needsNote(entry: NoteEntry): boolean {
  return !entry.started_at && !isPendingId(entry.id) && entry.note.trim() === "";
}
