import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { ENTRY_GONE } from "@/lib/entry-gone";
import { errorCode } from "@/lib/error-code";
import { feature } from "@/lib/features";
import type { MergePlan } from "@/lib/merge-entries";
import { NOTE_MAX } from "@/lib/notes";

import { billedLockMessage } from "../billed-entry";
import { type EntryOriginCtx, proofLines } from "../entry-origin";
import { MAX_ENTRY_MINUTES } from "../entry-time";
import { dateSchema } from "../schemas/dates";
import { featureProcedure } from "../trpc";
import { CONFIRMED_ONLY } from "../unbilled";

/** time_entries.state of an assistant's entry that waits for the person (migration 0049). */
const DRAFT_STATE = "draft";
/** The state a token's merge gives the entries it removes; a trigger deletes them in that statement (migration 0052). */
const MERGED_STATE = "merged";

/** How far back `drafts` lists the recorded decisions (owner answer Q3, issue 873). */
const DECISION_WINDOW_DAYS = 14;
/** Most recorded decisions `drafts` lists. */
const DECISION_LIST_LIMIT = 50;
/** What the person can decide on a draft, as stored in entry_decisions.decision. */
const DECISIONS = ["approved", "changed", "rejected"] as const;
const decisionSchema = z.enum(DECISIONS);
/** Everything entry_decisions.decision can hold: "reopened" is a token's change to approved time, not a decision. */
export const RECORDED_DECISIONS = [...DECISIONS, "reopened"] as const;
const recordedDecisionSchema = z.enum(RECORDED_DECISIONS);
/** The rows a decision returns: each entry decided on, and what was recorded for it. */
const decidedSchema = z.array(z.object({ id: z.string(), decision: decisionSchema }));

const MS_PER_DAY = 86_400_000;

const PERSON_ONLY = "Only you can approve or reject drafts, in the app.";
const DRAFT_GONE = "Draft not found.";
const DRAFT_CHANGED = "This draft changed. Check it again.";
const TIMER_RUNNING = "Stop the timer first.";

/** Most drafts one approveAll call names. */
const APPROVE_LIST_LIMIT = 10_000;

const idSchema = z.string().min(1).max(64);
/** A draft's `updated_at` as the page showed it. */
const updatedAtSchema = z.iso.datetime();
const minutesSchema = z.number().int().min(1).max(MAX_ENTRY_MINUTES);

/**
 * A decision procedure: agentInbox on, and a signed-in person only. Every MCP call carries its access token's id
 * (mcp/tools/core.ts `callerFor`) and a browser call never does, so an assistant can never confirm its own work.
 */
const personProcedure = featureProcedure("agentInbox").use(({ ctx, next }) => {
  if (ctx.loggedByTokenId !== undefined) throw new TRPCError({ code: "FORBIDDEN", message: PERSON_ONLY });
  return next();
});

type AccountCtx = { prisma: PrismaClient; userId: string };

/** New values for one entry (the person's editAndApprove, or a changeEntry); every unset value keeps the entry's own. */
type DraftEdit = { projectId?: string; date?: string; minutes?: number; note?: string };

/** Which of the account's drafts one decision covers. */
type DraftScope = { userId: string; scope: Prisma.Sql };

/** The account's drafts in scope, running ones included. */
function draftsIn({ userId, scope }: DraftScope): Prisma.Sql {
  return Prisma.sql`user_id = ${userId} AND state = ${DRAFT_STATE} AND ${scope}`;
}

/** The entry's columns after an edit: the edit's value where set, else the entry's own. */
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

/** How many drafts are in scope, running ones included. */
async function countDrafts(prisma: PrismaClient, target: DraftScope): Promise<number> {
  const rows = await prisma.$queryRaw<unknown[]>`SELECT id FROM time_entries WHERE ${draftsIn(target)}`;
  return rows.length;
}

/** How many drafts in scope have a running timer. */
function countRunning(prisma: PrismaClient, { userId, scope }: DraftScope): Promise<number> {
  return countDrafts(prisma, { userId, scope: Prisma.sql`${scope} AND started_at IS NOT NULL` });
}

/**
 * Why a decision on one id covered nothing: a running draft is BAD_REQUEST, one that still waits is CONFLICT (it is not
 * the version the page showed), anything else NOT_FOUND. `target` names the draft by id alone.
 */
async function oneDraftError(prisma: PrismaClient, target: DraftScope): Promise<TRPCError> {
  if ((await countRunning(prisma, target)) > 0) return new TRPCError({ code: "BAD_REQUEST", message: TIMER_RUNNING });
  return (await countDrafts(prisma, target)) > 0
    ? new TRPCError({ code: "CONFLICT", message: DRAFT_CHANGED })
    : new TRPCError({ code: "NOT_FOUND", message: DRAFT_GONE });
}

