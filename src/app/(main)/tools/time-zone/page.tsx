import type { Metadata } from "next";

import { TimeZoneConverter } from "@/components/time-zone-converter";
import { isValidTimeZone } from "@/lib/time-zone";

export const metadata: Metadata = {
  title: "Time in another time zone and its UTC offset | UseHourly",
  description: "A time in one time zone as the time in another, with its offset from UTC. Free.",
  alternates: { canonical: "/tools/time-zone" },
};

/** `?zone=Europe/Warsaw` picks the "to" zone; without it that is UTC. An unknown zone shows a message and no result. */
export default async function TimeZonePage({ searchParams }: { searchParams: Promise<{ zone?: string | string[] }> }) {
  const { zone: chosen } = await searchParams;
  const zone = String(chosen || "UTC");
  const isKnown = isValidTimeZone(zone);
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Time in another time zone</h1>
      <p className="text-muted-foreground">Pick a time, a date and two zones to see what time it is there.</p>
      {!isKnown && (
        <p>The zone in the address is not a known time zone. Use a name such as Europe/Warsaw or Asia/Kolkata.</p>
      )}
      <TimeZoneConverter initialTo={isKnown ? zone : ""} openedAt={Date.now()} />
    </>
  );
}
