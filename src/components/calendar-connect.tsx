"use client";

import { useEffect, useRef, useState } from "react";

import Link from "next/link";

import { useCalendarReads } from "@/components/calendar-reads";
import { Button } from "@/components/ui/button";
import { preloadGoogleIdentity } from "@/lib/google-identity";

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

/**
 * Account > Your data: the ways to connect a calendar (Google, a file, a private address), or, once one is connected,
 * which one it is and how to remove it. Month shows the meetings.
 */
export function CalendarConnect() {
  const { cal, googleClientId, connect, connectGoogle, pick } = useCalendarReads();
  const file = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState(false);
  const [address, setAddress] = useState("");

  // Google's popup must open straight from the tap, so its script is fetched as soon as the card is shown.
  useEffect(() => {
    if (googleClientId) preloadGoogleIdentity();
  }, [googleClientId]);

  // Kept out of the accessibility tree: the visible "Add a calendar file" button opens it.
  const input = (
    <input
      ref={file}
      type="file"
      accept=".ics,text/calendar"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={pick}
    />
  );

  if (cal.calendar) {
    return (
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-foreground/75 text-sm">
          {cal.calendar.name}, read {day.format(cal.calendar.importedAt)}. Its meetings show under each day on{" "}
          <Link href="/dashboard/month" className="underline">
            Month
          </Link>
          .
        </p>
        <Button type="button" variant="outline" className="h-11 sm:shrink-0" onClick={cal.remove}>
          {cal.google ? "Disconnect" : "Remove calendar"}
        </Button>
      </div>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!(await connect(address))) return;
    setAddress("");
    setTyping(false);
  }

  return (
    <div className="flex flex-col gap-3">
      {input}
      <ul className={`grid gap-3 ${googleClientId ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {googleClientId && (
          <Way title="Google Calendar" hint="Read-only. UseHourly's servers never see it.">
            <Button type="button" variant="outline" className="h-11 w-full" disabled={cal.busy} onClick={connectGoogle}>
              {cal.busy ? "Connecting…" : "Connect Google Calendar"}
            </Button>
          </Way>
        )}
        <Way title="Calendar file" hint="From Google, Apple or Outlook (.ics).">
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full"
            disabled={cal.busy}
            onClick={() => file.current?.click()}
          >
            {cal.busy ? "Reading…" : "Add a calendar file"}
          </Button>
        </Way>
        <Way title="Private address" hint="A secret iCal link; refreshes by itself.">
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full"
            aria-expanded={typing}
            onClick={() => setTyping(!typing)}
          >
            Use a private address
          </Button>
        </Way>
      </ul>
      {typing && (
        <form method="post" onSubmit={submit} className="flex flex-col gap-2 border-t pt-3">
          <label htmlFor="calendar-address" className="font-medium text-sm">
            Private calendar address
          </label>
          <p className="text-muted-foreground text-xs">
            Google: Settings, your calendar, <strong>Integrate calendar</strong>,{" "}
            <strong>Secret address in iCal format</strong>. Outlook and iCloud work too. It stays in this browser.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="calendar-address"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="https://calendar.google.com/calendar/ical/…"
              className="h-11 min-w-0 flex-1 rounded-lg border bg-card px-3 text-sm"
            />
            <Button type="submit" size="sm" variant="outline" className="h-11" disabled={cal.busy || !address.trim()}>
              {cal.busy ? "Connecting…" : "Connect"}
            </Button>
            <Button type="button" size="sm" variant="cancel" className="h-11" onClick={() => setTyping(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** One way to connect a calendar: its own column with a title, one line of help and its button. */
function Way({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3 ring-1 ring-foreground/10">
      <div>
        <p className="font-medium text-sm">{title}</p>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </div>
      <div className="mt-auto [&>button]:h-auto [&>button]:min-h-10 [&>button]:whitespace-normal">{children}</div>
    </li>
  );
}
