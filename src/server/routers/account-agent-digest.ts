import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isValidTimeZone } from "@/lib/time-zone";

import { featureProcedure } from "../trpc";

export const agentDigestProcedures = {
  /**
   * Turns the evening email of AI-logged time on or off. Turning it off always works. Turning it on needs a real
   * account, a mailer, a confirmed address and a valid time zone (the hourly run skips people without one), and
   * saves that time zone.
   */
  setAgentDigest: featureProcedure("agentAutoLog")
    .input(z.object({ enabled: z.boolean(), timezone: z.string().max(64).optional() }))
    .mutation(async ({ ctx, input }) => {
      const user = await ctx.prisma.authUser.findUnique({
        where: { id: ctx.userId },
        select: { is_demo: true, email_verified_at: true, timezone: true },
      });
      if (!user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Please sign in again." });
      if (!input.enabled) {
        await ctx.prisma.authUser.update({ where: { id: ctx.userId }, data: { agent_digest: false } });
        return { enabled: false };
      }
      if (user.is_demo) throw new TRPCError({ code: "FORBIDDEN", message: "Create a free account first." });
      if (!ctx.mailer) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Email isn't set up yet." });
      if (!user.email_verified_at) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Please confirm your email address first, using the link under your email above.",
        });
      }
      const timezone = input.timezone ?? user.timezone;
      if (!timezone || !isValidTimeZone(timezone)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "We couldn't tell your time zone. Please try again." });
      }
      await ctx.prisma.authUser.update({ where: { id: ctx.userId }, data: { agent_digest: true, timezone } });
      return { enabled: true };
    }),
};
