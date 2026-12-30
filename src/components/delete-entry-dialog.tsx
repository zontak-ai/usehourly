"use client";

import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import { InlineConfirm } from "@/components/inline-confirm";
import { useOptimisticEntries } from "@/components/use-optimistic-entries";
import { fromISODate } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { isNotFound, toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

export type EntryToDelete = {
  id: string;
  date: string;
  minutes: number;
  note: string;
  project: { name: string; client: { name: string } };
};

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/**
 * Asks, inside the entry's own card, before an entry is deleted, saying exactly which one (project, client, day, time and the start of its
 * description), so a slip of the finger on a list never loses time. Used wherever an entry can be deleted.
 */
export function DeleteEntryConfirm({ entry, onClose }: { entry: EntryToDelete | null; onClose: () => void }) {
  const utils = trpc.useUtils();
  const del = trpc.entry.delete.useMutation();
  const optimistic = useOptimisticEntries();

  const refresh = () =>
    Promise.all([
      utils.entry.list.invalidate(),
      utils.entry.drafts.invalidate(),
      utils.entry.running.invalidate(),
      utils.project.budgets.invalidate(),
      utils.project.totals.invalidate(),
    ]);

  /** Undo in the toast. The plain client, because the row has left the page by then. */
  async function bringBack(copy: { copy: string; signature: string }) {
    try {
      await utils.client.entry.restore.mutate(copy);
      await refresh();
      toast.success("The entry is back.");
    } catch (err) {
      toastError(err, "Couldn't bring that entry back.");
    }
  }

  async function remove(id: string) {
    // Gone from the list and the dialog closed at once; the server's answer confirms it, or the entry comes back.
    const putRowBack = await optimistic.remove(id);
    onClose();
    try {
      const { undo } = await del.mutateAsync({ id, undoable: true });
      await refresh();
      // The hidden local-first copy answers a delete on the device, without a copy to bring back.
      toast.success("Entry deleted.", undo && { action: { label: "Undo", onClick: () => void bringBack(undo) } });
    } catch (err) {
      toastError(err, "Couldn't delete that entry.");
      // Already deleted elsewhere: the row stays gone and the lists catch up.
      if (isNotFound(err)) return void (await refresh());
      putRowBack();
    }
  }

  if (!entry) return null;
  return (
    <InlineConfirm
      title="Delete this entry?"
      confirmLabel="Delete entry"
      confirmIcon={<Trash2 />}
      pending={del.isPending}
      onConfirm={() => void remove(entry.id)}
      onCancel={onClose}
    >
      <p className="text-foreground font-medium">
        {entry.project.name} <span className="text-muted-foreground font-normal">· {entry.project.client.name}</span>
      </p>
      <p>
        {dayFmt.format(fromISODate(entry.date))} · {formatDuration(entry.minutes)}
      </p>
      {entry.note && <p className="mt-1 line-clamp-3 break-words">{entry.note}</p>}
    </InlineConfirm>
  );
}
