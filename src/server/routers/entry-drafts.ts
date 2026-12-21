import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { NOTE_MAX } from "@/lib/notes";

import { MAX_ENTRY_MINUTES } from "../entry-time";
import { dateSchema } from "../schemas/dates";
import { featureProcedure } from "../trpc";
import { CONFIRMED_ONLY } from "../unbilled";

/** time_entries.state of an assistant's entry that waits for the person (migration 0049). */
const DRAFT_STATE = "draft";

/** How far back `drafts` lists the person's decisions (owner answer Q3, issue 873). */
const DECISION_WINDOW_DAYS = 14;
/** Most decisions `drafts` lists. */
const DECISION_LIST_LIMIT = 50;
/** What the person can decide on a draft, as stored in entry_decisions.decision. */
export const DECISIONS = ["approved", "changed", "rejected"] as const;
const decisionSchema = z.enum(DECISIONS);
/** The rows a decision returns: each entry decided on, and what was recorded for it. */
const decidedSchema = z.array(z.object({ id: z.string(), decision: decisionSchema }));

const MS_PER_DAY = 86_400_000;

const PERSON_ONLY = "Only you can approve or reject drafts, in the app.";
const DRAFT_GONE = "Draft not found.";
const TIMER_RUNNING = "Stop the timer first.";

const idSchema = z.string().min(1).max(64);
const minutesSchema = z.number().int().min(1).max(MAX_ENTRY_MINUTES);

/**
 * A decision procedure: agentInbox on, and a signed-in person only. Every MCP call carries its access token's id
 * (mcp/tools/core.ts `callerFor`) and a browser call never does, so an assistant can never confirm its own work.
 */
const personProcedure = featureProcedure("agentInbox").use(({ ctx, next }) => {
  if (ctx.loggedByTokenId !== undefined) throw new TRPCError({ code: "FORBIDDEN", message: PERSON_ONLY });
  return next();
});

/** The person's new values for one draft (editAndApprove); every unset value keeps the draft's own. */
type DraftEdit = { projectId?: string; date?: string; minutes?: number; note?: string };

/** Which of the account's drafts one decision covers. */
type DraftScope = { userId: string; scope: Prisma.Sql };

/** The account's drafts in scope, running ones included. */
function draftsIn({ userId, scope }: DraftScope): Prisma.Sql {
  return Prisma.sql`user_id = ${userId} AND state = ${DRAFT_STATE} AND ${scope}`;
}

/** The entry's columns after the decision: the edit's value where set, else the draft's own. */
function editedColumns(edit: DraftEdit) {
  return {
    date: Prisma.sql`COALESCE(${edit.date ?? null}, date)`,
    projectId: Prisma.sql`COALESCE(${edit.projectId ?? null}, project_id)`,
    minutes: Prisma.sql`COALESCE(${edit.minutes ?? null}, minutes)`,
    note: Prisma.sql`COALESCE(${edit.note ?? null}, note)`,
  };
}

/** What the person does with the drafts in scope: reject them, or confirm them with these edits ({} = as they are). */
type Verdict = "reject" | DraftEdit;

/**
 * The columns a confirmation sets. This is the only place that compares: the decision is "changed" when any value it
 * confirms differs from the draft as first logged (drafted_*, migration 0051), so an earlier edit counts too.
 */
function confirmedColumns(edit: DraftEdit): Prisma.Sql {
  const after = editedColumns(edit);
  return Prisma.sql`date = ${after.date}, project_id = ${after.projectId}, minutes = ${after.minutes},
    note = ${after.note}, state = ${CONFIRMED_ONLY.state},
    decision = CASE WHEN ${after.date} IS NOT drafted_date OR ${after.projectId} IS NOT drafted_project_id
      OR ${after.minutes} IS NOT drafted_minutes OR ${after.note} IS NOT drafted_note
      THEN 'changed' ELSE 'approved' END`;
}

/**
 * Decides on every draft in scope with one UPDATE and returns the rows it covered. The trigger time_entries_decision_log
 * (migration 0051) records each decision, and deletes a rejected entry, inside that same statement, so the record and
 * the entry can never differ. A running draft can only be rejected: its minutes are not final yet. Count the rows
 * returned, never a write count (D1 adds the trigger rows), and never retry it.
 */
async function decide(prisma: PrismaClient, target: DraftScope, verdict: Verdict) {
  const isRejection = verdict === "reject";
  const columns = isRejection ? Prisma.sql`decision = 'rejected'` : confirmedColumns(verdict);
  const stopped = isRejection ? Prisma.empty : Prisma.sql`AND started_at IS NULL`;
  const rows = await prisma.$queryRaw`UPDATE time_entries SET ${columns}, updated_at = ${new Date()}
    WHERE ${draftsIn(target)} ${stopped} RETURNING id, decision`;
  return decidedSchema.parse(rows);
}

/** How many drafts in scope have a running timer. */
async function countRunning(prisma: PrismaClient, target: DraftScope): Promise<number> {
  const rows = await prisma.$queryRaw<unknown[]>`SELECT id FROM time_entries
    WHERE ${draftsIn(target)} AND started_at IS NOT NULL`;
  return rows.length;
}

