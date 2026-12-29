import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

import { amountCents } from "@/lib/invoice";
import { type CurrencyCode, effectiveCurrency } from "@/lib/money";

import { nonBillableDates } from "./non-billable";
import { chooseCurrency } from "./report-currency";
import { draftMinutes } from "./time-strip";
import { CONFIRMED_ONLY } from "./unbilled";

type Period = "month" | "year" | "all";
type Range = { from: string; to: string };
type Status = "paid" | "unpaid" | "notInvoiced";
type StatusMinutes = Record<Status, number>;
type Figures = {
  minutes: number;
  earnedCents: number;
  paidCents: number;
  unpaidCents: number;
  notInvoicedCents: number;
};
type ClientLine = Figures & { clientId: string; client: string };
type ProjectLine = Figures & { projectId: string; project: string };
type TotalsProject = {
  id: string;
  name: string;
  hourly_rate: number;
  billable: boolean;
  client: { id: string; name: string; currency: string | null };
};

const zeroFigures = (): Figures => ({ minutes: 0, earnedCents: 0, paidCents: 0, unpaidCents: 0, notInvoicedCents: 0 });

/** The dates a period covers, from the caller's own `today`; `undefined` for all time. */
function periodRange(period: Period, today: string): Range | undefined {
  if (period === "all") return undefined;
  if (period === "month") return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-31` };
  return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
}

/** Everything the totals count (drafts are left out), read for `userId` only, in one round of parallel reads. */
async function readTotalsRows(prisma: PrismaClient, userId: string, range: Range | undefined) {
  const [entries, skipDays, projects, paidInvoices, user] = await Promise.all([
    prisma.timeEntry.findMany({
      where: { user_id: userId, ...(range ? { date: { gte: range.from, lte: range.to } } : {}), ...CONFIRMED_ONLY },
      select: { date: true, minutes: true, project_id: true, invoice_id: true },
    }),
    nonBillableDates(prisma, userId, range),
    // Archived projects included: their past time still counts.
    prisma.project.findMany({
      where: { user_id: userId },
      omit: { logo: true },
      include: { client: { select: { id: true, name: true, currency: true } } },
    }),
    prisma.invoice.findMany({ where: { user_id: userId, paid_date: { not: null } }, select: { id: true } }),
    prisma.authUser.findUnique({ where: { id: userId }, select: { currency: true } }),
  ]);
  const paidIds = new Set(paidInvoices.map((i) => i.id));
  return { entries, skipDays, projects, paidIds, accountCurrency: effectiveCurrency(null, user?.currency) };
}

function entryStatus(invoiceId: string | null, paidIds: Set<string>): Status {
  if (!invoiceId) return "notInvoiced";
  return paidIds.has(invoiceId) ? "paid" : "unpaid";
}

/** One project's minutes per status, priced at its current rate; earned is the sum of the three parts. */
function projectFigures(project: TotalsProject, minutes: StatusMinutes): Figures {
  const cents = (m: number) => (project.billable ? amountCents(m, project.hourly_rate) : 0);
  const paidCents = cents(minutes.paid);
  const unpaidCents = cents(minutes.unpaid);
  const notInvoicedCents = cents(minutes.notInvoiced);
  return {
    minutes: minutes.paid + minutes.unpaid + minutes.notInvoiced,
    earnedCents: paidCents + unpaidCents + notInvoicedCents,
    paidCents,
    unpaidCents,
    notInvoicedCents,
  };
}

function addFigures(sum: Figures, add: Figures): Figures {
  return {
    minutes: sum.minutes + add.minutes,
    earnedCents: sum.earnedCents + add.earnedCents,
    paidCents: sum.paidCents + add.paidCents,
    unpaidCents: sum.unpaidCents + add.unpaidCents,
    notInvoicedCents: sum.notInvoicedCents + add.notInvoicedCents,
  };
}

/** One line per client with counted time, its projects added up; biggest earner first. */
function clientLines(projects: TotalsProject[], minutesByProject: Map<string, StatusMinutes>): ClientLine[] {
  const lines = new Map<string, ClientLine>();
  for (const project of projects) {
    const minutes = minutesByProject.get(project.id);
    if (!minutes) continue;
    const line = lines.get(project.client.id) ?? {
      clientId: project.client.id,
      client: project.client.name,
      ...zeroFigures(),
    };
    lines.set(project.client.id, { ...line, ...addFigures(line, projectFigures(project, minutes)) });
  }
  return [...lines.values()]
    .filter((line) => line.minutes > 0)
    .sort((a, b) => b.earnedCents - a.earnedCents || b.minutes - a.minutes || a.client.localeCompare(b.client));
}

type TotalsInput = { period: Period; today: string; currency?: CurrencyCode };

/** The period's counted minutes per project and status, in the one chosen currency, leaving out non-billable days. */
async function countedMinutes(prisma: PrismaClient, userId: string, input: TotalsInput) {
  const range = periodRange(input.period, input.today);
  const { entries, skipDays, projects, paidIds, accountCurrency } = await readTotalsRows(prisma, userId, range);
  const projectCurrency = new Map(projects.map((p) => [p.id, effectiveCurrency(p.client.currency, accountCurrency)]));

  const used = new Set<CurrencyCode>();
  for (const e of entries) {
    const c = projectCurrency.get(e.project_id);
    if (c) used.add(c);
  }
  const { currency, currencies } = chooseCurrency(used, accountCurrency, input.currency);

  const minutesByProject = new Map<string, StatusMinutes>();
  for (const e of entries) {
    if (skipDays.has(e.date) || projectCurrency.get(e.project_id) !== currency) continue;
    const minutes = minutesByProject.get(e.project_id) ?? { paid: 0, unpaid: 0, notInvoiced: 0 };
    minutes[entryStatus(e.invoice_id, paidIds)] += e.minutes;
    minutesByProject.set(e.project_id, minutes);
  }
  return { range, projects, minutesByProject, currency, currencies };
}

/**
 * The caller's totals for this month, this year or all time (taken from the browser's `today`), in ONE currency: hours
 * logged, what they earned at today's project rates, and how that splits into paid, unpaid (invoiced) and not yet
 * invoiced, overall and per client. Drafts and time on non-billable days are left out, as in the year summary: drafts
 * are not in the figures, only reported as `waitingMinutes`, over every currency. Returns integer minutes and whole
 * cents; everything is read for `userId` only.
 */
export async function totalsFor(prisma: PrismaClient, userId: string, input: TotalsInput) {
  const [counted, waitingMinutes] = await Promise.all([
    countedMinutes(prisma, userId, input),
    draftMinutes(prisma, userId, periodRange(input.period, input.today)),
  ]);
  const { range, projects, minutesByProject, currency, currencies } = counted;
  const clients = clientLines(projects, minutesByProject);
  const figures = clients.reduce<Figures>(addFigures, zeroFigures());
  const where = { period: input.period, from: range?.from, to: range?.to, currency, currencies };
  return { ...where, figures, clients, waitingMinutes };
}

/** One row per project of `clientId` with counted time; biggest earner first, the same order as the client lines. */
function projectRows(projects: TotalsProject[], minutesByProject: Map<string, StatusMinutes>, clientId: string) {
  const rows: ProjectLine[] = [];
  for (const project of projects) {
    const minutes = minutesByProject.get(project.id);
    if (project.client.id !== clientId || !minutes) continue;
    rows.push({ projectId: project.id, project: project.name, ...projectFigures(project, minutes) });
  }
  return rows
    .filter((row) => row.minutes > 0)
    .sort((a, b) => b.earnedCents - a.earnedCents || b.minutes - a.minutes || a.project.localeCompare(b.project));
}

/**
 * One client's projects for this month, this year or all time, with the same figures as `totalsFor` and in the same
 * currency, so the rows add up to that client's line. Returns no rows and zero figures when the client has no counted
 * time in the period or works in another currency than the chosen one. Throws NOT_FOUND when the client is not the
 * caller's own.
 */
export async function projectsFor(prisma: PrismaClient, userId: string, input: TotalsInput & { clientId: string }) {
  const client = await prisma.client.findFirst({
    where: { id: input.clientId, user_id: userId },
    select: { id: true, name: true },
  });
  if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found." });
  const { range, projects, minutesByProject, currency, currencies } = await countedMinutes(prisma, userId, input);
  const rows = projectRows(projects, minutesByProject, client.id);
  const figures = rows.reduce<Figures>(addFigures, zeroFigures());
  const where = { period: input.period, from: range?.from, to: range?.to, currency, currencies };
  return { ...where, clientId: client.id, client: client.name, figures, projects: rows };
}
