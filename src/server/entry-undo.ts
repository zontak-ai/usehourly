/**
 * A deleted entry's signed copy, and bringing the entry back from it (Undo after the delete question). Nothing is kept
 * on the server: the delete answers with the row it removed, signed for this account, and Undo sends it back.
 */
import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import type { Session } from "next-auth";
import { z } from "zod";

import { isDemoSession } from "@/lib/demo";
import { deletedEntryToken, verifyDeletedEntryToken } from "@/lib/reminder-token";

import { refuseDelete } from "./billed-entry";
import { accountQuota, insertWithinQuota, QuotaInsertDuplicate } from "./quota-insert";

type UndoCtx = { prisma: PrismaClient; userId: string; session: Session | null };

/** A longer copy is refused. Above what the longest note (twice, as JSON text) and proof lines can take. */
const COPY_MAX_CHARS = 64_000;
/** A longer signature is refused; an HMAC-SHA256 in base64url has 43 characters. */
const SIGNATURE_MAX_CHARS = 64;

const CANNOT_RESTORE = "That entry can't be brought back.";
const PROJECT_DELETED = "This entry's project was deleted, so the entry can't be brought back.";
const TIMER_RUNNING = "A timer is already running. Stop it first.";
const LOGGED_AGAIN = "This time was logged again meanwhile, so there is nothing to bring back.";

/** What entry.restore takes: the copy and signature a delete answered with. */
export const restoreInput = z.object({
  copy: z.string().max(COPY_MAX_CHARS),
  signature: z.string().max(SIGNATURE_MAX_CHARS),
});

const nullableText = z.string().nullable();
/** The deleted row as the delete statement wrote it. Timestamps stay the stored text, so they come back unchanged. */
const copySchema = z.object({
  entry: z.object({
    id: z.string(),
    project_id: z.string(),
    date: z.string(),
    minutes: z.number().int(),
    note: z.string(),
    started_at: nullableText,
    created_at: z.string(),
    author_id: nullableText,
    retry_key: nullableText,
    logged_by: nullableText,
    logged_by_token_id: nullableText,
    state: z.string(),
    proof: nullableText,
  }),
  draft: z.object({
    drafted_date: nullableText,
    drafted_project_id: nullableText,
    drafted_minutes: z.number().int().nullable(),
    drafted_note: nullableText,
    decision: nullableText,
  }),
});

const deletedRowsSchema = z.array(z.object({ copy: z.string() }));

/**
 * Deletes one of the account's unbilled entries and answers with its signed copy; refuses like a delete without one.
 * One statement, so the copy is exactly the row that was removed. It is never retried.
 */
export async function deleteWithCopy(ctx: UndoCtx, id: string): Promise<z.infer<typeof restoreInput>> {
  // Checked before the delete, so an entry is never deleted without its copy.
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set, so the copy of a deleted entry cannot be signed.");
  // One JSON text, because the D1 adapter types a column by its first value; two objects, because D1 limits the
  // arguments of one function call.
  const rows = await ctx.prisma.$queryRaw`DELETE FROM time_entries
    WHERE id = ${id} AND user_id = ${ctx.userId} AND invoice_id IS NULL
    RETURNING json_object(
      'entry', json_object('id', id, 'project_id', project_id, 'date', date, 'minutes', minutes, 'note', note,
        'started_at', started_at, 'created_at', created_at, 'author_id', author_id, 'retry_key', retry_key,
        'logged_by', logged_by, 'logged_by_token_id', logged_by_token_id, 'state', state, 'proof', proof),
      'draft', json_object('drafted_date', drafted_date, 'drafted_project_id', drafted_project_id,
        'drafted_minutes', drafted_minutes, 'drafted_note', drafted_note, 'decision', decision)
    ) AS copy`;
  const [deleted] = deletedRowsSchema.parse(rows);
  if (!deleted) return refuseDelete(ctx, id);
  return { copy: deleted.copy, signature: await deletedEntryToken(secret, ctx.userId, deleted.copy) };
}

async function hasEntry({ prisma, userId }: UndoCtx, id: string): Promise<boolean> {
  return (await prisma.timeEntry.findFirst({ where: { id, user_id: userId }, select: { id: true } })) !== null;
}

async function hasProject({ prisma, userId }: UndoCtx, id: string): Promise<boolean> {
  return (await prisma.project.findFirst({ where: { id, user_id: userId }, select: { id: true } })) !== null;
}

/** The author to store: null when that account is gone, as the foreign key's SET NULL does. */
async function remainingAuthor({ prisma }: UndoCtx, authorId: string | null): Promise<string | null> {
  if (authorId === null) return null;
  const author = await prisma.authUser.findUnique({ where: { id: authorId }, select: { id: true } });
  return author?.id ?? null;
}

const projectDeleted = () => new TRPCError({ code: "NOT_FOUND", message: PROJECT_DELETED });

/**
 * Brings a deleted entry back from its signed copy, with its id, and answers that id. An entry the account already has
 * is answered as done, so a second Undo adds nothing. The row is written by one guarded insert.
 */
export async function restoreEntry(ctx: UndoCtx, { copy, signature }: z.infer<typeof restoreInput>) {
  const secret = process.env.AUTH_SECRET ?? "";
  if (!(await verifyDeletedEntryToken(secret, ctx.userId, copy, signature))) {
    throw new TRPCError({ code: "BAD_REQUEST", message: CANNOT_RESTORE });
  }
  const { entry, draft } = copySchema.parse(JSON.parse(copy));
  const restored = { id: entry.id };
  if (await hasEntry(ctx, entry.id)) return restored;
  if (!(await hasProject(ctx, entry.project_id))) throw projectDeleted();
  const author_id = await remainingAuthor(ctx, entry.author_id);
  try {
    await insertWithinQuota(
      ctx.prisma,
      "time_entries",
      { ...entry, ...draft, author_id, user_id: ctx.userId },
      accountQuota("time_entries", "entries", ctx.userId, isDemoSession(ctx.session)),
    );
  } catch (err) {
    // Another Undo of the same delete won, or something changed since the checks above.
    if (await hasEntry(ctx, entry.id)) return restored;
    if (err instanceof QuotaInsertDuplicate) {
      throw new TRPCError({ code: "CONFLICT", message: entry.started_at ? TIMER_RUNNING : LOGGED_AGAIN });
    }
    if (!(await hasProject(ctx, entry.project_id))) throw projectDeleted();
    throw err;
  }
  return restored;
}
