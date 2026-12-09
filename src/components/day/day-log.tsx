"use client";

import { type ReactNode, useState } from "react";

import { type TimerContext, TimerControls, TimerStartLine, useTodayTimer } from "@/components/timer-control";
import { TimerPanel } from "@/components/timer-panel";
import { useOnline } from "@/lib/use-offline";

import { QuickAdd } from "./quick-add";

/** What the Log time form shows: the day's logged minutes, an optional welcome line, and the bare (no card) look. */
export type DayLogOptions = { dayMinutes: number; welcome?: ReactNode; bare?: boolean };

/**
 * The Log time form for one day, with its timer. On another day a running timer shows as its own bar with Stop above
 * the form; on today the timer runs inside the form. Returns a fragment, so the parent's column keeps its gap.
 */
export function DayLog({ date, today, options }: { date: string; today: string | null; options: DayLogOptions }) {
  // What the timer would start for: the project and description picked in the add form.
  const [timerContext, setTimerContext] = useState<TimerContext>({
    projectId: "",
    projectName: "",
    note: "",
    typedMinutes: null,
  });
  const todayTimer = useTodayTimer({ ...timerContext, date });
  const online = useOnline();
  const isToday = date === today;
  return (
    <>
      {isToday ? null : <TimerPanel />}
      <QuickAdd
        date={date}
        showDate={false}
        dayMinutes={options.dayMinutes}
        welcome={options.welcome}
        bare={options.bare}
        onTimerContext={setTimerContext}
        // One project picker: the timer runs inside the Log time card, on today only.
        timerTop={isToday ? <TimerControls timer={todayTimer} /> : null}
        timerFoot={isToday ? <TimerStartLine timer={todayTimer} online={online} /> : null}
      />
    </>
  );
}
