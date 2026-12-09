"use client";

import type { ReactNode } from "react";

/**
 * How Today is arranged: the day card across the top, then one column: the Log time slot (the form with today's
 * timer, or on another day the running timer's bar and the form), the calendar, the day's entries.
 */
export function TodayLayout({
  pills,
  form,
  calendarTop,
  entries,
  calendarBottom,
}: {
  pills: ReactNode;
  form: ReactNode;
  calendarTop: ReactNode;
  entries: ReactNode;
  calendarBottom: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {pills}
      {form}
      {calendarTop}
      {entries}
      {calendarBottom}
    </div>
  );
}
