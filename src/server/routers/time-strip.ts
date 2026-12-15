import { z } from "zod";

import { readTimeStrip } from "../time-strip";
import { protectedProcedure, router } from "../trpc";

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");

export const timeStripRouter = router({
  /** The month's hours logged, money ready to invoice and money waiting for payment, plus whether any rate is set. */
  month: protectedProcedure
    .input(z.object({ month: monthSchema }))
    .query(({ ctx, input }) => readTimeStrip(ctx.prisma, ctx.userId, input.month)),
});
