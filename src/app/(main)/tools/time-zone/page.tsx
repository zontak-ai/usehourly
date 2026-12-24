import Link from "next/link";

import type { Metadata } from "next";

import { LogoMark } from "@/components/logo";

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

/** `?zone=Europe/Warsaw` picks the time zone; without it the page shows UTC. */
export default async function TimeZonePage({ searchParams }: { searchParams: Promise<{ zone?: string | string[] }> }) {
  const { zone: chosen } = await searchParams;
  const zone = String(chosen || "UTC");
  const { time, name, offset } = readZone(zone, new Date());
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-3xl items-center px-6 py-5">
        <Link href="/" className="flex items-center gap-2 font-semibold text-lg">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
        <h1 className="font-semibold text-3xl tracking-tight">Time in another time zone</h1>
        <p className="text-muted-foreground">
          See the time in another zone and how far it is from UTC, before you write to a client abroad.
        </p>
        <dl className="space-y-3 tabular-nums">
          <div>
            <dt className="text-muted-foreground">Time zone</dt>
            <dd className="font-medium">{`${zone} (${name})`}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Time there now</dt>
            <dd className="font-medium">{time}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Offset from UTC</dt>
            <dd className="font-medium">{offset}</dd>
          </div>
        </dl>
      </main>
    </div>
  );
}
