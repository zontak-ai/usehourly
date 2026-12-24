import { Prisma } from "@prisma/client";
import { z } from "zod";

import { type CursorPage, cursorInput, toPage } from "../cursor-page";
import { protectedProcedure, router } from "../trpc";
import { momentOf, RECORDED_DECISIONS } from "./entry-drafts";

/** Events on one page of the log. */
const LOG_PAGE = 10;

/** One event as its SELECT builds it, with only what its sentence needs. `client` is null for a project deleted since. */
const loggedEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("drafted"),
    id: z.string(),
    agent: z.string(),
    client: z.string().nullable(),
    minutes: z.number().int().nullable(), // null while a timer draft has not been stopped yet
  }),
  z.object({
    kind: z.literal("decided"),
    id: z.string(),
    decision: z.enum(RECORDED_DECISIONS),
    client: z.string().nullable(),
    minutes: z.number().int(),
    minutesBefore: z.number().int().nullable(), // set for "changed" and "reopened"
  }),
  z.object({ kind: z.literal("asked"), id: z.string(), agent: z.string(), question: z.string() }),
  z.object({ kind: z.literal("closed"), id: z.string(), agent: z.string(), answer: z.string().nullable() }),
  z.object({
    kind: z.literal("signedOff"),
    id: z.string(),
    name: z.string(),
    title: z.string(),
    // SQLite has no boolean: json_object gives the stored 0 or 1.
    byAgent: z.union([z.literal(0), z.literal(1)]).transform((stored) => stored === 1),
  }),
]);
type LoggedEvent = z.infer<typeof loggedEventSchema>;

/**
 * Each SELECT returns its event as one JSON text. Why: the D1 adapter types a whole column by its first value, so an
 * answer or a client name that looks like a timestamp would turn the text of every row into a date.
 */
const rowsSchema = z.array(z.object({ event: z.string() }));

/**
 * An event's id, which is also its place in the log: "<moment>|<rank>|<kind>:<row id>". Rank puts what an agent did (0)
 * before what followed from it (1) when both have the same millisecond.
 */
function eventId(kind: LoggedEvent["kind"], timestamp: Prisma.Sql, rank: 0 | 1): Prisma.Sql {
  return Prisma.sql`${momentOf(timestamp)} || ${`|${rank}|${kind}:`} || id`;
}

/** The rows of `events` from `cursor` on, newest first: one page and the first row of the next. */
function newestOf(events: Prisma.Sql, cursor: string | null | undefined): Prisma.Sql {
  const from = cursor ? Prisma.sql`WHERE id <= ${cursor}` : Prisma.empty;
  return Prisma.sql`SELECT * FROM (${events}) ${from} ORDER BY id DESC LIMIT ${LOG_PAGE + 1}`;
}

/** Joins today's client name to `page.project_id`. */
function withClient(userId: string): Prisma.Sql {
  return Prisma.sql`LEFT JOIN projects ON projects.id = page.project_id AND projects.user_id = ${userId}
    LEFT JOIN clients ON clients.id = projects.client_id`;
}

/**
 * The drafts, with the minutes as first logged. A token's change to approved time overwrites `drafted_minutes`
 * (migration 0052), so an entry that was decided on takes them from its first decision. entry_decisions has no index on
 * entry_id, so that lookup runs for the page's entries only.
 */
function draftedEvents(userId: string, cursor: string | null | undefined): Prisma.Sql {
  const drafts = Prisma.sql`SELECT ${eventId("drafted", Prisma.sql`created_at`, 0)} AS id, id AS entry_id,
      logged_by AS agent, drafted_project_id AS project_id, drafted_minutes
    FROM time_entries WHERE user_id = ${userId} AND drafted_date IS NOT NULL AND logged_by IS NOT NULL`;
  return Prisma.sql`SELECT json_object('kind', 'drafted', 'id', page.id, 'agent', page.agent, 'client', clients.name,
      'minutes', CASE WHEN decided.id IS NULL THEN page.drafted_minutes
        WHEN decided.decision = 'changed' THEN decided.minutes_before ELSE decided.minutes END) AS event
    FROM (${newestOf(drafts, cursor)}) AS page ${withClient(userId)}
    LEFT JOIN entry_decisions AS decided ON decided.rowid = (
      SELECT rowid FROM entry_decisions WHERE user_id = ${userId} AND entry_id = page.entry_id
      ORDER BY ${momentOf(Prisma.sql`decided_at`)}, rowid LIMIT 1)`;
}

