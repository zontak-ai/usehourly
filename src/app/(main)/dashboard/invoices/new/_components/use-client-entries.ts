"use client";

import { trpc } from "@/lib/trpc";

/**
 * The chosen client's entries for the period, asked for only once the period has settled. Before, the builder fetched
 * every client's entries for this month and then again for up to a year (megabytes on a busy account). It still reads
 * "loading" while the client or the period is being worked out, so the preview never flashes "no time".
 */
export function useClientEntries(o: {
  from: string;
  to: string;
  clientId: string;
  validRange: boolean;
  periodSettled: boolean;
  unbilledPending: boolean;
}) {
  const entries = trpc.entry.list.useQuery(
    { from: o.from, to: o.to, clientId: o.clientId },
    { enabled: o.validRange && !!o.clientId && o.periodSettled },
  );
  const entriesLoading =
    entries.isLoading || (o.validRange && !!o.clientId && !o.periodSettled) || (!o.clientId && o.unbilledPending);
  return { entries, entriesLoading };
}
