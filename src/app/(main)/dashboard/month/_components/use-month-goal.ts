import { addDays } from "@/lib/dates";
import { monthGoal } from "@/lib/month-goal";
import { trpc } from "@/lib/trpc";

/**
 * The shown month's goal and today's pace, or undefined while the usual day loads. This month and later months learn
 * the usual day from the days before today; a past month from the days before its end, so its goal never shifts.
 */
export function useMonthGoal(opts: { first: string | null; last: string; today: string | null }) {
  const { first, last, today } = opts;
  const before = today && last >= today ? today : addDays(last || "1970-01-01", 1);
  const usualDay = trpc.pace.usualDay.useQuery({ before }, { enabled: !!first && !!today });
  const goal =
    first && today && usualDay.data ? monthGoal({ first, last, today, usualDay: usualDay.data.minutes }) : undefined;
  return { goal, error: usualDay.error };
}
