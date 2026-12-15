import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

import { rethrowIfD1Busy } from "@/lib/d1-busy";
import { describeWait, hitRateLimit } from "@/lib/rate-limit";

/**
 * How fast one account (or, before sign-in, one connection) may call /api/trpc. Reads (GET) and
 * writes (POST) have separate per-minute budgets, so a burst of page loads never uses up the
 * allowance for saving. Reads are generous because every page makes many of them. Every call in a
 * batch counts, so a batch of 20 costs 20 (counting a whole request once let a batch multiply the
 * limit by 20).
 */
export const WRITES_PER_USER = { limit: 240, windowSeconds: 60 };
export const WRITES_PER_ANON_IP = { limit: 60, windowSeconds: 60 };
export const READS_PER_USER = { limit: 1200, windowSeconds: 60 };
export const READS_PER_ANON_IP = { limit: 300, windowSeconds: 60 };

type Caller = { method: string; userId?: string | null; ip?: string | null; calls?: number };
type Window = { limit: number; windowSeconds: number };
type Budget = Window & { key: string; where: string };

const BUDGETS: Record<string, { prefix: string; perUser: Window; perIp: Window }> = {
  GET: { prefix: "read", perUser: READS_PER_USER, perIp: READS_PER_ANON_IP },
  POST: { prefix: "write", perUser: WRITES_PER_USER, perIp: WRITES_PER_ANON_IP },
};

/** The counter this call is charged to, or undefined when the method is not limited or the caller is unknown. */
function budgetFor(who: Caller): Budget | undefined {
  const budget = Object.hasOwn(BUDGETS, who.method) ? BUDGETS[who.method] : undefined;
  if (!budget) return undefined;
  const where = `${budget.prefix}_limit`;
  if (who.userId) return { key: `${budget.prefix}:user:${who.userId}`, ...budget.perUser, where };
  if (who.ip) return { key: `${budget.prefix}:ip:${who.ip}`, ...budget.perIp, where };
  return undefined;
}

/** Throws TOO_MANY_REQUESTS when this caller has sent too many reads or writes (calls) in the last minute. */
export async function enforceRequestLimits(prisma: Pick<PrismaClient, "rateLimit">, who: Caller): Promise<void> {
  const target = budgetFor(who);
  if (!target) return;
  const r = await hitRateLimit(
    prisma,
    target.key,
    target.limit,
    target.windowSeconds,
    undefined,
    Math.max(1, who.calls ?? 1),
  ).catch((err: unknown) => rethrowIfD1Busy(err, target.where));
  if (!r.allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `You're going a little fast. Please try again in ${describeWait(r.retryAfterSeconds)}.`,
    });
  }
}
