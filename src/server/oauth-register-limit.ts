import type { PrismaClient } from "@prisma/client";

import { hitRateLimit, OAUTH_REGISTER_PER_48, OAUTH_REGISTER_PER_IP } from "@/lib/rate-limit";

/** Who is registering: the client address, and its IPv6 /48 key (null for IPv4 or unknown). */
export type RegisterCaller = { ip: string | null; network48?: string | null };

/**
 * Counts one registration attempt and says whether it is refused.
 * The /48 is counted only after the /64 (or IPv4) limit let the attempt through,
 * so refused attempts do not use up the shared /48 budget.
 */
export async function registrationRefused(prisma: Pick<PrismaClient, "rateLimit">, caller: RegisterCaller) {
  if (caller.ip) {
    const { limit, windowSeconds } = OAUTH_REGISTER_PER_IP;
    if (!(await hitRateLimit(prisma, `oauth-register:${caller.ip}`, limit, windowSeconds)).allowed) return true;
  }
  if (caller.network48) {
    const { limit, windowSeconds } = OAUTH_REGISTER_PER_48;
    if (!(await hitRateLimit(prisma, `oauth-register48:${caller.network48}`, limit, windowSeconds)).allowed)
      return true;
  }
  return false;
}
