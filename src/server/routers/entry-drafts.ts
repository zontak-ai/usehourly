import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { ENTRY_GONE } from "@/lib/entry-gone";
import { errorCode } from "@/lib/error-code";
import type { MergeInput, MergePlan } from "@/lib/merge-entries";
import { NOTE_MAX, REASON_MAX } from "@/lib/notes";

import { billedLockMessage } from "../billed-entry";
import { type EntryOriginCtx, proofLines } from "../entry-origin";
import { MAX_ENTRY_MINUTES } from "../entry-time";
import { dateSchema, entryDaySchema } from "../schemas/dates";
import { personProcedure, protectedProcedure } from "../trpc";
import { CONFIRMED_ONLY } from "../unbilled";

/** time_entries.state of an assistant's entry that waits for the person (migration 0049). */
const DRAFT_STATE = "draft";
/** The state a merge gives the entries it removes; a trigger deletes them in that statement (migration 0052). */
const MERGED_STATE = "merged";

/** How far back `drafts` lists the recorded decisions (owner answer Q3, issue 873). */
const DECISION_WINDOW_DAYS = 14;
/** Most recorded decisions `drafts` lists. */
const DECISION_LIST_LIMIT = 50;
/** How far back `corrections` looks when the caller names no day. */
export const CORRECTION_WINDOW_DAYS = 30;
/** Most corrections one answer of `corrections` holds. */
export const CORRECTION_PAGE_LIMIT = 200;
/** How many corrections `corrections` answers with when the caller names no limit. */
export const CORRECTION_DEFAULT_LIMIT = 50;
/** What the person can decide on a draft, as stored in entry_decisions.decision. */
const DECISIONS = ["approved", "changed", "rejected"] as const;
const decisionSchema = z.enum(DECISIONS);
/** Everything entry_decisions.decision can hold: "reopened" is a token's change to approved time, not a decision. */
export const RECORDED_DECISIONS = [...DECISIONS, "reopened"] as const;
const recordedDecisionSchema = z.enum(RECORDED_DECISIONS);
/** The decisions an assistant can learn from: the draft was not approved as first logged. */
export const CORRECTIONS = ["changed", "rejected"] as const;
const correctionSchema = z.enum(CORRECTIONS);
/** The rows a decision returns: each entry decided on, and what was recorded for it. */
const decidedSchema = z.array(z.object({ id: z.string(), decision: decisionSchema }));

const MS_PER_DAY = 86_400_000;

const PERSON_ONLY = "Only you can approve or reject drafts, in the app.";
const DRAFT_GONE = "Draft not found.";
const DRAFT_CHANGED = "This draft changed. Check it again.";
const TIMER_RUNNING = "Stop the timer first.";
const ENTRY_CHANGED = "This entry changed while it was being saved. Try again.";

/** Most drafts one approveAll, approveDay or rejectMany call names. */
const SHOWN_LIST_LIMIT = 10_000;
/** Most drafts one page of `drafts` holds. */
export const DRAFT_PAGE_LIMIT = 100;

const idSchema = z.string().min(1).max(64);
/** A draft's `updated_at` as the page showed it. */
const updatedAtSchema = z.iso.datetime();
const minutesSchema = z.number().int().min(1).max(MAX_ENTRY_MINUTES);
/** A draft as the person saw it: its id and the version shown. */
const shownDraftSchema = z.object({ id: idSchema, updatedAt: updatedAtSchema });
const shownDraftsSchema = z.array(shownDraftSchema).max(SHOWN_LIST_LIMIT);
type ShownDraft = z.infer<typeof shownDraftSchema>;
/** Why the person rejects or changes a draft: their own words, so untrusted text. Empty text means no reason. */
const reasonSchema = z
  .string()
  .trim()
  .max(REASON_MAX)
  .transform((text) => text || undefined)
  .optional();

