import type { PrismaClient } from "@prisma/client";

import { buildAgentDigest } from "@/lib/agent-digest-email";
import { logError } from "@/lib/log";
import type { Mailer } from "@/lib/mailer";
import { agentDigestOffToken } from "@/lib/reminder-token";
import { isValidTimeZone, localParts } from "@/lib/time-zone";

export type AgentDigestRun = { considered: number; due: number; sent: number; failed: number };

/** The local hour from which a person's evening email is due; later hourly runs that evening catch up. */
export const AGENT_DIGEST_HOUR = 18;
const PAGE = 200;
const MAX_PEOPLE_PER_RUN = 5_000;
// Each due person costs about 3 outside calls (claim, entries, maybe the undo) plus the send.
const MAX_DUE_PER_RUN = 150;

type Recipient = {
  id: string;
  name: string | null;
  email: string;
  timezone: string | null;
  agent_digest_day: string | null;
  agent_digest_sent_at: Date | null;
};
type DigestContext = { prisma: PrismaClient; mailer: Mailer; now: Date; appUrl: string; secret: string };

/**
 * Sends the evening email of AI-logged time to everyone whose local evening has come. Called every hour by the cron job.
 *
 * A person is claimed first with one conditional UPDATE (today's local date plus the end of the window), so
 * two overlapping runs cannot both send. The first claim only starts the clock: nothing older is ever listed.
 * A day with no token-logged entries sends nothing. If the send fails the claim is undone and the next
 * hourly run tries again. At most `MAX_DUE_PER_RUN` people are handled per run.
 */
export async function runAgentDigests(opts: {
  prisma: PrismaClient;
  mailer: Mailer;
  now?: Date;
  appUrl: string;
  secret: string;
}): Promise<AgentDigestRun> {
  const ctx: DigestContext = {
    prisma: opts.prisma,
    mailer: opts.mailer,
    now: opts.now ?? new Date(),
    appUrl: opts.appUrl,
    secret: opts.secret,
  };
  const run: AgentDigestRun = { considered: 0, due: 0, sent: 0, failed: 0 };
  let cursor = "";

  while (run.considered < MAX_PEOPLE_PER_RUN) {
    const page = await loadRecipients(opts.prisma, cursor);
    if (page.length === 0) break;
    cursor = page[page.length - 1].id;
    for (const person of page) {
      if (run.due >= MAX_DUE_PER_RUN) return run;
      run.considered++;
      const today = dueToday(ctx.now, person);
      if (!today) continue;
      run.due++;
      const outcome = await deliverOne(ctx, person, today);
      if (outcome !== "skipped") run[outcome]++;
    }
    if (page.length < PAGE) break;
  }
  return run;
}

function loadRecipients(prisma: PrismaClient, cursor: string): Promise<Recipient[]> {
  return prisma.authUser.findMany({
    where: {
      id: { gt: cursor },
      agent_digest: true,
      is_demo: false,
      email_verified_at: { not: null },
      email_bounced_at: null,
      timezone: { not: null },
    },
    select: {
      id: true,
      name: true,
      email: true,
      timezone: true,
      agent_digest_day: true,
      agent_digest_sent_at: true,
    },
    orderBy: { id: "asc" },
    take: PAGE,
  });
}

/** The person's local date when their evening email is due now, else undefined (also for an unreadable zone). */
function dueToday(now: Date, person: Recipient): string | undefined {
  if (!person.timezone || !isValidTimeZone(person.timezone)) return undefined;
  try {
    const local = localParts(now, person.timezone);
    const isEvening = local.hour >= AGENT_DIGEST_HOUR;
    return isEvening && person.agent_digest_day !== local.date ? local.date : undefined;
  } catch {
    return undefined;
  }
}

/** Claims the evening, emails what the AI logged in the window, and puts the claim back when that fails. */
async function deliverOne(
  ctx: DigestContext,
  person: Recipient,
  today: string,
): Promise<"sent" | "failed" | "skipped"> {
  const { prisma, now } = ctx;
  const claim = await prisma.authUser.updateMany({
    where: {
      id: person.id,
      agent_digest: true,
      OR: [{ agent_digest_day: null }, { agent_digest_day: { not: today } }],
    },
    data: { agent_digest_day: today, agent_digest_sent_at: now },
  });
  if (claim.count === 0) return "skipped";
  if (!person.agent_digest_sent_at) return "skipped"; // first window: the clock starts now, nothing older is listed

  try {
    return (await emailWindow(ctx, person, person.agent_digest_sent_at)) ? "sent" : "skipped";
  } catch (err) {
    logError("agent_digest_failed", err, { userId: person.id });
    await prisma.authUser.updateMany({
      where: { id: person.id, agent_digest_day: today },
      data: { agent_digest_day: person.agent_digest_day, agent_digest_sent_at: person.agent_digest_sent_at },
    });
    return "failed";
  }
}

/** Emails the token-logged entries made after `since`. Returns false when there were none. Throws if the send fails. */
async function emailWindow(ctx: DigestContext, person: Recipient, since: Date): Promise<boolean> {
  const entries = await ctx.prisma.timeEntry.findMany({
    where: { user_id: person.id, logged_by: { not: null }, created_at: { gt: since, lte: ctx.now } },
    select: {
      date: true,
      minutes: true,
      note: true,
      logged_by: true,
      project: { select: { name: true, client: { select: { name: true } } } },
    },
    orderBy: [{ date: "asc" }, { created_at: "asc" }],
  });
  if (entries.length === 0) return false;
  await ctx.mailer.send(
    buildAgentDigest({
      name: person.name,
      email: person.email,
      appUrl: ctx.appUrl,
      ...(await turnOffUrls(ctx, person.id)),
      entries: entries.map((e) => ({ ...e, logged_by: e.logged_by ?? "" })),
    }),
  );
  return true;
}

/** The signed links that turn the evening email off: the page behind the footer link, and the one-click header's route. */
async function turnOffUrls(ctx: DigestContext, userId: string) {
  const token = await agentDigestOffToken(ctx.secret, userId);
  const query = `u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}`;
  return {
    unsubscribeUrl: `${ctx.appUrl}/agent-digest/off?${query}`,
    oneClickUrl: `${ctx.appUrl}/api/agent-digest/off?${query}`,
  };
}
