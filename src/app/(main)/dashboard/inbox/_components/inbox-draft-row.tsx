"use client";

import { useRef } from "react";

import { Check, Pencil } from "lucide-react";
import { flushSync } from "react-dom";

import { EntryEditForm, type EntryFormValues, entryFormText } from "@/components/day/entry-edit-form";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/lib/duration";
import { ROW_FIGURE } from "@/lib/figures";
import { draftProjectName, type InboxDraft } from "@/lib/inbox";
import type { EntryListItem } from "@/lib/optimistic-entries";

const FINISH_EDIT = "Save or cancel the open edit first";

/**
 * One draft that waits: project, note, proof, time, Edit and Approve. Edit opens the entry's form in place of the line's
 * details. The note is shown whole, because an approval confirms all of it.
 */
export function InboxDraftRow({
  draft,
  project,
  isEditing,
  isOtherEditing,
  isBusy,
  onEdit,
  onCancelEdit,
  onApprove,
  onSave,
}: {
  draft: InboxDraft;
  /** The draft's project from the client list; null while that loads, or when the project is archived. */
  project: EntryListItem["project"] | null;
  isEditing: boolean;
  /** Another line's edit form is open: one thing at a time, so what is typed there is never lost. */
  isOtherEditing: boolean;
  /** A decision is being sent. */
  isBusy: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onApprove: () => void;
  /** "Save and approve" in the edit form. */
  onSave: (values: EntryFormValues) => void;
}) {
  const editButton = useRef<HTMLButtonElement>(null);
  const isRunning = draft.started_at !== null;
  const name = draftProjectName(draft.project);
  const time = formatDuration(draft.minutes);
  const isOff = isRunning || isBusy || isOtherEditing;

  function cancel() {
    if (isBusy) return; // the approval is already sent: closing the form would look as if it had been cancelled
    flushSync(onCancelEdit); // Edit is back on the page before it takes the focus
    editButton.current?.focus();
  }

  return (
    <li data-draft-id={draft.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1 text-sm">
          <p className="flex items-baseline gap-2 font-medium">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-muted-foreground"
              style={project ? { backgroundColor: project.client.color } : undefined}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          </p>
          {!isEditing && (
            <>
              {draft.note ? (
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{draft.note}</p>
              ) : (
                <p className="text-muted-foreground italic">No description</p>
              )}
              {draft.proof.length > 0 && (
                <ul aria-label="Proof" className="list-disc pl-4 text-muted-foreground">
                  {draft.proof.map((line, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, and two proof lines can be equal
                    <li key={i} className="[overflow-wrap:anywhere]">
                      {line}
                    </li>
                  ))}
                </ul>
              )}
              {isRunning && <p className="text-muted-foreground">Timer running. Stop it before you approve this.</p>}
            </>
          )}
        </div>
        {!isEditing && (
          <div className="flex items-center justify-end gap-2 max-sm:w-full">
            <span className={`${ROW_FIGURE} max-sm:mr-auto`}>{time}</span>
            <Button
              ref={editButton}
              variant="outline"
              className="h-10 px-3"
              aria-label={`Edit ${name} ${time}`}
              title={isOtherEditing ? FINISH_EDIT : undefined}
              disabled={isOff}
              onClick={onEdit}
            >
              <Pencil /> Edit
            </Button>
            <Button
              data-approve
              variant="outline"
              className="h-10 px-3"
              aria-label={`Approve ${name} ${time}`}
              title={isOtherEditing ? FINISH_EDIT : undefined}
              disabled={isOff}
              onClick={onApprove}
            >
              <Check /> Approve
            </Button>
          </div>
        )}
      </div>
      {isEditing && (
        // The minute buttons grow to a thumb's size on a phone here.
        <div className="max-md:[&_[data-variant=quick]]:h-10">
          <EntryEditForm
            initial={entryFormText(draft)}
            names={{ project: project?.name ?? name, client: project?.client.name ?? "" }}
            saveLabel="Save and approve"
            busy={isBusy}
            onSave={onSave}
            onCancel={cancel}
          />
        </div>
      )}
    </li>
  );
}
