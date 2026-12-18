import { z } from "zod";

import { readTimeStrip } from "../time-strip";
import { protectedProcedure, router } from "../trpc";

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");

export const timeStripRouter = router({
  /** Confirmed hours, ready money, unpaid money and whether a rate is set; draft time comes back as waitingMinutes. */
  month: protectedProcedure
    .input(z.object({ month: monthSchema }))
    .query(({ ctx, input }) => readTimeStrip(ctx.prisma, ctx.userId, input.month)),
});