/** A new value for some of an entry's columns; `stopTimer` also ends its running timer. */
type EntryChange = DraftEdit & { stopTimer?: true };

type WriterCtx = AccountCtx & Pick<EntryOriginCtx, "loggedByTokenId">;

/** Whether this caller's changes to approved time need the person again: an access token's do while agentInbox is on. */
function needsApproval(ctx: WriterCtx): boolean {
  return ctx.loggedByTokenId !== undefined && feature("agentInbox");
}

/**
 * True for a row the person approved whose date, project, minutes or note really differ after the edit. It is decided
 * inside the UPDATE, never read first: an approval in between would keep the token's change confirmed.
 */
function reopens(edit: DraftEdit): Prisma.Sql {
  const after = editedColumns(edit);
  return Prisma.sql`(state = ${CONFIRMED_ONLY.state} AND decision IS NOT NULL
    AND (${after.date} IS NOT date OR ${after.projectId} IS NOT project_id
      OR ${after.minutes} IS NOT minutes OR ${after.note} IS NOT note))`;
}

/** Rows a raw `RETURNING id` answers with. */
const changedSchema = z.array(z.object({ id: z.string() }));

/**
 * Changes one of the account's entries and returns it as stored. When an access token changes an entry the person
 * approved, the same UPDATE makes it a draft again, and the trigger time_entries_draft_reopened (migration 0052) records
 * what was approved and what the token changed. Throws NOT_FOUND when the entry is gone, and BAD_REQUEST naming the
 * invoice when a token changes approved time that is billed (a draft on an invoice could be rejected, which deletes
 * billed time). The UPDATE is never retried.
 */
export async function changeEntry<I extends Prisma.TimeEntryInclude>(
  ctx: WriterCtx,
  id: string,
  change: EntryChange,
  relations?: I,
) {
  // Left out = the bare row. The cast keeps the relations in the return type for callers that ask for them.
  const include = relations as I;
  const { stopTimer, ...edit } = change;
  const where = { id, user_id: ctx.userId };
  if (!needsApproval(ctx)) {
    const data = {
      ...(edit.projectId !== undefined && { project_id: edit.projectId }),
      ...(edit.date !== undefined && { date: edit.date }),
      ...(edit.minutes !== undefined && { minutes: edit.minutes }),
      ...(edit.note !== undefined && { note: edit.note }),
      ...(stopTimer && { started_at: null }),
    };
    try {
      return await ctx.prisma.timeEntry.update({ where, data, include });
    } catch (e) {
      // Deleted in another tab or on another device after the caller read it (Sentinel, 2026-11-08: a 500).
      if (errorCode(e) === "P2025") throw new TRPCError({ code: "NOT_FOUND", message: ENTRY_GONE });
      throw e;
    }
  }
  const after = editedColumns(edit);
  const isReopened = reopens(edit);
  const rows = await ctx.prisma.$queryRaw`UPDATE time_entries SET date = ${after.date}, project_id = ${after.projectId},
      minutes = ${after.minutes}, note = ${after.note}, ${stopTimer ? Prisma.sql`started_at = NULL,` : Prisma.empty}
      state = CASE WHEN ${isReopened} THEN ${DRAFT_STATE} ELSE state END,
      decision = CASE WHEN ${isReopened} THEN NULL ELSE decision END, updated_at = ${new Date()}
    WHERE id = ${id} AND user_id = ${ctx.userId} AND NOT (${isReopened} AND invoice_id IS NOT NULL) RETURNING id`;
  const isChanged = changedSchema.parse(rows).length > 0;
  const entry = await ctx.prisma.timeEntry.findFirst({ where, include });
  if (isChanged && entry) return entry;
  const locked = entry && (await billedLockMessage(ctx, entry));
  if (locked) throw new TRPCError({ code: "BAD_REQUEST", message: locked });
  throw new TRPCError({ code: "NOT_FOUND", message: ENTRY_GONE });
}

const APPROVED_INTO_OTHER =
  "Some of these entries were approved by the person, so they can't be merged into one that was not. Put an approved entry first.";
const MERGE_CHANGED = "Some of these entries changed while they were being merged. Check them and try again.";

/** What decides whether a token may merge; `decision` is @ignore in Prisma, so it is read with raw SQL. */
const mergeRowSchema = z.array(z.object({ id: z.string(), state: z.string(), decision: z.string().nullable() }));

