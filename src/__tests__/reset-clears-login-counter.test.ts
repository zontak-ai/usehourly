import { describe, expect, it } from "vitest";

import { loginCheck } from "@/lib/login-throttle";

import { emailWorld, resetUser, tokenIn } from "./helpers/email-world";

/**
 * Strangers guess at a known address from many places until the per-address ceiling is reached. The owner
 * resets the password from the email link and starts clean; a bad link leaves the count alone.
 */

const OWNER = "jo@example.com";
const COUNTER = `login:email:${OWNER}`;

/** 100 tries for the owner's address, each from its own connection: exactly the ceiling. */
async function guessedAt() {
  const w = emailWorld([await resetUser("u1")]);
  for (let i = 0; i < 100; i++) await loginCheck(w.prisma as never, { email: OWNER, ip: `192.0.2.${i + 1}` });
  expect(w.rateLimits.get(COUNTER)?.count).toBe(100);
  return w;
}

describe("a password reset after many wrong guesses", () => {
  it("clears the per-address count, so the owner can sign in again", async () => {
    const w = await guessedAt();
    await w.caller().account.requestPasswordReset({ email: OWNER });
    await expect(
      w.caller().account.resetPassword({ token: tokenIn(w.outbox[0]), newPassword: "a-brand-new-password" }),
    ).resolves.toEqual({ ok: true });
    expect(w.rateLimits.get(COUNTER)?.count).toBeUndefined();
    expect(w.rateLimits.has(COUNTER)).toBe(false);
    expect(await loginCheck(w.prisma as never, { email: OWNER, ip: "198.51.100.9" })).toBe("ok");
  });

  it("keeps the count when the link is bad", async () => {
    const w = await guessedAt();
    await expect(
      w.caller().account.resetPassword({ token: "x".repeat(40), newPassword: "a-brand-new-password" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(w.rateLimits.get(COUNTER)?.count).toBe(100);
    expect(w.prisma.authUser.update).not.toHaveBeenCalled();
  });
});
