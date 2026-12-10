import { z } from "zod";

import { dateSchema } from "../schemas/dates";
import { protectedProcedure, router } from "../trpc";
import { readUsualDay } from "../usual-day";

export const paceRouter = router({
  /** The account's usual working day in minutes (8 h until there are enough logged days), read before `before`. */
  usualDay: protectedProcedure.input(z.object({ before: dateSchema })).query(async ({ ctx, input }) => ({
    minutes: await readUsualDay(ctx.prisma, ctx.userId, input.before),
  })),
});