/**
 * Refuses a token's merge that would put approved or waiting time into an entry that never was a draft (it has no
 * approval to take back), or that would change approved time on an invoice. Safe before the write: an entry that never
 * was a draft stays so, and one that was always has state 'draft' or a decision.
 */
async function assertTokenMayMerge(ctx: AccountCtx, ids: string[], keepId: string, invoiceId: string | null) {
  const rows = mergeRowSchema.parse(
    await ctx.prisma.$queryRaw`SELECT id, state, decision FROM time_entries
      WHERE user_id = ${ctx.userId} AND id IN (${Prisma.join(ids)})`,
  );
  const wasDraft = (row: { state: string; decision: string | null }) =>
    row.state === DRAFT_STATE || row.decision !== null;
  const kept = rows.find((r) => r.id === keepId);
  if (kept && !wasDraft(kept) && rows.some((r) => r.id !== keepId && wasDraft(r))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: APPROVED_INTO_OTHER });
  }
  const locked = kept?.decision ? await billedLockMessage(ctx, { invoice_id: invoiceId }) : null;
  if (locked) throw new TRPCError({ code: "BAD_REQUEST", message: locked });
}

/**
 * Writes a planned merge: the kept entry gets the summed minutes and joined note, the others are removed. `invoiceId` is
 * the invoice all of them were on when read, or null. The person's merge updates the kept entry first, so a failure
 * part-way never loses time. An access token's merge is one UPDATE: the kept entry becomes a draft again if the person
 * approved it (see changeEntry), and the trigger time_entries_merged_away (migration 0052) deletes the others inside that
 * statement, so an invoice made at the same moment never bills a removed entry's minutes too. It changes nothing, and
 * answers CONFLICT, when an entry is gone or its invoice changed since it was read.
 */
export async function mergeEntries(ctx: WriterCtx, plan: MergePlan, invoiceId: string | null): Promise<void> {
  const { keepId, deleteIds, minutes, note } = plan;
  if (!needsApproval(ctx)) {
    await ctx.prisma.timeEntry.update({ where: { id: keepId, user_id: ctx.userId }, data: { minutes, note } });
    await ctx.prisma.timeEntry.deleteMany({ where: { id: { in: deleteIds }, user_id: ctx.userId } });
    return;
  }
  const ids = [keepId, ...deleteIds];
  await assertTokenMayMerge(ctx, ids, keepId, invoiceId);
  const isKept = Prisma.sql`id = ${keepId}`;
  const isReopened = reopens({ minutes, note });
  // The count reads no column of the outer row, so it is decided once for the whole statement. At most 20 ids, used
  // twice, stay under D1's 100 bound values.
  const rows = await ctx.prisma.$queryRaw`UPDATE time_entries SET
      minutes = CASE WHEN ${isKept} THEN ${minutes} ELSE minutes END,
      note = CASE WHEN ${isKept} THEN ${note} ELSE note END,
      state = CASE WHEN NOT ${isKept} THEN ${MERGED_STATE} WHEN ${isReopened} THEN ${DRAFT_STATE} ELSE state END,
      decision = CASE WHEN ${isKept} AND ${isReopened} THEN NULL ELSE decision END, updated_at = ${new Date()}
    WHERE user_id = ${ctx.userId} AND id IN (${Prisma.join(ids)})
      AND (SELECT COUNT(*) FROM time_entries AS same WHERE same.user_id = ${ctx.userId}
        AND same.id IN (${Prisma.join(ids)}) AND same.invoice_id IS ${invoiceId}) = ${ids.length}
    RETURNING id`;
  if (!changedSchema.parse(rows).some((r) => r.id === keepId)) {
    throw new TRPCError({ code: "CONFLICT", message: MERGE_CHANGED });
  }
}

/** The scope of approveAll without a list: no condition beyond the account's drafts. */
const EVERY_DRAFT = Prisma.sql`1 = 1`;

/**
 * A timestamp as UTC text with milliseconds. Stored ones end in "Z" or "+00:00", so two are only comparable after this.
 */
const momentOf = (timestamp: Prisma.Sql) => Prisma.sql`strftime('%Y-%m-%dT%H:%M:%f', ${timestamp})`;
const STORED_MOMENT = momentOf(Prisma.sql`updated_at`);

/**
 * The scope of approveAll with a list: only the drafts still exactly as the page showed them. The list is one JSON value,
 * because D1 allows 100 bound values per query.
 */
function asShown(drafts: readonly { id: string; updatedAt: string }[]): Prisma.Sql {
  return Prisma.sql`(id, ${STORED_MOMENT}) IN (
    SELECT json_extract(value, '$.id'), ${momentOf(Prisma.sql`json_extract(value, '$.updatedAt')`)}
    FROM json_each(${JSON.stringify(drafts)}))`;
}

