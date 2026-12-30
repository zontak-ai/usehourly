import { isRealDate, MAX_QUERY_DAYS, spanDays } from "@/lib/dates";
import { invoicePeriodStart, type Unbilled } from "@/lib/unbilled";

/**
 * The client the builder opens on: the one asked for in the address (`?client=`) when it exists, else the client with
 * the most unbilled money, else the first client.
 */
export function defaultClientId(clients: { id: string }[], unbilled: Unbilled[], wanted: string | null): string {
  if (wanted && clients.some((c) => c.id === wanted)) return wanted;
  let best = clients[0]?.id ?? "";
  let most = 0;
  for (const u of unbilled) {
    if (u.cents > most && clients.some((c) => c.id === u.clientId)) {
      best = u.clientId;
      most = u.cents;
    }
  }
  return best;
}

/**
 * The start of a client's period: the one already reviewed for that client, else its oldest unbilled day ("since the
 * last invoice"); "" before the browser's date is known. The reviewed one is kept because stopping a timer reloads the
 * unbilled figures while the page is open, which would move the start date.
 */
export function defaultPeriodStart(o: {
  today: string | null;
  clientId: string;
  unbilled: Unbilled[] | undefined;
  reviewed: { clientId: string; from: string } | undefined;
}): string {
  if (o.reviewed?.clientId === o.clientId) return o.reviewed.from;
  return o.today ? invoicePeriodStart(o.today, o.unbilled?.find((u) => u.clientId === o.clientId)?.from) : "";
}

/** `?from=&to=` as a period an invoice may cover (real dates, in order, at most a year), else null. */
export function periodFromParams(from: string | null, to: string | null): { from: string; to: string } | null {
  if (!from || !to || !isRealDate(from) || !isRealDate(to) || from > to) return null;
  return spanDays(from, to) <= MAX_QUERY_DAYS ? { from, to } : null;
}
