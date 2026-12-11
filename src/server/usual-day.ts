import type { PrismaClient } from "@prisma/client";

import { addDays } from "@/lib/dates";
import { USUAL_DAY_WINDOW_DAYS, usualDayMinutes } from "@/lib/month-goal";

/**
 * The account's usual working day in minutes, learned from the 56 days before `before` (a date the browser passes, as
 * the server never knows "today"). One grouped read; days without time do not count.
 */
export async function readUsualDay(prisma: PrismaClient, userId: string, before: string): Promise<number> {
  const days = await prisma.timeEntry.groupBy({
    by: ["date"],
    _sum: { minutes: true },
    where: { user_id: userId, date: { gte: addDays(before, -USUAL_DAY_WINDOW_DAYS), lt: before } },
  });
  return usualDayMinutes(days.map((d) => d._sum.minutes ?? 0));
}
