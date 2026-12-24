import Link from "next/link";

import type { Metadata } from "next";

import { LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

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

type Search = { from?: string; to?: string };

/** A labelled clock box holding `time`. The browser's clock box needs a two-digit hour ("09:00"). */
function TimeField({ name, label, time }: { name: keyof Search; label: string; time: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Input id={name} name={name} type="time" defaultValue={time.padStart(5, "0")} className="w-36" />
    </div>
  );
}

/** `?from=9:00&to=17:30` picks the two times. An end before the start is on the next day. */
export default async function TimeBetweenPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const from = search.from || "9:00";
  const to = search.to || "17:30";
  const start = minutesAfterMidnight(String(from));
  const end = minutesAfterMidnight(String(to));
  const between = start === null || end === null ? null : (end - start + DAY) % DAY;
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-3xl items-center px-6 py-5">
        <Link href="/" className="flex items-center gap-2 font-semibold text-lg">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
        <h1 className="font-semibold text-3xl tracking-tight">Time between two times</h1>
        <p className="text-muted-foreground">
          Enter two clock times to get the time between them, in hours and minutes and in decimal hours.
        </p>
        <form method="get" action="/tools/time-between" className="flex flex-wrap items-end gap-3">
          <TimeField name="from" label="From" time={from} />
          <TimeField name="to" label="To" time={to} />
          <Button type="submit" variant="primary" className="h-10 px-4 max-md:h-11">
            Calculate
          </Button>
        </form>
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
