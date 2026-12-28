import { cookies } from "next/headers";

import type { NextAuthConfig } from "next-auth";

import { authLogger } from "@/lib/auth-logger";
import { logError } from "@/lib/log";

const DAY_SECONDS = 24 * 60 * 60;
/** How long a session cookie lasts after its last renewal (the Auth.js default). */
const SESSION_MAX_AGE_SECONDS = 30 * DAY_SECONDS;
/** The mark that a sign-out leaves in the browser: the time, in milliseconds, at or before which a sign-in is ended. */
const SIGN_OUT_MARK_COOKIE = "signed_out_at";
/** Longer than a session, so the mark outlives every session cookie that it ends. */
const SIGN_OUT_MARK_MAX_AGE_SECONDS = SESSION_MAX_AGE_SECONDS + DAY_SECONDS;

/**
 * This browser's sign-out mark, or null without one. An unreadable mark is logged and counts as a sign-out at the
 * current time: it ends the earlier sessions, and it does not keep the person from signing in again.
 */
async function readSignOutMark(): Promise<{ time: number; isReadable: boolean } | null> {
  const value = (await cookies()).get(SIGN_OUT_MARK_COOKIE)?.value;
  if (value === undefined) return null;
  const time = Number(value);
  if (/^\d+$/.test(value) && Number.isSafeInteger(time)) return { time, isReadable: true };
  logError(
    "sign_out_mark_unreadable",
    new Error(`The ${SIGN_OUT_MARK_COOKIE} cookie is not a time in whole milliseconds; it counts as a sign-out now.`),
  );
  return { time: Date.now(), isReadable: false };
}

async function writeSignOutMark(time: number): Promise<void> {
  (await cookies()).set(SIGN_OUT_MARK_COOKIE, String(time), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    // Auth.js reads the same variable to choose secure cookies of its own.
    secure: process.env.AUTH_URL?.startsWith("https:") === true,
    maxAge: SIGN_OUT_MARK_MAX_AGE_SECONDS,
  });
}

/** When the token's sign-in happened; 0 for a token made before sign-ins had a time. */
function signInTimeOf(token: Record<string, unknown> | null | undefined): number {
  return typeof token?.signedInAt === "number" ? token.signedInAt : 0;
}

/**
 * Edge-safe Auth.js config — no Prisma/bcrypt imports. Used by proxy.ts, which authorises routes from the JWT cookie
 * and the sign-out mark alone. This file owns that mark: a sign-out sets it, and a sign-in at or before it is no
 * session in this browser.
 */
export default {
  trustHost: true,
  providers: [],
  // Without `error`, Auth.js draws its own error page, which answers 500 for a failed GitHub/Google callback.
  pages: { signIn: "/auth/v2/login", error: "/auth/v2/login" },
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS },
  logger: authLogger,
  callbacks: {
    async jwt({ token, user }) {
      const mark = await readSignOutMark();
      if (user?.id) {
        token.id = user.id;
        token.tv = user.tv ?? 0;
        token.demo = user.demo === true;
        // Later than the mark, also when this server's clock is slightly behind the one that set it.
        token.signedInAt = mark ? Math.max(Date.now(), mark.time + 1) : Date.now();
        // An unreadable mark counts as "now" at every read, so it would end this sign-in too: replace it.
        if (mark && !mark.isReadable) await writeSignOutMark(mark.time);
        return token;
      }
      // Not the token's `iat`: each renewal rewrites that, also a renewal that happens after the sign-out.
      if (mark && signInTimeOf(token) <= mark.time) return null;
      return token;
    },
    async session({ session, token }) {
      if (token?.id) session.user.id = token.id as string;
      if (typeof token?.tv === "number") session.user.tv = token.tv;
      session.user.demo = token?.demo === true;
      return session;
    },
  },
  events: {
    async signOut(message) {
      const token = "token" in message ? message.token : null;
      const mark = await readSignOutMark();
      // The sign-in time can be ahead of this server's clock (see `callbacks.jwt`): a mark from the clock alone would
      // then lie before the session that it ends. The earlier mark is part of it, so the mark never goes back.
      await writeSignOutMark(Math.max(Date.now(), signInTimeOf(token), mark?.time ?? 0));
    },
  },
} satisfies NextAuthConfig;
