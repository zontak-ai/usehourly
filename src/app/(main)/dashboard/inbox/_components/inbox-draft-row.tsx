"use client";

import { type RefObject, useRef, useState } from "react";

import { Check, Pencil } from "lucide-react";
import { flushSync } from "react-dom";

import { EntryEditForm, type EntryFormValues, entryFormText } from "@/components/day/entry-edit-form";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/lib/duration";
import { ROW_FIGURE } from "@/lib/figures";
import { draftProjectName, type InboxDraft } from "@/lib/inbox";
import type { EntryListItem } from "@/lib/optimistic-entries";

import { ReasonField, RejectConfirm } from "./inbox-reason";

/** Why a button is off while an edit form or the question before a rejection is open. */
export const FINISH_OPEN = "Finish or cancel what is open first";

/**
 * One draft that waits: project, note, proof, time, Reject, Edit and Approve. Edit opens the entry's form in place of
 * the line's details; Reject opens its question in place of the buttons. Both have the optional reason field. The note
 * is shown whole, because an approval confirms all of it.
 */
export function InboxDraftRow({
  draft,
  project,
  isEditing,
  isRejecting,
  isOtherOpen,
  isBusy,
  onEdit,
  onAskReject,
  onCancel,
  onApprove,
  onSave,
  onReject,
}: {
  draft: InboxDraft;
  /** The draft's project from the client list; null while that loads, or when the project is archived. */
  project: EntryListItem["project"] | null;
  isEditing: boolean;
  /** The question before this line's rejection is open. */
  isRejecting: boolean;
  /** Another edit form or question is open: one thing at a time, so what is typed there is never lost. */
  isOtherOpen: boolean;
  /** A decision is being sent. */
  isBusy: boolean;
  onEdit: () => void;
  /** Reject, before its question is answered. */
  onAskReject: () => void;
  /** Cancel in the edit form or in the question. */
  onCancel: () => void;
  onApprove: () => void;
  /** "Save and approve" in the edit form, with the reason as typed. */
  onSave: (values: EntryFormValues, reason: string) => void;
  /** The confirmed rejection, with the reason as typed. */
  onReject: (reason: string) => void;
}) {
  const editButton = useRef<HTMLButtonElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const [reason, setReason] = useState("");
  const isRunning = draft.started_at !== null;
  const name = draftProjectName(draft.project);
  const time = formatDuration(draft.minutes);
  const isOff = isRunning || isBusy || isOtherOpen;
  const title = isOtherOpen ? FINISH_OPEN : undefined;

  function cancel(openedBy: RefObject<HTMLButtonElement | null>) {
    if (isBusy) return; // the decision is already sent: closing would look as if it had been cancelled
    setReason("");
    flushSync(onCancel); // the button is back on the page before it takes the focus
    openedBy.current?.focus();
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
          <div className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full">
            <span className={`${ROW_FIGURE} max-sm:mr-auto`}>{time}</span>
            {!isRejecting && (
              <>
                <Button
                  ref={rejectButton}
                  variant="ghost"
                  className="h-10 px-3"
                  aria-label={`Reject ${name} ${time}`}
                  title={title}
                  disabled={isOff}
                  onClick={onAskReject}
                >
                  Reject
                </Button>
                <Button
                  ref={editButton}
                  variant="outline"
                  className="h-10 px-3"
                  aria-label={`Edit ${name} ${time}`}
                  title={title}
                  disabled={isOff}
                  onClick={() => {
                    setReason("");
                    onEdit();
                  }}
                >
                  <Pencil /> Edit
                </Button>
                <Button
                  data-approve
                  variant="outline"
                  className="h-10 px-3"
                  aria-label={`Approve ${name} ${time}`}
                  title={title}
                  disabled={isOff}
                  onClick={onApprove}
                >
                  <Check /> Approve
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {isRejecting && (
        <RejectConfirm
          title="Reject this draft?"
          confirmLabel="Reject draft"
          isBusy={isBusy}
          onConfirm={onReject}
          onCancel={() => cancel(rejectButton)}
        />
      )}
      {isEditing && (
        // The minute buttons grow to a thumb's size on a phone here.
        <div className="max-md:[&_[data-variant=quick]]:h-10">
          <EntryEditForm
            initial={entryFormText(draft)}
            names={{ project: project?.name ?? name, client: project?.client.name ?? "" }}
            saveLabel="Save and approve"
            busy={isBusy}
            onSave={(values) => onSave(values, reason)}
            onCancel={() => cancel(editButton)}
            notice={<ReasonField value={reason} onChange={setReason} onEscape={() => cancel(editButton)} />}
          />
        </div>
      )}
    </li>
  );
}