/** Where a page of `drafts` starts, as `<date>|<id>`. A place, not a row: it holds when that draft is gone. */
const draftCursorSchema = z
  .string()
  .max(100)
  .transform((text) => {
    const [date, ...id] = text.split("|");
    return { date, id: id.join("|") };
  })
  .pipe(z.object({ date: dateSchema, id: idSchema }));
const draftPageSchema = z.object({
  limit: z.number().int().min(1).max(DRAFT_PAGE_LIMIT),
  cursor: draftCursorSchema.optional(),
});

/** A decision on drafts: only the signed-in person makes one, so an assistant can never confirm its own work. */
const decisionProcedure = personProcedure(PERSON_ONLY);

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

/**
 * What the person does with the drafts in scope: reject them, or confirm them with these edits ({} = as they are).
 * `reason` is the person's own words; it is recorded only when the decision is "changed" or "rejected".
 */
type Verdict = { action: "reject" | DraftEdit; reason?: string };
const APPROVE: Verdict = { action: {} };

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
 * the entry can never differ. The reason goes the same way: the trigger entry_decisions_reason (migration 0055) moves it
 * from `decision_reason` to the record. A running draft can only be rejected: its minutes are not final yet. Count the
 * rows returned, never a write count (D1 adds the trigger rows), and never retry it.
 */
async function decide(prisma: PrismaClient, target: DraftScope, { action, reason }: Verdict) {
  const isRejection = action === "reject";
  const columns = isRejection ? Prisma.sql`decision = 'rejected'` : confirmedColumns(action);
  const stopped = isRejection ? Prisma.empty : Prisma.sql`AND started_at IS NULL`;
  const rows = await prisma.$queryRaw`UPDATE time_entries SET ${columns}, decision_reason = ${reason ?? null},
      updated_at = ${new Date()}
    WHERE ${draftsIn(target)} ${stopped} RETURNING id, decision`;
  return decidedSchema.parse(rows);
}

const waitingSchema = z.tuple([z.object({ running: z.number(), stopped: z.number() })]);

/** How many drafts in scope still wait: those with a running timer, and those without. */
async function countWaiting(prisma: PrismaClient, target: DraftScope) {
  const rows = await prisma.$queryRaw`SELECT COUNT(started_at) AS running, COUNT(*) - COUNT(started_at) AS stopped
    FROM time_entries WHERE ${draftsIn(target)}`;
  const [waiting] = waitingSchema.parse(rows);
  return waiting;
}

/**
 * Why a decision on one id covered nothing: a running draft is BAD_REQUEST, one that still waits is CONFLICT (it is not
 * the version the page showed), anything else NOT_FOUND. `target` names the draft by id alone.
 */
async function oneDraftError(prisma: PrismaClient, target: DraftScope): Promise<TRPCError> {
  const { running, stopped } = await countWaiting(prisma, target);
  if (running > 0) return new TRPCError({ code: "BAD_REQUEST", message: TIMER_RUNNING });
  return stopped > 0
    ? new TRPCError({ code: "CONFLICT", message: DRAFT_CHANGED })
    : new TRPCError({ code: "NOT_FOUND", message: DRAFT_GONE });
}

/** A new value for some of an entry's columns; `stopTimer` also ends its running timer. */
type EntryChange = DraftEdit & { stopTimer?: true };

type WriterCtx = AccountCtx & Pick<EntryOriginCtx, "loggedByTokenId">;

/** Whether this caller's changes to approved time need the person again: an access token's do. */
function needsApproval(ctx: WriterCtx): boolean {
  return ctx.loggedByTokenId !== undefined;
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
 * billed time). When that invoice was undone right after the refusal, it throws CONFLICT, so the caller can try again.
 * The UPDATE is never retried.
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
  if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: ENTRY_GONE });
  if (isChanged) return entry;
  const locked = await billedLockMessage(ctx, entry);
  if (locked) throw new TRPCError({ code: "BAD_REQUEST", message: locked });
  throw new TRPCError({ code: "CONFLICT", message: ENTRY_CHANGED });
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