/** Confirms every stopped draft of the account in scope, as they are; `running` counts those left with a running timer. */
async function approveMany(ctx: AccountCtx, scope: Prisma.Sql) {
  const target = { userId: ctx.userId, scope };
  const approved = await decide(ctx.prisma, target, {});
  return { approved: approved.length, running: await countRunning(ctx.prisma, target) };
}

/**
 * Decides on one draft of the account and answers with the decision as recorded; `oneDraftError` when none was covered.
 * With `updatedAt` it covers the draft only while its stored `updated_at` equals it.
 */
async function decideOne(ctx: AccountCtx, { id, updatedAt }: { id: string; updatedAt?: string }, verdict: Verdict) {
  const byId = { userId: ctx.userId, scope: Prisma.sql`id = ${id}` };
  const target = updatedAt === undefined ? byId : { ...byId, scope: asShown([{ id, updatedAt }]) };
  const [decided] = await decide(ctx.prisma, target, verdict);
  if (!decided) throw await oneDraftError(ctx.prisma, byId);
  return decided;
}

/** The person's decisions on assistant drafts (approve, edit then approve, reject), and the list of drafts and records. */
export const draftProcedures = {
  /**
   * The account's drafts (oldest day first) and what was recorded in the last DECISION_WINDOW_DAYS days, newest first, at
   * most DECISION_LIST_LIMIT: the person's decisions, and "reopened" for a token's change to approved time. `project` and
   * `project_before` are "Client / Project", or null for a project deleted since. A draft's `proof` is its lines,
   * `started_at` is set while its timer runs, and `updated_at` names the version an approval confirms (approveDraft,
   * approveAll). A read, so the assistant may call it (MCP list_drafts).
   */
  drafts: featureProcedure("agentInbox").query(async ({ ctx }) => {
    const since = new Date(Date.now() - DECISION_WINDOW_DAYS * MS_PER_DAY);
    const [drafts, decisions, projects] = await Promise.all([
      ctx.prisma.timeEntry.findMany({
        where: { user_id: ctx.userId, state: DRAFT_STATE },
        orderBy: [{ date: "asc" }, { created_at: "asc" }],
        select: {
          id: true,
          date: true,
          project_id: true,
          minutes: true,
          note: true,
          proof: true,
          started_at: true,
          updated_at: true,
        },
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
          date_before: true,
          project_id_before: true,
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
      drafts: drafts.map((d) => ({ ...d, proof: proofLines(d.proof), project: labelOf(d.project_id) })),
      // Rows written by a later version may hold a decision this one does not know: parse, never trust (E2).
      recent: decisions.map((d) => ({
        ...d,
        decision: recordedDecisionSchema.parse(d.decision),
        project: labelOf(d.project_id),
        project_before: d.project_id_before === null ? null : labelOf(d.project_id_before),
      })),
    };
  }),

  /**
   * Confirms one stopped draft as it is: "changed" when it was edited since the assistant logged it, else "approved".
   * `updatedAt` is the draft's `updated_at` as the person saw it: a draft changed since then answers CONFLICT.
   */
  approveDraft: personProcedure
    .input(z.object({ id: idSchema, updatedAt: updatedAtSchema.optional() }))
    .mutation(({ ctx, input }) => decideOne(ctx, input, {})),

  /** Confirms every stopped draft on one date; returns how many, and how many still run. */
  approveDay: personProcedure
    .input(z.object({ date: dateSchema }))
    .mutation(({ ctx, input }) => approveMany(ctx, Prisma.sql`date = ${input.date}`)),

  /**
   * Confirms every stopped draft of the account; returns how many, and how many still run. With `drafts` (what the person
   * saw, each with its `updated_at`) it covers only those that did not change since; an empty list confirms nothing.
   */
  approveAll: personProcedure
    .input(
      z
        .object({
          drafts: z.array(z.object({ id: idSchema, updatedAt: updatedAtSchema })).max(APPROVE_LIST_LIMIT),
        })
        .optional(),
    )
    .mutation(({ ctx, input }) => approveMany(ctx, input ? asShown(input.drafts) : EVERY_DRAFT)),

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
      return decideOne(ctx, { id }, edit);
    }),

  /**
   * Removes one draft from the timesheet, also while its timer runs; its "rejected" decision row keeps a copy of the
   * draft as first logged.
   */
  rejectDraft: personProcedure
    .input(z.object({ id: idSchema }))
    .mutation(({ ctx, input }) => decideOne(ctx, input, "reject")),
};
