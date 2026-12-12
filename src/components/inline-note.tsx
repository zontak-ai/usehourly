"use client";

import { useEffect, useRef, useState } from "react";

import { Plus } from "lucide-react";

import { Input } from "@/components/ui/input";
import { useOptimisticEntries } from "@/components/use-optimistic-entries";
import { NOTE_MAX } from "@/lib/notes";
import { isNotFound, toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

/**
 * Saves a note onto an entry that already exists (no new entry): shown at once, confirmed by the server with the
 * normal `entry.update`, taken back if the server refuses. Used by every row's "+ Add note".
 */
function useSaveNote() {
  const utils = trpc.useUtils();
  const optimistic = useOptimisticEntries();
  return async (id: string, note: string): Promise<boolean> => {
    const undo = await optimistic.patch(id, { note });
    try {
      // The plain client: the row or form that asked may have moved on by the time the answer comes.
      await utils.client.entry.update.mutate({ id, note });
      await utils.entry.list.invalidate();
      return true;
    } catch (err) {
      toastError(err, "Couldn't save that note.");
      // Deleted elsewhere: refresh so the row leaves, rather than putting it back.
      if (isNotFound(err)) await utils.entry.list.invalidate();
      else undo();
      return false;
    }
  };
}

/**
 * The ONE "+ Add note" of every entries list (Today, Week, Month): a real button under the entry's name that turns
 * into a text box in the row. Enter saves, Escape cancels, leaving the box saves what was typed. No edit form.
 */
export function InlineNote({ entryId, label }: { entryId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const done = useRef(false); // set by Enter or Escape, so the blur that follows does not save a second time
  const save = useSaveNote();

  useEffect(() => {
    if (!open) return;
    done.current = false;
    inputRef.current?.focus({ preventScroll: false });
    inputRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);

  async function finish() {
    const note = text.trim();
    setOpen(false);
    setText("");
    if (!note) return;
    await save(entryId, note);
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Add a note to ${label}`}
        className="inline-flex min-h-7 items-center gap-1 rounded-md font-medium text-amber text-sm hover:underline"
      >
        <Plus aria-hidden className="size-3.5" strokeWidth={2.5} />
        Add note
      </button>
    );
  }
  return (
    <Input
      ref={inputRef}
      value={text}
      maxLength={NOTE_MAX}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          done.current = true;
          void finish();
        }
        if (e.key === "Escape") {
          e.preventDefault();
          done.current = true;
          setOpen(false);
          setText("");
        }
      }}
      onBlur={() => {
        if (!done.current) void finish();
      }}
      aria-label={`Note for ${label}`}
      placeholder="What did you work on? Enter saves it."
      enterKeyHint="done"
    />
  );
}