/** An entry as it was read for `planMerge`, with its state and the invoice it was on. */
type PlannedEntry = MergeInput & { invoice_id: string | null; state: string };

/**
 * How many of the account's entries are still what `planMerge` read: same minutes, note, date, project and invoice, and
 * no running timer (planMerge refuses one). The entries are one JSON value, because D1 allows 100 bound values per query.
 * The person's merge compares the state too: it does not reopen, so when only one of two drafts is approved in between,
 * the other draft's time would become confirmed without a decision. A token's merge reopens the kept entry, so an
 * approval in between is harmless there and the state is left out.
 */
function countAsPlanned(ctx: WriterCtx, planned: readonly PlannedEntry[]): Prisma.Sql {
  const values = planned.map(({ id, minutes, note, date, project_id, invoice_id, state }) => ({
    id,
    minutes,
    note,
    date,
    project_id,
    invoice_id,
    state,
  }));
  const sameState = needsApproval(ctx)
    ? Prisma.empty
    : Prisma.sql`AND same.state = json_extract(planned.value, '$.state')`;
  return Prisma.sql`(SELECT COUNT(*) FROM json_each(${JSON.stringify(values)}) AS planned
    JOIN time_entries AS same ON same.id = json_extract(planned.value, '$.id')
    WHERE same.user_id = ${ctx.userId} AND same.started_at IS NULL
      AND same.minutes = json_extract(planned.value, '$.minutes') AND same.note = json_extract(planned.value, '$.note')
      AND same.date = json_extract(planned.value, '$.date')
      AND same.project_id = json_extract(planned.value, '$.project_id')
      AND same.invoice_id IS json_extract(planned.value, '$.invoice_id') ${sameState})`;
}

/**
 * Writes a planned merge: the kept entry gets the summed minutes and joined note, the others are removed. `planned` is
 * the entries as they were read for the plan, all on one invoice or on none. Every merge is one UPDATE: the trigger
 * time_entries_merged_away (migration 0052) deletes the others inside that statement, so an invoice made at the same
 * moment never bills a removed entry's minutes too. It changes nothing, and answers CONFLICT, when an entry is gone or
 * no longer what the plan summed (`countAsPlanned`). For an access token only, `assertTokenMayMerge` can refuse it, and
 * the kept entry becomes a draft again if the person approved it (see changeEntry).
 */
export async function mergeEntries(ctx: WriterCtx, plan: MergePlan, planned: readonly PlannedEntry[]): Promise<void> {
  const { keepId, deleteIds, minutes, note } = plan;
  const ids = [keepId, ...deleteIds];
  const isToken = needsApproval(ctx);
  if (isToken) await assertTokenMayMerge(ctx, ids, keepId, planned[0].invoice_id);
  const isKept = Prisma.sql`id = ${keepId}`;
  const isReopened = isToken ? reopens({ minutes, note }) : Prisma.sql`FALSE`;
  // The count reads no column of the outer row, so it is decided once for the whole statement.
  const rows = await ctx.prisma.$queryRaw`UPDATE time_entries SET
      minutes = CASE WHEN ${isKept} THEN ${minutes} ELSE minutes END,
      note = CASE WHEN ${isKept} THEN ${note} ELSE note END,
      state = CASE WHEN NOT ${isKept} THEN ${MERGED_STATE} WHEN ${isReopened} THEN ${DRAFT_STATE} ELSE state END,
      decision = CASE WHEN ${isKept} AND ${isReopened} THEN NULL ELSE decision END, updated_at = ${new Date()}
    WHERE user_id = ${ctx.userId} AND id IN (${Prisma.join(ids)})
      AND ${countAsPlanned(ctx, planned)} = ${ids.length}
    RETURNING id`;
  if (!changedSchema.parse(rows).some((r) => r.id === keepId)) {
    throw new TRPCError({ code: "CONFLICT", message: MERGE_CHANGED });
  }
}

