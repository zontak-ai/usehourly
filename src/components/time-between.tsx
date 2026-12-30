"use client";

import { useState } from "react";

import Link from "next/link";

import { Input } from "@/components/ui/input";
import { formatDecimalHours, formatDuration } from "@/lib/duration";
import { minutesAfterMidnight, minutesBetween } from "@/lib/time-of-day";

const EXAMPLES = [
  { from: "9:00", to: "17:30" },
  { from: "22:00", to: "6:30" },
  { from: "8:15", to: "12:00" },
];

/** The two times with two-digit hours, so that "9:00" and "09:00" count as the same choice. */
const choiceOf = (from: string, to: string) => `${from.padStart(5, "0")} ${to.padStart(5, "0")}`;

function TimeField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type="time"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 text-base md:text-base"
      />
    </div>
  );
}

function Result({ start, end }: { start: number | null; end: number | null }) {
  if (start === null || end === null) return <p>Write each time as hours and minutes, such as 9:00.</p>;
  const between = minutesBetween(start, end);
  return (
    <>
      <p className="tabular-nums">
        {`From ${formatDuration(start)} to ${formatDuration(end)}: `}
        <strong>{`${formatDuration(between)}, or ${formatDecimalHours(between)} hours`}</strong>
      </p>
      {end < start && <p className="text-muted-foreground text-sm">The end is on the next day.</p>}
    </>
  );
}

/** Two time fields and the time between them. `from` and `to` are the first values: "HH:MM", or "" for none. */
export function TimeBetween({ from, to }: { from: string; to: string }) {
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);

  /** Also for the link of the address already open, which does not draw the component afresh. */
  function show(example: { from: string; to: string }) {
    setStart(example.from.padStart(5, "0"));
    setEnd(example.to.padStart(5, "0"));
  }

  return (
    <div className="bg-card space-y-4 rounded-xl border p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <TimeField id="tb-start" label="Start" value={start} onChange={setStart} />
        <TimeField id="tb-end" label="End" value={end} onChange={setEnd} />
      </div>
      <div className="space-y-1" aria-live="polite">
        <Result start={minutesAfterMidnight(start)} end={minutesAfterMidnight(end)} />
      </div>
      <ul aria-label="Examples" className="flex flex-wrap gap-x-6 gap-y-2">
        {EXAMPLES.map((example) => (
          <li key={`${example.from} ${example.to}`}>
            <Link
              href={`/tools/time-between?from=${example.from}&to=${example.to}`}
              onClick={() => show(example)}
              aria-current={choiceOf(example.from, example.to) === choiceOf(start, end) ? "page" : undefined}
              className="inline-block py-1 underline underline-offset-4 aria-[current=page]:font-semibold aria-[current=page]:no-underline"
            >
              {`${example.from} to ${example.to}`}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
