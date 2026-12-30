"use client";

import { type ReactNode, useEffect, useState } from "react";

import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { isRealDate } from "@/lib/dates";
import { minutesAfterMidnight, timeFieldValue } from "@/lib/time-of-day";
import { isValidTimeZone, localParts, momentIn, readZone } from "@/lib/time-zone";

/** A half-typed year such as 0202 gets a message, not a time worked out for the year 202. */
const FIRST_DATE = "2000-01-01";
const LAST_DATE = "2099-12-31";

/** The values the date and time fields take for `moment` in `timeZone`. */
function fieldsAt(moment: Date, timeZone: string): { date: string; time: string } {
  const { date, hour, minute } = localParts(moment, timeZone);
  return { date, time: timeFieldValue(hour * 60 + minute) };
}

/** The browser's own zone, or UTC when the browser names none that `Intl` accepts. */
function browserZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isValidTimeZone(zone) ? zone : "UTC";
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

type Conversion = { date: string; time: string; from: string; to: string };

/** The chosen time as the clocks of the "to" zone show it, or why there is none. */
function Result({ date, time, from, to }: Conversion) {
  if (!to) return <p>Choose a zone under "To zone" to see the time there.</p>;
  const isDateUsable = isRealDate(date) && date >= FIRST_DATE && date <= LAST_DATE;
  if (!isDateUsable || minutesAfterMidnight(time) === null) {
    return <p>Pick a time, and a date from 2000 to 2099.</p>;
  }
  const chosen = momentIn({ date, time, timeZone: from });
  if (!chosen) return <p>{`The clocks skip this time there (${from}). Pick another time.`}</p>;
  const reading = readZone(to, chosen.moment);
  // The server's `Intl` may name a zone or write a date in other words than the browser's, so React is told to expect
  // a difference in these three.
  return (
    <>
      {chosen.isRepeated && (
        <p className="text-muted-foreground text-sm">
          {`This time comes twice in ${from}, as the clocks go back. The first one is used.`}
        </p>
      )}
      <dl className="space-y-3 tabular-nums">
        <div>
          <dt className="text-muted-foreground">Time zone</dt>
          <dd className="font-medium [overflow-wrap:anywhere]" suppressHydrationWarning>
            {`${to} (${reading.name})`}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Time there</dt>
          <dd className="font-medium" suppressHydrationWarning>
            {reading.time}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Offset from UTC</dt>
          <dd className="font-medium" suppressHydrationWarning>
            {reading.offset}
          </dd>
        </div>
      </dl>
    </>
  );
}

/**
 * A time and a date in one zone, shown as the time in another. `initialTo` is the zone from the address, or "" for none.
 * The server cannot know the browser's zone, so the first drawing is `openedAt` in UTC; the browser then puts in its own
 * zone and its present date and time.
 */
export function TimeZoneConverter({ initialTo, openedAt }: { initialTo: string; openedAt: number }) {
  const [from, setFrom] = useState("UTC");
  const [to, setTo] = useState(initialTo);
  const [date, setDate] = useState(() => fieldsAt(new Date(openedAt), "UTC").date);
  const [time, setTime] = useState(() => fieldsAt(new Date(openedAt), "UTC").time);
  // The server's list of zones can differ from the browser's, so only the browser loads it.
  const [zones, setZones] = useState<string[]>([]);

  useEffect(() => {
    const own = browserZone();
    const now = fieldsAt(new Date(), own);
    setFrom(own);
    setDate(now.date);
    setTime(now.time);
    setZones(Intl.supportedValuesOf("timeZone"));
  }, []);

  const others = new Set([initialTo, from, to, ...zones].filter((zone) => zone && zone !== "UTC"));
  const options = ["UTC", ...[...others].sort()].map((zone) => (
    <option key={zone} value={zone}>
      {zone}
    </option>
  ));

  return (
    <div className="bg-card space-y-4 rounded-xl border p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="tz-time" label="Time">
          <Input
            id="tz-time"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="h-11 text-base md:text-base"
          />
        </Field>
        <Field id="tz-date" label="Date">
          <Input
            id="tz-date"
            type="date"
            min={FIRST_DATE}
            max={LAST_DATE}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-11 text-base md:text-base"
          />
        </Field>
        <Field id="tz-from" label="From zone">
          <NativeSelect id="tz-from" value={from} onChange={(e) => setFrom(e.target.value)}>
            {options}
          </NativeSelect>
        </Field>
        <Field id="tz-to" label="To zone">
          <NativeSelect id="tz-to" value={to} onChange={(e) => setTo(e.target.value)}>
            {!to && <option value="">Choose a zone</option>}
            {options}
          </NativeSelect>
        </Field>
      </div>
      <div className="space-y-3" aria-live="polite">
        <Result date={date} time={time} from={from} to={to} />
      </div>
    </div>
  );
}