/**
 * A timestamp as UTC text with milliseconds. Stored ones end in "Z" or "+00:00", so two are only comparable after this.
 */
export const momentOf = (timestamp: Prisma.Sql) => Prisma.sql`strftime('%Y-%m-%dT%H:%M:%f', ${timestamp})`;
const STORED_MOMENT = momentOf(Prisma.sql`updated_at`);

/**
 * The scope of a decision: only the named drafts still exactly as the page showed them. The list is one JSON value,
 * because D1 allows 100 bound values per query.
 */
function asShown(drafts: readonly ShownDraft[]): Prisma.Sql {
  return Prisma.sql`(id, ${STORED_MOMENT}) IN (
    SELECT json_extract(value, '$.id'), ${momentOf(Prisma.sql`json_extract(value, '$.updatedAt')`)}
    FROM json_each(${JSON.stringify(drafts)}))`;
}

/** Drafts as the person saw them; with `date` only those on that date. */
type NamedDrafts = { drafts: readonly ShownDraft[]; date?: string };

/**
 * Decides on the named drafts that are still at the version shown (`decide` leaves running ones out of an approval). Of
 * the named drafts that still wait, `running` counts those with a running timer and `changed` the others: they are no
 * longer what the person saw. One that is gone, already confirmed or of another account is in no count.
 */
async function decideMany(ctx: AccountCtx, { drafts, date }: NamedDrafts, verdict: Verdict) {
  const shown = asShown(drafts);
  const scope = date === undefined ? shown : Prisma.sql`${shown} AND date = ${date}`;
  const decided = await decide(ctx.prisma, { userId: ctx.userId, scope }, verdict);
  const ids = JSON.stringify(drafts.map((d) => d.id));
  const named = Prisma.sql`id IN (SELECT value FROM json_each(${ids}))`;
  const { running, stopped } = await countWaiting(ctx.prisma, { userId: ctx.userId, scope: named });
  return { decided: decided.length, running, changed: stopped };
}

/** Confirms the named drafts as they are. */
async function approveMany(ctx: AccountCtx, named: NamedDrafts) {
  const { decided, ...waiting } = await decideMany(ctx, named, APPROVE);
  return { approved: decided, ...waiting };
}

/**
 * Decides on one draft of the account and answers with the decision as recorded; `oneDraftError` when none was covered.
 * It covers the draft only while its stored `updated_at` equals `updatedAt`, the version the person saw.
 */
async function decideOne(ctx: AccountCtx, shown: ShownDraft, verdict: Verdict) {
  const [decided] = await decide(ctx.prisma, { userId: ctx.userId, scope: asShown([shown]) }, verdict);
  if (!decided) throw await oneDraftError(ctx.prisma, { userId: ctx.userId, scope: Prisma.sql`id = ${shown.id}` });
  return decided;
}

/** The account's drafts with their `proof` as stored: all of them in the page's order, or one page by date, then id. */
async function readDrafts({ prisma, userId }: AccountCtx, page: z.infer<typeof draftPageSchema> | undefined) {
  const from = page?.cursor;
  const rows = await prisma.timeEntry.findMany({
    where: {
      user_id: userId,
      state: DRAFT_STATE,
      ...(from && { OR: [{ date: { gt: from.date } }, { date: from.date, id: { gte: from.id } }] }),
    },
    orderBy: page ? [{ date: "asc" }, { id: "asc" }] : [{ date: "asc" }, { created_at: "asc" }],
    // One extra row says whether another page follows, and where it starts.
    ...(page && { take: page.limit + 1 }),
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
  });
  if (!page || rows.length <= page.limit) return { drafts: rows, nextCursor: null };
  const next = rows[page.limit];
  return { drafts: rows.slice(0, page.limit), nextCursor: `${next.date}|${next.id}` };
}

const daysBack = (days: number) => new Date(Date.now() - days * MS_PER_DAY);