/** Why a decision on one id covered nothing: a running draft is BAD_REQUEST, anything else NOT_FOUND. */
async function oneDraftError(prisma: PrismaClient, target: DraftScope): Promise<TRPCError> {
  return (await countRunning(prisma, target)) > 0
    ? new TRPCError({ code: "BAD_REQUEST", message: TIMER_RUNNING })
    : new TRPCError({ code: "NOT_FOUND", message: DRAFT_GONE });
}

type AccountCtx = { prisma: PrismaClient; userId: string };

/** The scope of approveAll: no condition beyond the account's drafts. */
const EVERY_DRAFT = Prisma.sql`1 = 1`;

/** Confirms every stopped draft of the account in scope, as they are; `running` counts those left with a running timer. */
async function approveMany(ctx: AccountCtx, scope: Prisma.Sql) {
  const target = { userId: ctx.userId, scope };
  const approved = await decide(ctx.prisma, target, {});
  return { approved: approved.length, running: await countRunning(ctx.prisma, target) };
}

/** Decides on one draft of the account and answers with the decision as recorded; `oneDraftError` when none was covered. */
async function decideOne(ctx: AccountCtx, id: string, verdict: Verdict) {
  const target = { userId: ctx.userId, scope: Prisma.sql`id = ${id}` };
  const [decided] = await decide(ctx.prisma, target, verdict);
  if (!decided) throw await oneDraftError(ctx.prisma, target);
  return decided;
}

/** The person's decisions on assistant drafts (approve, edit then approve, reject), and the draft list. */
export const draftProcedures = {
  /**
   * The account's drafts (oldest day first) and its decisions of the last DECISION_WINDOW_DAYS days, newest first, at
   * most DECISION_LIST_LIMIT. `project` is "Client / Project", or null for a project deleted since. A read, so the
   * assistant may call it (MCP list_drafts).
   */
  drafts: featureProcedure("agentInbox").query(async ({ ctx }) => {
    const since = new Date(Date.now() - DECISION_WINDOW_DAYS * MS_PER_DAY);
    const [drafts, decisions, projects] = await Promise.all([
      ctx.prisma.timeEntry.findMany({
        where: { user_id: ctx.userId, state: DRAFT_STATE },
        orderBy: [{ date: "asc" }, { created_at: "asc" }],
        select: { id: true, date: true, project_id: true, minutes: true, note: true, proof: true },
      }),
      ctx.prisma.entryDecision.findMany({
        where: { user_id: ctx.userId, decided_at: { gte: since } },
        orderBy: { decided_at: "desc" },
        take: DECISION_LIST_LIMIT,
        // batch_id has no reader any more (migration 0051); it is not part of what the agent reads.
        select: {
          entry_id: true,
          decision: true,
          decided_at: true,
          date: true,
          project_id: true,
          minutes: true,
          note: true,
          minutes_before: true,
          note_before: true,
        },
      }),
      ctx.prisma.project.findMany({
        where: { user_id: ctx.userId },
        select: { id: true, name: true, client: { select: { name: true } } },
      }),
    ]);
    const labels = new Map(projects.map((p) => [p.id, `${p.client.name} / ${p.name}`]));
    const labelOf = (projectId: string) => labels.get(projectId) ?? null;
    return {
      drafts: drafts.map((d) => ({ ...d, project: labelOf(d.project_id) })),
      // Rows written by a later version may hold a decision this one does not know: parse, never trust (E2).
      recent: decisions.map((d) => ({
        ...d,
        decision: decisionSchema.parse(d.decision),
        project: labelOf(d.project_id),
      })),
    };
  }),

  /** Confirms one stopped draft as it is: "changed" when it was edited since the assistant logged it, else "approved". */
  approveDraft: personProcedure
    .input(z.object({ id: idSchema }))
    .mutation(({ ctx, input }) => decideOne(ctx, input.id, {})),

  /** Confirms every stopped draft on one date; returns how many, and how many still run. */
  approveDay: personProcedure
    .input(z.object({ date: dateSchema }))
    .mutation(({ ctx, input }) => approveMany(ctx, Prisma.sql`date = ${input.date}`)),

  /** Confirms every stopped draft of the account; returns how many, and how many still run. */
  approveAll: personProcedure.mutation(({ ctx }) => approveMany(ctx, EVERY_DRAFT)),

  /**
   * Changes one stopped draft (project of this account, date, minutes, note) and confirms it: "changed", or "approved"
   * when the result equals what the assistant first logged.
   */
  editAndApprove: personProcedure
    .input(
      z.object({
        id: idSchema,
        projectId: idSchema.optional(),
        date: dateSchema.optional(),
        minutes: minutesSchema.optional(),
        note: z.string().trim().max(NOTE_MAX).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...edit } = input;
      if (edit.projectId) {
        const project = await ctx.prisma.project.findFirst({ where: { id: edit.projectId, user_id: ctx.userId } });
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found." });
      }
      return decideOne(ctx, id, edit);
    }),

  /**
   * Removes one draft from the timesheet, also while its timer runs; its "rejected" decision row keeps a copy of the
   * draft as first logged.
   */
  rejectDraft: personProcedure
    .input(z.object({ id: idSchema }))
    .mutation(({ ctx, input }) => decideOne(ctx, input.id, "reject")),
};
