"use client";

import { type ReactNode, useState } from "react";

import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { DeleteEntryConfirm } from "@/components/delete-entry-dialog";
import { FoldedNote } from "@/components/folded-note";
import { InlineNote } from "@/components/inline-note";
import { ProjectMark, useProjectLogos } from "@/components/project-logo";
import { useJustLogged } from "@/components/time-reward";
import { Button } from "@/components/ui/button";
import { useOptimisticEntries } from "@/components/use-optimistic-entries";
import { useRunningMinutes } from "@/components/use-running-minutes";
import { fromISODate, toISODate, yearIfOther } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { QUIET_BELOW_MINUTES, ROW_FIGURE, ROW_FIGURE_QUIET } from "@/lib/figures";
import { needsNote } from "@/lib/note-later";
import { isPendingId, projectWithClient } from "@/lib/optimistic-entries";
import { isNotFound, toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

import { EntryBadges } from "./entry-badges";
import { EntryEditForm, type EntryFormText, type EntryFormValues, entryFormText } from "./entry-edit-form";

export type EntryData = {
  id: string;
  project_id: string;
  date: string;
  minutes: number;
  note: string;
  started_at: Date | string | null;
  /** "draft" while an assistant's time waits for the person's approval; absent on an entry not saved yet. */
  state?: string;
  /** The team member who logged it; absent or null for the account's own entries. */
  author?: { name: string | null } | null;
  author_id?: string | null;
  /** The access token that logged it; null or absent = logged in the app. */
  logged_by?: string | null;
  /** The invoice this time was billed on; null or absent = not invoiced yet. */
  invoice_id?: string | null;
  project: { name: string; client: { name: string; color: string } };
};

const LEAD_DATE: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
const MOVED_DATE: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" };

/** The entry's day in one of the row's two styles, with the year when it is not the current one. */
function writeDay(date: string, style: Intl.DateTimeFormatOptions) {
  const options = { ...style, ...yearIfOther(date, toISODate(new Date())) };
  return new Intl.DateTimeFormat(undefined, options).format(fromISODate(date));
}

/** The words that start a row: the project and its client, or (in a list already grouped by project) the day. */
function RowLabel({ entry, lead }: { entry: EntryData; lead: "project" | "date" }) {
  if (lead === "date") return <span className="font-medium">{writeDay(entry.date, LEAD_DATE)}</span>;
  return (
    <>
      <span className="font-medium max-sm:truncate">{entry.project.name}</span>
      <span className="text-muted-foreground max-sm:truncate max-sm:text-xs">
        <span className="max-sm:hidden"> · </span>
        {entry.project.client.name}
      </span>
    </>
  );
}

export function EntryRow({
  entry,
  initialEditing = false,
  onEditDone,
  bare = false,
  lead = "project",
  grip,
}: {
  entry: EntryData;
  /** Open straight into the edit form (the lists that edit an entry where it sits). */
  initialEditing?: boolean;
  /** Called when the edit form closes (saved or cancelled). */
  onEditDone?: () => void;
  /** A borderless tile with a lighter header, for when it already sits inside a card (a card never holds a framed card). */
  bare?: boolean;
  /** What the row starts with: the project (the default) or the day, for a list that is already grouped by project. */
  lead?: "project" | "date";
  /** A handle shown at the row's start, inside its own list item (Month's drag handle). */
  grip?: ReactNode;
}) {
  const utils = trpc.useUtils();
  const logos = useProjectLogos();
  const update = trpc.entry.update.useMutation();
  const optimistic = useOptimisticEntries();
  // An entry shown before the server has confirmed it cannot be changed yet (it has no real id to change).
  const unconfirmed = isPendingId(entry.id);
  const justLogged = useJustLogged(entry.id);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editing, setEditingState] = useState(initialEditing);
  // What was typed into a save that failed: the form opens again with it.
  const [refused, setRefused] = useState<EntryFormText | null>(null);
  const setEditing = (on: boolean) => {
    setEditingState(on);
    setRefused(null);
    if (!on) onEditDone?.();
  };
  // Shared with the Today page's own query (same cache key), so this costs no extra request.
  const clients = trpc.clients.list.useQuery();

  const refresh = async () => {
    await Promise.all([
      utils.entry.list.invalidate(),
      utils.entry.drafts.invalidate(),
      utils.project.budgets.invalidate(),
    ]);
  };
  const isRunning = !!entry.started_at;
  const canEdit = !isRunning && !unconfirmed;
  // A running entry shows the time so far (it grows with the timer), the same figure as the watch.
  const runningNow = useRunningMinutes(entry.started_at);

  async function save(values: EntryFormValues) {
    const { minutes, note, projectId, date } = values;
    const moved = date !== entry.date;
    // Show the change and close the form at once; the server's answer confirms it, or the form opens again.
    const project = projectWithClient(clients.data, projectId);
    const undo = await optimistic.patch(entry.id, {
      minutes,
      note,
      project_id: projectId,
      ...(moved ? { date } : {}),
      ...(project ? { project } : {}),
    });
    setEditing(false);
    try {
      await update.mutateAsync({ id: entry.id, minutes, note, projectId, ...(moved ? { date } : {}) });
      await refresh();
      // A move by the Day field gets the same Undo as dragging on Month (issue 218): the entry leaves the page it was on.
      if (moved) {
        const from = entry.date;
        toast.success(`Moved to ${writeDay(date, MOVED_DATE)}.`, {
          action: { label: "Undo", onClick: () => void moveBack(from) },
        });
      }
    } catch (err) {
      toastError(err, "Couldn't save changes.");
      // Deleted elsewhere: the refresh takes the row away; putting it back or reopening the form would bring it back.
      if (isNotFound(err)) return void (await refresh());
      undo();
      setRefused(values);
      setEditingState(true);
    }
  }

  /** Undo of a move: the entry goes back to the day it came from (shown at once, confirmed by the server). */
  async function moveBack(from: string) {
    const undo = await optimistic.patch(entry.id, { date: from });
    try {
      // The plain client, not the row's mutation hook: the row has usually left the page by the time Undo is pressed.
      await utils.client.entry.update.mutate({ id: entry.id, date: from });
      await refresh();
      toast.success(`Moved back to ${writeDay(from, MOVED_DATE)}.`);
    } catch (err) {
      toastError(err, "Couldn't move that entry back.");
      if (isNotFound(err)) return void (await refresh());
      undo();
    }
  }

  const noteBlock = (
    <div className="pb-0.5 pl-1">
      {entry.note ? (
        <FoldedNote note={entry.note} />
      ) : needsNote(entry) ? (
        // Log first, note later (2026-10-24): an entry with no note offers one right here, no edit form.
        <InlineNote entryId={entry.id} label={`${entry.project.name} ${formatDuration(entry.minutes)}`} />
      ) : (
        <p className="text-muted-foreground/70 text-sm italic">No description</p>
      )}
    </div>
  );

  const content = (
    <>
      {/* One row while reading (project, description, hours, controls); the tinted header returns while editing. */}
      <header
        className={
          editing
            ? `flex items-center justify-between gap-2 py-2 pr-2 pl-3 ${bare ? "bg-band-3" : "bg-band-2 border-b"}`
            : "flex items-start justify-between gap-2 py-2 pr-2 pl-3"
        }
      >
        {/* A click on the row opens Edit (issue 218; it used to hide a project picker that moved the entry with no undo).
              The keyboard way in is the Edit button beside it, so this is a mouse and finger shortcut only. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut; the Edit button is the keyboard path */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the Edit button beside it is the keyboard path */}
        <div
          data-testid="entry-open"
          onClick={(e) => {
            if (!canEdit || editing) return;
            if ((e.target as HTMLElement).closest("button, a, input, textarea, select")) return;
            if (window.getSelection()?.toString()) return; // selecting the text to copy it is not a click
            setEditing(true);
          }}
          className={`flex min-w-0 flex-1 items-start gap-2 ${canEdit && !editing ? "cursor-pointer" : ""}`}
        >
          <span className="mt-1.5 shrink-0">
            <ProjectMark projectId={entry.project_id} color={entry.project.client.color} logos={logos} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {/* On a phone the "Invoiced" / "by …" tags wrap under the name instead of squeezing it (walkthrough
                  2026-10-25: "Mo… Fabl…" beside an Invoiced tag). */}
            <div className="flex min-w-0 items-center gap-2 max-sm:flex-wrap max-sm:gap-y-1">
              {editing ? (
                <p className="truncate text-sm">
                  <span className="font-medium">{entry.project.name}</span>
                  <span className="text-muted-foreground"> · {entry.project.client.name}</span>
                </p>
              ) : (
                <p className="flex max-w-full min-w-0 items-center gap-x-1 py-0.5 text-sm">
                  {/* One line on a wide screen; on a phone the client drops under the name so neither is cut short. */}
                  <span className="min-w-0 max-sm:flex max-sm:flex-col sm:truncate">
                    <RowLabel entry={entry} lead={lead} />
                  </span>
                </p>
              )}
              <EntryBadges entry={entry} />
            </div>
            {!editing && noteBlock}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!editing && (
            // The hours are information, not a second way to edit: only the pencil opens the form (one way, no confusion).
            <span
              className={`px-1.5 py-0.5 ${!isRunning && entry.minutes < QUIET_BELOW_MINUTES ? ROW_FIGURE_QUIET : ROW_FIGURE}`}
            >
              {isRunning ? `${formatDuration(entry.minutes + runningNow)} +` : formatDuration(entry.minutes)}
            </span>
          )}
          {/* Edit is the common action and stays a button; it opens the form and, while open, closes it again (and says so to a screen reader). */}
          {/* The word "Edit" beside the pencil from 768px (walkthrough 2026-10-25: a lone pencil was a guess); a phone's
                row keeps the square button so the entry's name has room. */}
          <Button
            size="icon"
            variant="outline"
            className="md:w-auto md:gap-1.5 md:px-3"
            onClick={() => setEditing(!editing)}
            aria-label="Edit"
            aria-expanded={editing}
            title={editing ? "Close the edit form" : "Edit"}
            disabled={!canEdit}
          >
            <Pencil />
            <span aria-hidden className="max-md:hidden">
              Edit
            </span>
          </Button>
        </div>
      </header>

      {editing ? (
        <EntryEditForm
          initial={refused ?? entryFormText(entry)}
          names={{ project: entry.project.name, client: entry.project.client.name }}
          busy={update.isPending || unconfirmed}
          onSave={(values) => void save(values)}
          onCancel={() => setEditing(false)}
          notice={
            entry.invoice_id && (
              <p className="text-muted-foreground text-sm lg:col-span-2">
                This time is already on an invoice. Changing it here does not change the invoice you made.
              </p>
            )
          }
          // Delete lives in the form, away from Save, instead of in a separate menu on the row.
          remove={
            <Button variant="destructive" onClick={() => setConfirmingDelete(true)} disabled={unconfirmed}>
              <Trash2 /> Delete
            </Button>
          }
        />
      ) : null}
      <DeleteEntryConfirm entry={confirmingDelete ? entry : null} onClose={() => setConfirmingDelete(false)} />
    </>
  );

  return (
    <li
      data-entry-id={entry.id}
      data-just-logged={justLogged || undefined}
      aria-busy={unconfirmed || undefined}
      // The entry the "Logged 2:00 on …" line names keeps an ink edge on its left while the line shows.
      className={`${bare ? "bg-card" : "bg-card overflow-hidden rounded-xl border"} ${unconfirmed ? "opacity-70" : ""} data-just-logged:shadow-[inset_4px_0_0_var(--foreground)] ${grip ? "flex items-stretch" : ""}`}
    >
      {grip ? (
        <>
          {grip}
          <div className="min-w-0 flex-1">{content}</div>
        </>
      ) : (
        content
      )}
    </li>
  );
}
