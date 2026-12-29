import type { PrismaClient } from "@prisma/client";
import { CredentialsSignin } from "next-auth";
import { z } from "zod";

import { clientAddressFrom, clientBucketFrom } from "@/lib/client-ip";
import { emailField, normalizeEmail } from "@/lib/email";
import { loginCheck, loginSucceeded } from "@/lib/login-throttle";
import { passwordMatches } from "@/lib/password";

type Db = Pick<PrismaClient, "rateLimit" | "authUser">;

const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1).max(200),
  captcha: z.string().max(4096).optional(),
});

// Auth.js passes a custom `code` to the browser only from a CredentialsSignin subclass.
class CaptchaRequired extends CredentialsSignin {
  override code = "captcha";
}

/** The account when the password is right, else null. */
async function accountFor(prisma: Db, email: string, password: string) {
  const user = await prisma.authUser.findUnique({ where: { email } });
  if (!user || !(await passwordMatches(password, user.password_hash))) {
    if (!user) await passwordMatches(password, null); // same cost as a wrong password
    return null;
  }
  return user;
}

/**
 * Email and password sign-in. Returns the session user, or null for bad input, a wrong password or a
 * throttled attempt. Throws CredentialsSignin with code "captcha" when a Turnstile token is missing or failed.
 */
export async function passwordSignIn(
  prisma: Db,
  credentials: Partial<Record<string, unknown>> | undefined,
  headers?: Headers | null,
): Promise<{ id: string; name: string | null; email: string; tv: number } | null> {
  const parsed = loginSchema.safeParse(credentials);
  if (!parsed.success) return null;
  const email = normalizeEmail(parsed.data.email);
  const ip = clientBucketFrom(headers);

  // Throttle guessing (see lib/login-throttle.ts); a refused attempt looks like a wrong password.
  const captchaToken = parsed.data.captcha || undefined;
  const verdict = await loginCheck(prisma, { email, ip, address: clientAddressFrom(headers), headers, captchaToken });
  if (verdict === "captcha") throw new CaptchaRequired();
  if (verdict === "refused") return null;

  const user = await accountFor(prisma, email, parsed.data.password);
  if (!user) return null;
  await loginSucceeded(prisma, email, ip);
  return { id: user.id, name: user.name, email: user.email, tv: user.token_version };
}
