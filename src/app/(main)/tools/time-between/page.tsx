import Link from "next/link";

import type { Metadata } from "next";

import { LogoMark } from "@/components/logo";

export const metadata: Metadata = {
  title: "Time between two times: hours and decimal hours | UseHourly",
  description: "The time from one clock time to another, as hours and minutes and as decimal hours. Free.",
  alternates: { canonical: "/tools/time-between" },
};

const DAY = 24 * 60;

/** Minutes after midnight for a time such as "17:30", or null when it is not a time of day. */
function minutesAfterMidnight(clock: string): number | null {
  const [hours, minutes] = clock.split(":");
  const hour = Number(hours);
  // Without a colon, `minutes` is undefined and becomes NaN, so the result is null.
  const minute = Number(minutes);
  const inDay = Number.isInteger(hour) && hour >= 0 && hour < 24;
  const inHour = Number.isInteger(minute) && minute >= 0 && minute < 60;
  return inDay && inHour ? hour * 60 + minute : null;
}

const hoursAndMinutes = (total: number) => `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;

type Search = { from?: string | string[]; to?: string | string[] };

const EXAMPLES = [
  { from: "9:00", to: "17:30" },
  { from: "22:00", to: "6:30" },
  { from: "8:15", to: "12:00" },
];

/** The two times with two-digit hours, so that "9:00" and "09:00" count as the same choice. */
const choiceOf = (from: string, to: string) => `${from.padStart(5, "0")} ${to.padStart(5, "0")}`;

/** Links that open the page with example times. The one for the times shown is marked as current. */
function Examples({ shown }: { shown: string }) {
  return (
    <ul aria-label="Examples" className="flex flex-wrap gap-x-6 gap-y-2">
      {EXAMPLES.map(({ from, to }) => (
        <li key={`${from} ${to}`}>
          <Link
            href={`/tools/time-between?from=${from}&to=${to}`}
            aria-current={choiceOf(from, to) === shown ? "page" : undefined}
            className="inline-block py-1 underline underline-offset-4 aria-[current=page]:font-semibold aria-[current=page]:no-underline"
          >
            {`${from} to ${to}`}
          </Link>
        </li>
      ))}
    </ul>
  );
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
  const start = minutesAfterMidnight(from);
  const end = minutesAfterMidnight(to);
  const between = start === null || end === null ? null : (end - start + DAY) % DAY;
  return (
    <div className="bg-background text-foreground min-h-dvh">
      <header className="mx-auto flex w-full max-w-3xl items-center px-6 py-5">
        <Link href="/" className="flex items-center gap-2 text-lg font-semibold">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
        <h1 className="text-3xl font-semibold tracking-tight">Time between two times</h1>
        <p className="text-muted-foreground">
          Put two clock times in the address to get the time between them, in hours and minutes and in decimal hours.
        </p>
        <Examples shown={choiceOf(from, to)} />
        {start === null || end === null || between === null ? (
          <p>Write each time as hours and minutes on a 24-hour clock, such as 9:00 or 17:30.</p>
        ) : (
          <p className="tabular-nums">
            {`From ${hoursAndMinutes(start)} to ${hoursAndMinutes(end)}: `}
            <strong>{`${hoursAndMinutes(between)}, or ${(between / 60).toFixed(2)} hours`}</strong>
          </p>
        )}
      </main>
    </div>
  );
}
