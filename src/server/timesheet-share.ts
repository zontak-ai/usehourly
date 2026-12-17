import type { PrismaClient } from "@prisma/client";

import { hashToken } from "@/lib/email-token";
import { shareBillFrom } from "@/lib/timesheet-share";

import { unbilledTime } from "./unbilled-time";

/** The share a link points at, whatever state it is in, or null if no such link exists. The token is only ever hashed. */
export async function findShareByToken(prisma: Pick<PrismaClient, "timesheetShare">, token: string) {
  if (token.length < 20 || token.length > 100) return null;
  return prisma.timesheetShare.findUnique({ where: { token_hash: await hashToken(token) } });
}

/**
 * The bill a shared timesheet freezes for one client and range, by the same rules as `invoice.unbilledTime`, so the
 * link and the later invoice agree to the cent. With a projectId it keeps only that project's line, and the totals
 * are the sums of the kept lines. Returns the bill without project ids. Only reads.
 * Throws NOT_FOUND for a client the caller does not own.
 */
export async function shareBill(
  db: PrismaClient,
  userId: string,
  opts: { clientId: string; from: string; to: string; projectId?: string },
) {
  const unbilled = await unbilledTime(db, userId, { clientId: opts.clientId, from: opts.from, to: opts.to });
  if (!opts.projectId) return shareBillFrom(unbilled);
  const lines = unbilled.lines.filter((line) => line.projectId === opts.projectId);
  return shareBillFrom({
    currency: unbilled.currency,
    lines,
    totalMinutes: lines.reduce((sum, line) => sum + line.minutes, 0),
    totalCents: lines.reduce((sum, line) => sum + line.amountCents, 0),
  });
}
