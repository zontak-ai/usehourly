import type { PrismaClient } from "@prisma/client";

import { clearRateLimit, hitRateLimit, LOGIN_PER_EMAIL, LOGIN_PER_EMAIL_AND_IP, LOGIN_PER_IP } from "@/lib/rate-limit";
import { swarmPass } from "@/lib/swarm";
import { turnstileEnabled, verifyTurnstile } from "@/lib/turnstile";

type Db = Pick<PrismaClient, "rateLimit">;
type LoginAttempt = {
  email: string;
  ip: string | null;
  /** The caller's full address, for Turnstile; `ip` is the limit key (the /48 for IPv6), not a real address. */
  address?: string | null;
  headers?: Headers | null;
  captchaToken?: string;
};
type LoginVerdict = "ok" | "refused" | "captcha";

const pairKey = (email: string, ip: string | null) => `login:pair:${email}|${ip ?? "?"}`;
const emailKey = (email: string) => `login:email:${email}`;

/** Past the per-address ceiling only a passed robot check goes on; while the check is dormant nothing does. */
async function pastEmailCeiling(token: string | undefined, address: string | null | undefined): Promise<LoginVerdict> {
  if (!turnstileEnabled()) return "refused";
  return (await verifyTurnstile(token, address)) ? "ok" : "captcha";
}

/**
 * May this sign-in attempt go on to the password check? Returns "ok", "refused" or "captcha" (a Turnstile
 * token is missing or failed). Guessing is throttled from three sides, and no answer depends on whether
 * the account exists:
 *  - per connection: one source cannot try many accounts;
 *  - per address from one connection: one source cannot hammer one account;
 *  - per address overall, a much higher ceiling: past it an attempt needs a passed Turnstile check, so
 *    spread-out guessing is slowed without locking the real owner out. With Turnstile off it is refused.
 * The swarm pass (staging only, stress-test accounts only, lib/swarm.ts) skips the throttle; the password check
 * still runs.
 */
export async function loginCheck(prisma: Db, attempt: LoginAttempt): Promise<LoginVerdict> {
  const { email, ip, address, headers, captchaToken } = attempt;
  if (await swarmPass(headers, email)) return "ok";
  if (ip) {
    const byIp = await hitRateLimit(prisma, `login:ip:${ip}`, LOGIN_PER_IP.limit, LOGIN_PER_IP.windowSeconds);
    if (!byIp.allowed) return "refused";
  }
  const byPair = await hitRateLimit(
    prisma,
    pairKey(email, ip),
    LOGIN_PER_EMAIL_AND_IP.limit,
    LOGIN_PER_EMAIL_AND_IP.windowSeconds,
  );
  if (!byPair.allowed) return "refused";
  const byEmail = await hitRateLimit(prisma, emailKey(email), LOGIN_PER_EMAIL.limit, LOGIN_PER_EMAIL.windowSeconds);
  return byEmail.allowed ? "ok" : pastEmailCeiling(captchaToken, address);
}

/** True only when loginCheck, given no Turnstile token, answers "ok". */
export async function loginAllowed(
  prisma: Db,
  email: string,
  ip: string | null,
  headers?: Headers | null,
): Promise<boolean> {
  return (await loginCheck(prisma, { email, ip, headers })) === "ok";
}

/** Forget the all-connections count for this address; the per-connection counts stay. */
export async function clearEmailLoginCounter(prisma: Db, email: string): Promise<void> {
  await clearRateLimit(prisma, emailKey(email));
}

/** A correct password: forget the counters for this address. */
export async function loginSucceeded(prisma: Db, email: string, ip: string | null): Promise<void> {
  await clearEmailLoginCounter(prisma, email);
  await clearRateLimit(prisma, pairKey(email, ip));
}
