"use client";

import { type ReactNode, useId, useRef, useState } from "react";

import { Check } from "lucide-react";
import { toast } from "sonner";

import { DurationHint, durationHintId } from "@/components/duration-hint";
import { NoteTextarea } from "@/components/note-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { DATE_RE, latestEntryDay, TOO_FAR_AHEAD } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { feature } from "@/lib/features";
import { trpc } from "@/lib/trpc";
import { readTypedDuration, TYPED_UNREADABLE } from "@/lib/typed-duration";

/** What the form's fields hold; `duration` is the text in the time box. */
export type EntryFormText = { projectId: string; date: string; note: string; duration: string };
/** What Save hands over: the fields, and the time box read as minutes. */
export type EntryFormValues = EntryFormText & { minutes: number };

/** The fields as they start for an entry. */
export const entryFormText = (e: { project_id: string; date: string; note: string; minutes: number }) => ({
  projectId: e.project_id,
  date: e.date,
  note: e.note,
  duration: formatDuration(e.minutes),
});

// 13px, not 11px (2026-10-26, walkthrough: the edit form's labels were too small to read at a glance).
export const FIELD_LABEL = "font-mono text-[13px] text-foreground/75 uppercase tracking-widest";

/**
 * The edit form of one time entry (project, description, time, day), used by an entry row and by an Inbox draft. It
 * keeps what is typed and checks it; the caller saves. Enter saves, Escape cancels.
 */
export function EntryEditForm({
  initial,
  names,
  saveLabel = "Save",
  busy,
  onSave,
  onCancel,
  notice,
  remove,
}: {
  initial: EntryFormText;
  /** The entry's current project and client, for a project that is not in the list (an archived one) and for Polish. */
  names: { project: string; client: string };
  saveLabel?: string;
  /** The entry cannot be saved now (a save is on its way, or the entry is not confirmed yet). */
  busy: boolean;
  onSave: (values: EntryFormValues) => void;
  onCancel: () => void;
  /** What stands above the buttons: a line (an entry on an invoice), or the reason field of an Inbox draft. */
  notice?: ReactNode;
  /** The Delete button, away from Save. */
  remove?: ReactNode;
}) {
  const uid = useId();
  const saveButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [duration, setDuration] = useState(initial.duration);
  const durationRead = readTypedDuration(duration);
  const [note, setNote] = useState(initial.note);
  const [projectId, setProjectId] = useState(initial.projectId);
  // The day lives in the edit form: a wrong day is fixed like any other field (there is no separate "move" step).
  const [date, setDate] = useState(initial.date);
  // Shared with the page's own query (same cache key), so this costs no extra request.
  const clients = trpc.clients.list.useQuery();
  const isListed = clients.data?.some((c) => c.projects.some((p) => p.id === initial.projectId));

  function save() {
    // Nothing is sent while the box cannot be logged; the line under it already says why.
    const { minutes } = durationRead;
    if (minutes === undefined || busy) return;
    if (!DATE_RE.test(date)) return void toast.error("Pick a day for this entry.");
    // A moved entry leaves the page before the server answers, so a day it would refuse is stopped here, with the form
    // still open. A day that was not changed is not checked: an entry already saved far ahead can still be edited.
    if (date !== initial.date && date > latestEntryDay(new Date())) return void toast.error(TOO_FAR_AHEAD);
    // Save is disabled while the request runs, and a disabled button loses the focus: Cancel, beside it, takes it.
    if (saveButton.current?.matches(":focus")) cancelButton.current?.focus();
    onSave({ projectId, date, note, duration, minutes });
  }

  // Labelled fields stacked full width (project and time side by side from sm up), so nothing is squeezed next to the
  // time box; Save and Cancel are real buttons at the bottom.
  return (
    // On a phone the one column may be narrower than its content (`grid-cols-1` is minmax(0,1fr)), so the fields shrink.
    <div className="grid gap-4 px-4 py-4 max-sm:grid-cols-1 max-sm:px-3 lg:grid-cols-2 lg:gap-x-8">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${uid}-project`} className={FIELD_LABEL}>
            Project
          </label>
          <NativeSelect id={`${uid}-project`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {/* An archived project is not in the list: without its own option the box would name the first project instead. */}
            {!isListed && <option value={initial.projectId}>{names.project}</option>}
            {clients.data?.map((c) => (
              <optgroup key={c.id} label={c.name}>
                {c.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${uid}-note`} className={FIELD_LABEL}>
            Description
          </label>
          <NoteTextarea
            id={`${uid}-note`}
            value={note}
            onChange={setNote}
            polish={feature("aiPolish") ? names : undefined}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                save();
              }
              if (e.key === "Escape") onCancel();
            }}
            rows={3}
            placeholder="What did you work on?"
            className="text-foreground min-h-24 resize-none py-2 text-sm font-normal"
          />
        </div>
      </div>
      {/* Time first, then Day, and on a phone this column comes before Project and Description: the time is what
            people change most (walkthrough 2026-10-25: it was the last field, under Day). */}
      <div className="flex flex-col gap-1.5 max-lg:order-first">
        <label htmlFor={`${uid}-time`} className={FIELD_LABEL}>
          Time
        </label>
        <Input
          id={`${uid}-time`}
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") onCancel();
          }}
          className="h-11 font-mono text-base font-semibold tabular-nums"
          placeholder="1:30"
          aria-invalid={durationRead.error !== undefined}
          aria-describedby={durationHintId(`${uid}-time`)}
          autoFocus
        />
        <DurationHint boxId={`${uid}-time`} read={durationRead} empty={TYPED_UNREADABLE} />
        <div className="flex flex-wrap gap-2">
          {/* Corrections go both ways, so the chips take time off as well as add it. */}
          {[-15, 15, 30].map((step) => (
            <Button
              key={step}
              type="button"
              variant="quick"
              className="h-9 min-w-fit flex-1 rounded-full px-3 text-sm"
              onClick={() => setDuration(formatDuration(Math.max(1, (durationRead.minutes ?? 0) + step)))}
            >
              {step < 0 ? "−" : "+"} {Math.abs(step)} min
            </Button>
          ))}
        </div>
        <label htmlFor={`${uid}-date`} className={`${FIELD_LABEL} mt-2.5`}>
          Day
        </label>
        <Input
          id={`${uid}-date`}
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="h-11 font-mono text-base tabular-nums"
        />
      </div>
      {notice}
      <div className="border-foreground/10 flex items-center justify-between gap-3 border-t pt-3 max-sm:flex-wrap lg:col-span-2">
        {remove}
        <div className="ml-auto flex gap-2 max-sm:flex-1">
          <Button ref={cancelButton} variant="cancel" onClick={onCancel} className="max-sm:flex-1">
            Cancel
          </Button>
          <Button ref={saveButton} variant="primary" onClick={save} disabled={busy} className="max-sm:flex-1">
            <Check /> {saveLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
