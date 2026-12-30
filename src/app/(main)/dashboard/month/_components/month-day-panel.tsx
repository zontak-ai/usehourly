"use client";

import { useEffect, useState } from "react";

import { ChevronLeft } from "lucide-react";

import { CalendarSuggestions } from "@/components/calendar-suggestions";
import { DayLog } from "@/components/day/day-log";
import { FirstClientLine } from "@/components/day/first-client-line";
import { type FirstClient, FirstRun } from "@/components/day/first-run";
import { MissedDays } from "@/components/day/missed-days";
import { DayEditorPanel, type periodSeed } from "@/components/day-editor";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fromISODate } from "@/lib/dates";
import { feature } from "@/lib/features";
import { trpc } from "@/lib/trpc";

import { EntryGrip } from "./entry-grip";
import type { useEntryDrag } from "./use-entry-drag";

const longDayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/**
 * Month's day panel: the day the grid has open (today unless another day was picked). It holds what the Today page
 * held (issue 676): the Log time form, open at once, with the timer (inside the form on today, as its own bar with Stop
 * on another day), the day's entries, the nudge about missed days, and the
 * connected calendar's meetings. A new account with no project yet sees the first-client question here instead. Another day
 * shows "Back to today" above it. On a phone (`formFirst`) the form stands above the entries.
 */
export function MonthDayPanel(props: {
  day: string;
  today: string;
  projectId: string;
  seed: ReturnType<typeof periodSeed>;
  /** Recent weekdays with no time (Today's rule), for the nudge. */
  missed: string[];
  drag: ReturnType<typeof useEntryDrag>;
  onStep: (delta: -1 | 1) => void;
  onPick: (day: string) => void;
  formFirst: boolean;
}) {
  const { day, today, drag, seed } = props;
  const clients = trpc.clients.list.useQuery();
  // The one-time "… is your first client" line ends for good with the first entry logged (or "Got it").
  const [firstClient, setFirstClient] = useState<FirstClient | null>(null);
  const loggedAny = (seed?.entries.length ?? 0) > 0;
  useEffect(() => {
    if (loggedAny) setFirstClient(null);
  }, [loggedAny]);
  const welcome = loggedAny ? null : firstClient;
  const dayEntries = seed?.entries.filter((e) => e.date === day) ?? [];
  const hasProjects = (clients.data ?? []).some((c) => c.projects.length > 0);
  const label = longDayLabel.format(fromISODate(day));

  if (clients.isLoading) return <Skeleton className="h-48 w-full" />;
  if (!hasProjects) {
    return (
      <section aria-label={label}>
        <FirstRun onSaved={setFirstClient} />
      </section>
    );
  }
  return (
    // In the bento grid the panel may be stretched to meet the left column: its last card takes the extra height.
    <section aria-label={label} className="flex flex-col gap-3 [&>*:last-child]:flex-1">
      {day !== today && (
        <Button type="button" variant="outline" className="h-11 self-start" onClick={() => props.onPick(today)}>
          <ChevronLeft />
          Back to today
        </Button>
      )}
      {/* The days with no time; hidden when there is nothing to say. */}
      <div className="flex flex-col gap-2 empty:hidden">
        {props.missed.some((d) => d !== day) && (
          <MissedDays days={props.missed} date={day} today={today} onPick={props.onPick} />
        )}
      </div>
      <DayEditorPanel
        key={day}
        date={day}
        projectFilter={props.projectId}
        onStep={props.onStep}
        formFirst={props.formFirst}
        addForm={(dayMinutes) => (
          <DayLog
            date={day}
            today={today}
            options={{
              dayMinutes,
              bare: true,
              welcome: welcome && <FirstClientLine made={welcome} onDismiss={() => setFirstClient(null)} />,
            }}
          />
        )}
        entryGrip={(entry) => <EntryGrip entry={entry} drag={drag} />}
        seed={seed}
      />
      {feature("calendar") && clients.data && (
        <CalendarSuggestions date={day} entries={dayEntries} clients={clients.data} />
      )}
    </section>
  );
}
