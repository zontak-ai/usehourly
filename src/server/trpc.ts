import type { PrismaClient } from "@prisma/client";
import { initTRPC, TRPCError } from "@trpc/server";
import type { Session } from "next-auth";
import { ZodError } from "zod";

import { type Feature, feature } from "@/lib/features";
import type { Mailer } from "@/lib/mailer";

// Context is built in ./context.ts so this module stays free of next-auth/Prisma
// runtime imports and routers can be exercised directly in scenario tests.
// `ip` is the caller's limit key when known (the /64 for IPv6), not the address; register uses it to throttle sign-ups
// (absent in tests).
// `mailer` is null when no email service is configured (see src/lib/mailer.ts); `baseUrl` is used for
// links inside emails.
export type Context = {
  session: Session | null;
  prisma: PrismaClient;
  ip?: string | null;
  /** The caller's full address, for outside checks such as Turnstile's remoteip; never a limit key. */
  address?: string | null;
  mailer?: Mailer | null;
  baseUrl?: string;
  /** Name of the access token making the call (MCP only); new entries store it as `logged_by`. Browser requests leave it unset. */
  loggedBy?: string;
  /** Id of the access token making the call (MCP only), stored as `logged_by_token_id`; browser requests leave it unset. */
  loggedByTokenId?: string;
  /** Whether the calling access token is drafts-only (MCP only); browser requests leave it unset. */
  draftsOnly?: boolean;
  /** Proof lines an assistant sent with the entry (MCP only), stored as `proof`; browser requests leave it unset. */
  proof?: readonly string[];
};

const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    // Never leak raw Prisma/D1 messages; deliberate codes keep their user-safe text.
    if (error.code === "INTERNAL_SERVER_ERROR") {
      return { ...shape, message: "Something went wrong. Please try again." };
    }
    // Input validation: surface the first human message instead of zod's raw JSON issue list.
    if (error.cause instanceof ZodError) {
      return { ...shape, message: error.cause.issues[0]?.message ?? "That input isn't valid." };
    }
    return shape;
  },
});

export const router = t.router;
export const createCallerFactory = t.createCallerFactory;
export const publicProcedure = t.procedure;

/** Requires a signed-in user; injects ctx.userId. Every query MUST filter by it. */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  const userId = ctx.session?.user?.id;
  if (!userId) throw new TRPCError({ code: "UNAUTHORIZED", message: "Please sign in." });
  return next({ ctx: { ...ctx, userId } });
});

/**
 * A signed-in procedure that exists only while `feature(name)` is on. While the feature is hidden it throws NOT_FOUND
 * ("Not found."), so a hidden feature cannot be used by calling the server directly. The flag is read on every call,
 * not once at load.
 */
export const featureProcedure = (name: Feature) =>
  protectedProcedure.use(({ next }) => {
    if (!feature(name)) throw new TRPCError({ code: "NOT_FOUND", message: "Not found." });
    return next();
  });

/**
 * An Inbox procedure for the signed-in person only: FORBIDDEN with `message` for an access token. Every MCP call
 * carries its access token's id (mcp/tools/core.ts `callerFor`) and a browser call never does, so an assistant can
 * never decide or answer in the person's place.
 */
export const personProcedure = (message: string) =>
  protectedProcedure.use(({ ctx, next }) => {
    if (ctx.loggedByTokenId !== undefined) throw new TRPCError({ code: "FORBIDDEN", message });
    return next();
  });