/** Which recorded decisions to read: from `since` on, at most `limit`; all kinds and projects unless named. */
type DecisionFilter = { since: Date; limit: number; decisions?: readonly string[]; projectId?: string };

/** The account's recorded decisions, newest first. */
function readDecisions({ prisma, userId }: AccountCtx, { since, limit, decisions, projectId }: DecisionFilter) {
  return prisma.entryDecision.findMany({
    where: {
      user_id: userId,
      decided_at: { gte: since },
      ...(decisions && { decision: { in: [...decisions] } }),
      ...(projectId !== undefined && { project_id: projectId }),
    },
    orderBy: [{ decided_at: "desc" }, { id: "asc" }],
    take: limit,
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
      reason: true,
    },
  });
}

/** Reads the account's projects and returns how to name one: "Client / Project", or null when it is deleted since. */
async function readProjectLabels({ prisma, userId }: AccountCtx) {
  const projects = await prisma.project.findMany({
    where: { user_id: userId },
    select: { id: true, name: true, client: { select: { name: true } } },
  });
  const labels = new Map(projects.map((p) => [p.id, `${p.client.name} / ${p.name}`]));
  return (projectId: string) => labels.get(projectId) ?? null;
}

/** The person's decisions on assistant drafts (approve, edit then approve, reject), and the list of drafts and records. */
export const draftProcedures = {
  /**
   * The account's drafts (oldest day first) and what was recorded in the last DECISION_WINDOW_DAYS days, newest first, at
   * most DECISION_LIST_LIMIT: the person's decisions, and "reopened" for a token's change to approved time. `project` and
   * `project_before` are "Client / Project", or null for a project deleted since. A draft's `proof` is its lines,
   * `started_at` is set while its timer runs, and `updated_at` names the version an approval confirms. Without input it
   * returns every draft. With `limit` it returns one page: pass the previous answer's `nextCursor` as `cursor` until it is
   * null; `recent` comes with the first page only. A read, so the assistant may call it (MCP list_drafts).
   */
  drafts: protectedProcedure.input(draftPageSchema.optional()).query(async ({ ctx, input }) => {
    const recentOnly = { since: daysBack(DECISION_WINDOW_DAYS), limit: DECISION_LIST_LIMIT };
    const [{ drafts, nextCursor }, decisions, labelOf] = await Promise.all([
      readDrafts(ctx, input),
      input?.cursor ? [] : readDecisions(ctx, recentOnly),
      readProjectLabels(ctx),
    ]);
    return {
      drafts: drafts.map((d) => ({ ...d, proof: proofLines(d.proof), project: labelOf(d.project_id) })),
      nextCursor,
      // Rows written by a later version may hold a decision this one does not know: parse, never trust (E2).
      recent: decisions.map(({ reason: _reason, ...d }) => ({
        ...d,
        decision: recordedDecisionSchema.parse(d.decision),
        project: labelOf(d.project_id),
        project_before: d.project_id_before === null ? null : labelOf(d.project_id_before),
      })),
    };
  }),

  /**
   * The drafts the person rejected, and those approved with other values than first logged, newest decision first.
   * `since` is a day in UTC and compares with the time of the decision, not with the entry's date. `projectId` compares
   * with the project on the record. The *_before values are the draft as first logged and the *_after ones the entry as
   * approved (null for a rejected draft); the difference can hold an assistant's own later edits. `reason` is the
   * person's text. A read, so the assistant may call it (MCP list_corrections).
   */
  corrections: protectedProcedure
    .input(
      z.object({
        since: dateSchema.optional(),
        projectId: idSchema.optional(),
        limit: z.number().int().min(1).max(CORRECTION_PAGE_LIMIT).default(CORRECTION_DEFAULT_LIMIT),
      }),
    )
    .query(async ({ ctx, input: { since, projectId, limit } }) => {
      const from = since === undefined ? daysBack(CORRECTION_WINDOW_DAYS) : new Date(`${since}T00:00:00.000Z`);
      const [rows, labelOf] = await Promise.all([
        readDecisions(ctx, { since: from, limit, decisions: CORRECTIONS, projectId }),
        readProjectLabels(ctx),
      ]);
      return rows.map(({ entry_id, date, decided_at, reason, ...d }) => {
        const decision = correctionSchema.parse(d.decision);
        const isRejected = decision === "rejected";
        return {
          entry_id,
          date,
          project: labelOf(d.project_id),
          decision,
          // A rejected record holds the draft as first logged in its own values (migration 0051).
          minutes_before: isRejected ? d.minutes : d.minutes_before,
          note_before: isRejected ? d.note : d.note_before,
          minutes_after: isRejected ? null : d.minutes,
          note_after: isRejected ? null : d.note,
          reason,
          decided_at,
        };
      });
    }),

  /**
   * Confirms one stopped draft as it is: "changed" when it was edited since the assistant logged it, else "approved".
   * `updatedAt` is the draft's `updated_at` as the person saw it: a draft changed since then answers CONFLICT.
   */
  approveDraft: decisionProcedure.input(shownDraftSchema).mutation(({ ctx, input }) => decideOne(ctx, input, APPROVE)),

  /**
   * Confirms the named drafts (what the person saw, each with its `updated_at`) that are on one date, stopped and not
   * changed since. Answers how many it confirmed, and how many named ones still run or changed (`decideMany`).
   */
  approveDay: decisionProcedure
    .input(z.object({ date: dateSchema, drafts: shownDraftsSchema }))
    .mutation(({ ctx, input }) => approveMany(ctx, input)),

  /** Like approveDay, for named drafts on any date; an empty list confirms nothing. */
  approveAll: decisionProcedure
    .input(z.object({ drafts: shownDraftsSchema }))
    .mutation(({ ctx, input }) => approveMany(ctx, input)),

  /**
   * Changes one stopped draft (project of this account, date, minutes, note) and confirms it: "changed", or "approved"
   * when the result equals what the assistant first logged. `updatedAt` is the version the person edited: a draft changed
   * since then answers CONFLICT and nothing is stored. `reason` is recorded with "changed" and dropped with "approved".
   */
  editAndApprove: decisionProcedure
    .input(
      shownDraftSchema.extend({
        projectId: idSchema.optional(),
        date: entryDaySchema.optional(),
        minutes: minutesSchema.optional(),
        note: z.string().trim().max(NOTE_MAX).optional(),
        reason: reasonSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, updatedAt, reason, ...edit } = input;
      if (edit.projectId) {
        const project = await ctx.prisma.project.findFirst({ where: { id: edit.projectId, user_id: ctx.userId } });
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Project not found." });
      }
      return decideOne(ctx, { id, updatedAt }, { action: edit, reason });
    }),

  /**
   * Removes one draft from the timesheet; its "rejected" decision row keeps a copy of the draft as first logged, and the
   * reason. `updatedAt` is the version the person saw: a draft changed since then answers CONFLICT, one whose timer was
   * resumed since BAD_REQUEST, and it stays. A draft that already ran at that version can be rejected.
   */
  rejectDraft: decisionProcedure
    .input(shownDraftSchema.extend({ reason: reasonSchema }))
    .mutation(({ ctx, input: { reason, ...shown } }) => decideOne(ctx, shown, { action: "reject", reason })),

  /**
   * Removes the named drafts that are still at the version shown, each recorded with the same reason. Answers how many
   * it rejected, and how many named ones still wait because they run or changed (`decideMany`).
   */
  rejectMany: decisionProcedure
    .input(z.object({ drafts: shownDraftsSchema, reason: reasonSchema }))
    .mutation(async ({ ctx, input: { drafts, reason } }) => {
      const { decided, ...waiting } = await decideMany(ctx, { drafts }, { action: "reject", reason });
      return { rejected: decided, ...waiting };
    }),
};
