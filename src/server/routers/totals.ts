import { z } from "zod";

import { CURRENCY_CODES } from "@/lib/money";

import { dateSchema } from "../schemas/dates";
import { totalsFor } from "../totals";
import { protectedProcedure, router } from "../trpc";

const summaryInput = z.object({
  period: z.enum(["month", "year", "all"]),
  // The browser's local date: the server never works out "today" itself, so this month and this year come from it.
  today: dateSchema,
  // Amounts in different currencies are never added together, so one is shown at a time (default: the account's).
  currency: z.enum(CURRENCY_CODES).optional(),
});

export const totalsRouter = router({
  /** The caller's hours, earned, paid, unpaid and not invoiced for this month, this year or all time, per client. */
  summary: protectedProcedure.input(summaryInput).query(({ ctx, input }) => totalsFor(ctx.prisma, ctx.userId, input)),
});
