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
type Decision = (typeof DECISIONS)[number];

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

/** Every decision covers stopped drafts only: a running timer's minutes are not final yet. */
function stoppedDrafts({ userId, scope }: DraftScope): Prisma.Sql {
  return Prisma.sql`user_id = ${userId} AND state = ${DRAFT_STATE} AND started_at IS NULL AND ${scope}`;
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

/** One decision call: `batchId` is written on every decision row it records, and `now` is its decided_at. */
type DecisionWrite = DraftScope & { decision: Decision; now: Date; batchId: string; edit: DraftEdit };

/**
 * Appends one decision row per draft in scope, with a copy of its date, project, minutes and note after the decision
 * (and the minutes and note before it, for "changed"). Returns how many rows it wrote: entry_decisions has no trigger,
 * so the count is exact (unlike time_entries, where D1 also counts the entry_changes rows).
 */
function recordDecisions(prisma: PrismaClient, write: DecisionWrite): Promise<number> {
  const after = editedColumns(write.edit);
  const before = write.decision === "changed" ? Prisma.sql`minutes, note` : Prisma.sql`NULL, NULL`;
  return prisma.$executeRaw`INSERT INTO entry_decisions
    (id, user_id, entry_id, decision, date, project_id, minutes, note, minutes_before, note_before, batch_id, decided_at)
    SELECT lower(hex(randomblob(16))), user_id, id, ${write.decision}, ${after.date}, ${after.projectId},
      ${after.minutes}, ${after.note}, ${before}, ${write.batchId}, ${write.now}
    FROM time_entries WHERE ${stoppedDrafts(write)}`;
}

/**
 * The entries this call recorded a decision for. The draft filter is not run again: a draft logged or stopped after the
 * INSERT has no decision row in this batch, so it stays a draft.
 */
function recordedEntries(write: DecisionWrite): Prisma.Sql {
  return Prisma.sql`user_id = ${write.userId} AND id IN
    (SELECT entry_id FROM entry_decisions WHERE user_id = ${write.userId} AND batch_id = ${write.batchId})`;
}

/** Applies a recorded decision to the entries: "rejected" deletes them, the others confirm them with the edit. */
function applyDecision(prisma: PrismaClient, write: DecisionWrite): Promise<number> {
  const recorded = recordedEntries(write);
  if (write.decision === "rejected") return prisma.$executeRaw`DELETE FROM time_entries WHERE ${recorded}`;
  const after = editedColumns(write.edit);
  return prisma.$executeRaw`UPDATE time_entries SET date = ${after.date}, project_id = ${after.projectId},
    minutes = ${after.minutes}, note = ${after.note}, state = ${CONFIRMED_ONLY.state}, updated_at = ${write.now}
    WHERE ${recorded}`;
}

/**
 * Records the decision, then applies it to exactly the recorded entries, and returns how many drafts it covered. The D1
 * adapter runs a Prisma `$transaction` as separate statements anyway (adapter-d1 `startTransaction`), so the fixed order
 * and the batch id are the guarantee: a draft never changes without its decision row.
 */
async function decide(prisma: PrismaClient, write: DecisionWrite): Promise<number> {
  const covered = await recordDecisions(prisma, write);
  if (covered > 0) await applyDecision(prisma, write);
  return covered;
}

/** Why a decision on one id covered nothing: a running draft is BAD_REQUEST, anything else NOT_FOUND. */
async function oneDraftError(prisma: PrismaClient, userId: string, id: string): Promise<TRPCError> {
  const running = await prisma.timeEntry.findFirst({
    where: { id, user_id: userId, state: DRAFT_STATE, started_at: { not: null } },
    select: { id: true },
  });
  return running
    ? new TRPCError({ code: "BAD_REQUEST", message: TIMER_RUNNING })
    : new TRPCError({ code: "NOT_FOUND", message: DRAFT_GONE });
}

type AccountCtx = { prisma: PrismaClient; userId: string };

/** The scope of approveAll: no condition beyond the account's stopped drafts. */
const EVERY_DRAFT = Prisma.sql`1 = 1`;

/** Confirms every stopped draft of the account in scope, as they are; returns how many. */
async function approveMany(ctx: AccountCtx, scope: Prisma.Sql) {
  const write = {
    userId: ctx.userId,
    scope,
    decision: "approved" as const,
    now: new Date(),
    batchId: crypto.randomUUID(),
    edit: {},
  };
  return { approved: await decide(ctx.prisma, write) };
}

/** Decides on one draft of the account; NOT_FOUND when it is not a stopped draft of this account. */
async function decideOne(ctx: AccountCtx, write: { id: string; decision: Decision; edit?: DraftEdit }) {
  const covered = await decide(ctx.prisma, {
    userId: ctx.userId,
    scope: Prisma.sql`id = ${write.id}`,
    decision: write.decision,
    now: new Date(),
    batchId: crypto.randomUUID(),
    edit: write.edit ?? {},
  });
  if (covered === 0) throw await oneDraftError(ctx.prisma, ctx.userId, write.id);
  return { id: write.id, decision: write.decision };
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
        // batch_id only ties a decision call to its own write; it is not part of what the agent reads.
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

  /** Confirms one stopped draft as it is. */
  approveDraft: personProcedure
    .input(z.object({ id: idSchema }))
    .mutation(({ ctx, input }) => decideOne(ctx, { id: input.id, decision: "approved" })),

  /** Confirms every stopped draft on one date; returns how many. */
  approveDay: personProcedure
    .input(z.object({ date: dateSchema }))
    .mutation(({ ctx, input }) => approveMany(ctx, Prisma.sql`date = ${input.date}`)),

  /** Confirms every stopped draft of the account; returns how many. */
  approveAll: personProcedure.mutation(({ ctx }) => approveMany(ctx, EVERY_DRAFT)),

  /** Changes one stopped draft (project of this account, date, minutes, note) and confirms it, as "changed". */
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
      return decideOne(ctx, { id, decision: "changed", edit });
    }),

  /** Removes one stopped draft from the timesheet; its "rejected" decision row keeps a copy of it. */
  rejectDraft: personProcedure
    .input(z.object({ id: idSchema }))
    .mutation(({ ctx, input }) => decideOne(ctx, { id: input.id, decision: "rejected" })),
};
