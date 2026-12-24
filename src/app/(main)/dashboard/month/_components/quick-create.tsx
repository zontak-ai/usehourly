"use client";

import { useEffect, useMemo, useState } from "react";

import { X } from "lucide-react";
import { toast } from "sonner";

import { DurationHint, durationHintId } from "@/components/duration-hint";
import { NoteTextarea } from "@/components/note-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDuration } from "@/lib/duration";
import { browserStorage, readLastProject, startProject } from "@/lib/picked-project";
import type { SheetEntry } from "@/lib/timesheet";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";
import { readTypedDuration } from "@/lib/typed-duration";

import { quickCreateMinutes } from "./quick-create-gate";

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
/** Month shows one quick-create panel at a time, so its hours box can have a fixed id. */
const HOURS_BOX_ID = "quick-create-hours";

/**
 * Create the same entry (project, hours, note) on every selected day of the month.
 * "Copy from" prefills the form from an entry already in this month, so repeating a day's
 * work across other days is two clicks.
 */
export function QuickCreate({
  dates,
  entries,
  onSelectWeekdays,
  onClear,
  onDone,
  onExit,
}: {
  dates: string[];
  entries: SheetEntry[];
  onSelectWeekdays: () => void;
  onClear: () => void;
  onDone: () => void;
  /** Leave the several-days mode and go back to opening a day on click. */
  onExit: () => void;
}) {
  const utils = trpc.useUtils();
  const clients = trpc.clients.list.useQuery();
  const createMany = trpc.entry.createMany.useMutation();

  const [projectId, setProjectId] = useState("");
  const [duration, setDuration] = useState("");
  const [note, setNote] = useState("");
  const [skipExisting, setSkipExisting] = useState(true);

  // Start on the last project used anywhere in the app (this panel only reads it), else the newest one, as Log time does.
  useEffect(() => {
    if (projectId || !clients.data) return;
    setProjectId(
      startProject(
        clients.data.flatMap((c) => c.projects),
        readLastProject(browserStorage()),
      ),
    );
  }, [clients.data, projectId]);

  // Distinct (project, hours, note) combos already in the month, newest first.
  const templates = useMemo(() => {
    const seen = new Set<string>();
    const out: { key: string; entry: SheetEntry }[] = [];
    for (const e of entries) {
      const key = `${e.project_id}|${e.minutes}|${e.note}`;
      if (e.minutes < 1 || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, entry: e });
      if (out.length >= 12) break;
    }
    return out;
  }, [entries]);

  const read = readTypedDuration(duration);
  const minutes = quickCreateMinutes({ dayCount: dates.length, projectId, read });
  const canCreate = minutes !== undefined;

  async function create() {
    if (!canCreate || minutes === undefined) return;
    try {
      const res = await createMany.mutateAsync({ projectId, dates, minutes, note, skipExisting });
      await Promise.all([utils.entry.list.invalidate(), utils.project.budgets.invalidate()]);
      if (res.skipped.length) {
        toast.warning(
          `Created ${res.created} entr${res.created === 1 ? "y" : "ies"}. Skipped ${res.skipped.length} day${
            res.skipped.length === 1 ? "" : "s"
          } that already had this project.`,
        );
      } else {
        toast.success(`Created ${res.created} entr${res.created === 1 ? "y" : "ies"}.`);
      }
      onDone();
    } catch (err) {
      toastError(err, "Couldn't create those entries.");
    }
  }

  return (
    <div className="border-primary/40 bg-card relative flex flex-col gap-3 rounded-xl border p-4 pr-12">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="text-muted-foreground absolute top-2 right-2 size-8"
        onClick={onExit}
        aria-label="Close and go back to editing single days"
        title="Close: hide this and go back to editing single days"
      >
        <X />
      </Button>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
        {/* Two lines tall either way, so the calendar below does not jump when the first day is picked. */}
        <p className="min-h-10 text-sm font-medium">
          {dates.length === 0
            ? "Pick the days: click them or drag across them. Close this with the X."
            : `${dates.length} day${dates.length === 1 ? "" : "s"} selected`}
        </p>
        <div className="flex gap-3 text-xs">
          <button type="button" className="underline" onClick={onSelectWeekdays}>
            Select Mon–Fri
          </button>
          <button type="button" className="underline" onClick={onClear} disabled={dates.length === 0}>
            Clear
          </button>
        </div>
      </div>

      {templates.length > 0 && (
        <select
          aria-label="Copy from an existing entry"
          value=""
          onChange={(e) => {
            const t = templates.find((x) => x.key === e.target.value);
            if (!t) return;
            setProjectId(t.entry.project_id);
            setDuration(formatDuration(t.entry.minutes));
            setNote(t.entry.note);
          }}
          className="border-input bg-card dark:bg-input/30 h-9 rounded-lg border px-2 text-sm"
        >
          <option value="">Copy from an entry in this month…</option>
          {templates.map(({ key, entry }) => (
            <option key={key} value={key}>
              {entry.project.name} · {formatDuration(entry.minutes)}
              {entry.note ? ` · ${clip(entry.note, 48)}` : ""}
            </option>
          ))}
        </select>
      )}

      <div className="grid gap-2 sm:grid-cols-[14rem_9rem_1fr]">
        <select
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          aria-label="Project"
          className="border-input bg-card dark:bg-input/30 h-9 rounded-lg border px-2 text-sm"
        >
          {clients.data?.map((c) => (
            <optgroup key={c.id} label={c.name}>
              {c.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Input
          id={HOURS_BOX_ID}
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          placeholder="Hours: 8 · 1:30"
          aria-label="Hours per day"
          aria-invalid={read.error !== undefined}
          aria-describedby={durationHintId(HOURS_BOX_ID)}
          className="h-9"
        />
        <NoteTextarea
          value={note}
          onChange={setNote}
          placeholder="What did you work on? (same note on every day)"
          aria-label="Description of work"
          rows={1}
          className="min-h-9 resize-none py-2"
        />
      </div>
      <DurationHint boxId={HOURS_BOX_ID} read={read} className="-mt-1" />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} />
          Skip days that already have this project
        </label>
        <Button onClick={create} disabled={!canCreate || createMany.isPending}>
          {createMany.isPending
            ? "Creating…"
            : `Create ${dates.length || ""} entr${dates.length === 1 ? "y" : "ies"}`.replace("  ", " ")}
        </Button>
      </div>
    </div>
  );
}
