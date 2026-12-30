import type { Metadata } from "next";

import { TimeBetween } from "@/components/time-between";
import { minutesAfterMidnight, timeFieldValue } from "@/lib/time-of-day";

export const metadata: Metadata = {
  title: "Time between two times: hours and decimal hours | UseHourly",
  description: "The time from one clock time to another, as hours and minutes and as decimal hours. Free.",
  alternates: { canonical: "/tools/time-between" },
};

type Search = { from?: string | string[]; to?: string | string[] };

/** The address value as a time field takes it, or "" when it is not a time of day. */
function fieldValue(clock: string): string {
  const minutes = minutesAfterMidnight(clock);
  return minutes === null ? "" : timeFieldValue(minutes);
}

/**
 * `?from=9:00&to=17:30` picks the two times. An end before the start is on the next day.
 * A time given twice (`?from=9:00&from=10:00`) is not a time of day, so the page asks for the times again.
 */
export default async function TimeBetweenPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  // Next.js passes a repeated key as an array; as a string it holds a comma, which no time of day does.
  const from = String(search.from || "9:00");
  const to = String(search.to || "17:30");
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Time between two times</h1>
      <p className="text-muted-foreground">
        Type a start and an end to get the time between them, in hours and minutes and in decimal hours.
      </p>
      {/* The key draws the fields afresh when Back or Forward changes the address. */}
      <TimeBetween key={`${from} ${to}`} from={fieldValue(from)} to={fieldValue(to)} />
    </>
  );
}
