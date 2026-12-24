import Link from "next/link";

import type { Metadata } from "next";

import { LogoMark } from "@/components/logo";
import { isValidTimeZone } from "@/lib/reminder";

export const metadata: Metadata = {
  title: "Time in another time zone and its UTC offset | UseHourly",
  description: "The time now in a time zone and its offset from UTC, for work with clients abroad. Free.",
  alternates: { canonical: "/tools/time-zone" },
};

/** The clock, the everyday name and the UTC offset of a time zone at one moment. */
function readZone(timeZone: string, moment: Date) {
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const namePart = (timeZoneName: "long" | "longOffset") =>
    new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName })
      .formatToParts(moment)
      .find((part) => part.type === "timeZoneName")?.value ?? "";
  // The offset reads "GMT+05:30", or plain "GMT" when there is none.
  const offset = namePart("longOffset").replace("GMT", "") || "+00:00";
  return { time: clock.format(moment), name: namePart("long"), offset };
}

/** `?zone=Europe/Warsaw` picks the time zone; without it the page shows UTC. An unknown zone shows a message. */
export default async function TimeZonePage({ searchParams }: { searchParams: Promise<{ zone?: string | string[] }> }) {
  const { zone: chosen } = await searchParams;
  const zone = String(chosen || "UTC");
  const reading = isValidTimeZone(zone) ? readZone(zone, new Date()) : null;
  return (
    <div className="bg-background text-foreground min-h-dvh">
      <header className="mx-auto flex w-full max-w-3xl items-center px-6 py-5">
        <Link href="/" className="flex items-center gap-2 text-lg font-semibold">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
        <h1 className="text-3xl font-semibold tracking-tight">Time in another time zone</h1>
        <p className="text-muted-foreground">
          See the time in another zone and how far it is from UTC, before you write to a client abroad.
        </p>
        {reading ? (
          <dl className="space-y-3 tabular-nums">
            <div>
              <dt className="text-muted-foreground">Time zone</dt>
              <dd className="font-medium">{`${zone} (${reading.name})`}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Time there now</dt>
              <dd className="font-medium">{reading.time}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Offset from UTC</dt>
              <dd className="font-medium">{reading.offset}</dd>
            </div>
          </dl>
        ) : (
          <p>The zone in the address is not a known time zone. Use a name such as Europe/Warsaw or Asia/Kolkata.</p>
        )}
      </main>
    </div>
  );
}
