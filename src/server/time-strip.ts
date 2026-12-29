import type { PrismaClient } from "@prisma/client";

import { amountCents } from "@/lib/invoice";
import { type CurrencyCode, currencyOrDefault, effectiveCurrency } from "@/lib/money";

import { nonBillableDates } from "./non-billable";
import { CONFIRMED_ONLY } from "./unbilled";

/** The Time page strip's figures for one month, in the account currency. */
export type TimeStrip = {
  minutes: number;
  readyCents: number;
  /** Money on unpaid invoices issued in the month; draft time is `waitingMinutes`, not this. */
  waitingCents: number;
  /** Draft minutes in the month, waiting for the person to confirm them; never in minutes or readyCents. */
  waitingMinutes: number;
  currency: CurrencyCode;
  hasRates: boolean;
};

/** A span of days, both ends included: a month for the strip, a year for the Year summary. */
type DaySpan = { from: string; to: string };
type ReadyGroup = { project_id: string; _sum: { minutes: number | null } };
type PricedProject = {
  id: string;
  billable: boolean;
  hourly_rate: number;
  client: { currency: string | null };
};

/** Every day of a `YYYY-MM` month: dates are compared as strings, so `-31` covers the shorter months too. */
const monthRange = (month: string): DaySpan => ({ from: `${month}-01`, to: `${month}-31` });

/** Unbilled minutes per project in the month (running timers left out), the same rule as `unbilledByClient`. */
function unbilledByProject(prisma: PrismaClient, userId: string, range: DaySpan) {
  return prisma.timeEntry.groupBy({
    by: ["project_id"],
    where: {
      user_id: userId,
      invoice_id: null,
      started_at: null,
      minutes: { gt: 0 },
      date: { gte: range.from, lte: range.to },
      ...CONFIRMED_ONLY,
    },
    _sum: { minutes: true },
  });
}

/** Unbilled time on the month's non-billable days, per project: it is never invoiced, so it is not ready either. */
async function offDayMinutes(prisma: PrismaClient, userId: string, range: DaySpan): Promise<Map<string, number>> {
  const days = [...(await nonBillableDates(prisma, userId, range))];
  const out = new Map<string, number>();
  if (days.length === 0) return out;
  const rows = await prisma.timeEntry.findMany({
    where: {
      user_id: userId,
      invoice_id: null,
      started_at: null,
      minutes: { gt: 0 },
      date: { in: days },
      ...CONFIRMED_ONLY,
    },
    select: { project_id: true, minutes: true },
  });
  for (const r of rows) out.set(r.project_id, (out.get(r.project_id) ?? 0) + r.minutes);
  return out;
}

/**
 * Draft minutes in a span of days (the strip's month, the Year summary's year, a Totals period) or, without `range`,
 * in all time, running timers included as in the logged hours: they wait for the person to confirm. Only `userId`'s
 * drafts are read.
 */
export async function draftMinutes(prisma: PrismaClient, userId: string, range?: DaySpan): Promise<number> {
  const drafts = await prisma.timeEntry.aggregate({
    where: { user_id: userId, state: "draft", ...(range ? { date: { gte: range.from, lte: range.to } } : {}) },
    _sum: { minutes: true },
  });
  return drafts._sum.minutes ?? 0;
}

/** Prices each billable project's unbilled minutes; projects billed in another currency are left out, not converted. */
function readyCents(
  groups: ReadyGroup[],
  projects: PricedProject[],
  offMinutes: Map<string, number>,
  currency: CurrencyCode,
): number {
  const byId = new Map(projects.map((p) => [p.id, p]));
  let cents = 0;
  for (const g of groups) {
    const project = byId.get(g.project_id);
    if (!project?.billable || effectiveCurrency(project.client.currency, currency) !== currency) continue;
    const minutes = (g._sum.minutes ?? 0) - (offMinutes.get(g.project_id) ?? 0);
    if (minutes > 0) cents += amountCents(minutes, project.hourly_rate);
  }
  return cents;
}

/**
 * The month's confirmed hours logged, draft minutes waiting for confirmation, billable money not yet on an invoice,
 * and money on unpaid invoices issued in the month, for `userId` only (that filter is the isolation boundary).
 * `month` is `YYYY-MM`. Only reads, all started together.
 * Returns whole minutes and cents in the account currency; throws the database error if a read fails.
 */
export async function readTimeStrip(prisma: PrismaClient, userId: string, month: string): Promise<TimeStrip> {
  const range = monthRange(month);
  const [user, logged, waitingMinutes, groups, offMinutes, projects, waiting, ratedProject] = await Promise.all([
    prisma.authUser.findUnique({ where: { id: userId }, select: { currency: true, hourly_rate: true } }),
    prisma.timeEntry.aggregate({
      where: { user_id: userId, date: { gte: range.from, lte: range.to }, ...CONFIRMED_ONLY },
      _sum: { minutes: true },
    }),
    draftMinutes(prisma, userId, range),
    unbilledByProject(prisma, userId, range),
    offDayMinutes(prisma, userId, range),
    prisma.project.findMany({
      where: { user_id: userId, billable: true },
      select: { id: true, billable: true, hourly_rate: true, client: { select: { currency: true } } },
    }),
    // Summed per currency in the same round; only the account currency's sum is kept (never added across currencies).
    prisma.invoice.groupBy({
      by: ["currency"],
      where: { user_id: userId, paid_date: null, issue_date: { gte: range.from, lte: range.to } },
      _sum: { total_cents: true },
    }),
    prisma.project.findFirst({ where: { user_id: userId, hourly_rate: { gt: 0 } }, select: { id: true } }),
  ]);
  const currency = currencyOrDefault(user?.currency);
  return {
    minutes: logged._sum.minutes ?? 0,
    readyCents: readyCents(groups, projects, offMinutes, currency),
    waitingCents: waiting.find((g) => g.currency === currency)?._sum.total_cents ?? 0,
    waitingMinutes,
    currency,
    hasRates: (user?.hourly_rate ?? 0) > 0 || ratedProject !== null,
  };
}
