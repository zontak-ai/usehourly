"use client";

import { ChevronLeft } from "lucide-react";

import { DayLog } from "@/components/day/day-log";
import { DayEditorPanel, type periodSeed } from "@/components/day-editor";
import { Button } from "@/components/ui/button";
import { fromISODate } from "@/lib/dates";

import { EntryGrip } from "./entry-grip";
import type { useEntryDrag } from "./use-entry-drag";

const longDayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/**
 * Month's day panel: the day the grid has open (today unless another day was picked). It holds what the Today page
 * holds: the Log time form, open at once, with the timer (inside the form on today, as its own bar with Stop on another
 * day), and the day's entries. Another day shows "Back to today" above it.
 */
export function MonthDayPanel(props: {
  day: string;
  today: string;
  projectId: string;
  seed: ReturnType<typeof periodSeed>;
  drag: ReturnType<typeof useEntryDrag>;
  onStep: (delta: -1 | 1) => void;
  onBackToToday: () => void;
}) {
  const { day, today, drag } = props;
  return (
    <section aria-label={longDayLabel.format(fromISODate(day))} className="flex flex-col gap-3">
      {day !== today && (
        <Button type="button" variant="outline" className="h-11 self-start" onClick={props.onBackToToday}>
          <ChevronLeft />
          Back to today
        </Button>
      )}
      <DayEditorPanel
        key={day}
        date={day}
        projectFilter={props.projectId}
        onStep={props.onStep}
        addForm={(dayMinutes) => <DayLog date={day} today={today} options={{ dayMinutes, bare: true }} />}
        entryGrip={(entry) => <EntryGrip entry={entry} drag={drag} />}
        seed={props.seed}
      />
    </section>
  );
}