/** The person's decisions on drafts, and the tokens' changes to approved time ("reopened"). */
function decidedEvents(userId: string, cursor: string | null | undefined): Prisma.Sql {
  const decisions = Prisma.sql`SELECT ${eventId("decided", Prisma.sql`decided_at`, 1)} AS id, decision, project_id,
      minutes, minutes_before
    FROM entry_decisions WHERE user_id = ${userId}`;
  return Prisma.sql`SELECT json_object('kind', 'decided', 'id', page.id, 'decision', page.decision,
      'client', clients.name, 'minutes', page.minutes, 'minutesBefore', page.minutes_before) AS event
    FROM (${newestOf(decisions, cursor)}) AS page ${withClient(userId)}`;
}

/** The questions as asked, the closed ones included. */
function askedEvents(userId: string, cursor: string | null | undefined): Prisma.Sql {
  const asked = Prisma.sql`SELECT ${eventId("asked", Prisma.sql`created_at`, 0)} AS id, asked_by, question
    FROM agent_questions WHERE user_id = ${userId}`;
  return Prisma.sql`SELECT json_object('kind', 'asked', 'id', id, 'agent', asked_by, 'question', question) AS event
    FROM (${newestOf(asked, cursor)})`;
}

/** The person's answers, and the skipped questions (`answer` null). */
function closedEvents(userId: string, cursor: string | null | undefined): Prisma.Sql {
  const closed = Prisma.sql`SELECT ${eventId("closed", Prisma.sql`closed_at`, 1)} AS id, asked_by, answer
    FROM agent_questions WHERE user_id = ${userId} AND closed_at IS NOT NULL`;
  return Prisma.sql`SELECT json_object('kind', 'closed', 'id', id, 'agent', asked_by, 'answer', answer) AS event
    FROM (${newestOf(closed, cursor)})`;
}

/** The timesheet links a client, or their agent, approved; `approved_at` is in epoch seconds. A link revoked afterwards stays. */
function signedOffEvents(userId: string, cursor: string | null | undefined): Prisma.Sql {
  const approved = Prisma.sql`SELECT ${eventId("signedOff", Prisma.sql`approved_at, 'unixepoch'`, 1)} AS id,
      approved_name, approved_by_agent, title
    FROM timesheet_shares WHERE user_id = ${userId} AND approved_at IS NOT NULL`;
  return Prisma.sql`SELECT json_object('kind', 'signedOff', 'id', id, 'name', approved_name, 'title', title,
      'byAgent', approved_by_agent) AS event
    FROM (${newestOf(approved, cursor)})`;
}

/** One SELECT per kind of event, sent together. Not one UNION: D1 allows only a few terms in a compound SELECT. */
const SOURCES = [draftedEvents, decidedEvents, askedEvents, closedEvents, signedOffEvents];

/** `at` is the event's moment as ISO text in UTC. */
const withTime = (event: LoggedEvent) => ({ ...event, at: `${event.id.split("|")[0]}Z` });

/** What the agents did and what the person decided: a read of the records as stored, with no copy of its own. */
export const agentLogRouter = router({
  /**
   * The account's events, newest first, LOG_PAGE at a time: drafts, decisions, questions asked and closed, sign-offs.
   * Client names are today's names. An event added meanwhile is newer than the cursor, so it moves no later page.
   */
  list: protectedProcedure
    .input(z.object({ cursor: cursorInput }))
    .query(async ({ ctx, input }): Promise<CursorPage<ReturnType<typeof withTime>>> => {
      const found = await Promise.all(
        SOURCES.map((source) => ctx.prisma.$queryRaw<unknown[]>(source(ctx.userId, input.cursor))),
      );
      const newestFirst = rowsSchema
        .parse(found.flat())
        .map(({ event }) => withTime(loggedEventSchema.parse(JSON.parse(event))))
        .sort((a, b) => (a.id < b.id ? 1 : -1)) // the plain text order SQLite uses, never localeCompare
        .slice(0, LOG_PAGE + 1);
      return toPage(newestFirst, LOG_PAGE);
    }),
});
