import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

import { type InvoiceCreditInput, MAX_PENDING_CREDITS } from "@/lib/invoice-credits";
import { logError } from "@/lib/log";

import { undoInvoice } from "./unbilled";

type Db = PrismaClient;

/** What a client's pending credit looks like to the browser. */
const PENDING_FIELDS = { id: true, amount_cents: true, reason: true, created_at: true } as const;

const USED_ELSEWHERE = "That credit from earlier was already used or removed. Reload the page and try again.";

/** What `settleClientCredits` needs: the new invoice, the credits it used and the part that did not fit. */
export type CreditSettlement = {
  invoiceId: string;
  invoiceNumber: string;
  clientId: string;
  usedIds: string[];
  leftoverCents: number;
};

async function assertOwnClient(db: Db, userId: string, clientId: string): Promise<void> {
  const client = await db.client.findFirst({ where: { id: clientId, user_id: userId }, select: { id: true } });
  if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found." });
}

/** The client's pending credits, oldest first. NOT_FOUND for a client that is not the caller's. */
export async function pendingCredits(db: Db, userId: string, clientId: string) {
  await assertOwnClient(db, userId, clientId);
  const rows = await db.clientCredit.findMany({
    where: { user_id: userId, client_id: clientId, used_invoice_id: null },
    select: PENDING_FIELDS,
    orderBy: [{ created_at: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, amountCents: r.amount_cents, reason: r.reason, createdAt: r.created_at }));
}

/** Keeps a credit on the client for its next invoice. Refuses the 11th pending one (BAD_REQUEST). */
export async function addClientCredit(
  db: Db,
  userId: string,
  credit: { clientId: string; amountCents: number; reason: string },
): Promise<{ id: string }> {
  await assertOwnClient(db, userId, credit.clientId);
  const held = await db.clientCredit.count({
    where: { user_id: userId, client_id: credit.clientId, used_invoice_id: null },
  });
  if (held >= MAX_PENDING_CREDITS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `A client can hold up to ${MAX_PENDING_CREDITS} credits. Use some on an invoice first.`,
    });
  }
  return db.clientCredit.create({
    data: { user_id: userId, client_id: credit.clientId, amount_cents: credit.amountCents, reason: credit.reason },
    select: { id: true },
  });
}

/** Deletes a pending credit. A used credit, or one of another account, is NOT_FOUND and stays. */
export async function removeClientCredit(db: Db, userId: string, id: string): Promise<void> {
  const { count } = await db.clientCredit.deleteMany({ where: { id, user_id: userId, used_invoice_id: null } });
  if (count === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Credit not found." });
}

/**
 * Replaces the amount and reason of every credit that names a pending credit with the stored ones (the browser's are
 * never trusted). Returns the credits to price and the ids they use. Reads only. A row that is missing, belongs to
 * another client or account, or is already used is BAD_REQUEST, and nothing is written.
 */
export async function resolvePendingCredits(
  db: Db,
  userId: string,
  opts: { clientId: string; credits: InvoiceCreditInput[] },
): Promise<{ credits: InvoiceCreditInput[]; usedIds: string[] }> {
  const usedIds = opts.credits.flatMap((c) => (c.pendingCreditId ? [c.pendingCreditId] : []));
  if (usedIds.length === 0) return { credits: opts.credits, usedIds };
  const rows = await db.clientCredit.findMany({
    where: { id: { in: usedIds }, user_id: userId, client_id: opts.clientId, used_invoice_id: null },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const credits = opts.credits.map((c) => {
    if (!c.pendingCreditId) return c;
    const row = byId.get(c.pendingCreditId);
    if (!row) throw new TRPCError({ code: "BAD_REQUEST", message: USED_ELSEWHERE });
    return { ...c, amountCents: row.amount_cents, reason: row.reason };
  });
  return { credits, usedIds };
}

/**
 * Marks the credits an invoice used and keeps what did not fit as a new pending credit. Writes only; returns how many
 * credits now carry the invoice id, read back from the rows (like `countMarked`, not D1's write count). When fewer
 * than `usedIds` were marked it stops before the leftover.
 */
export async function settleClientCredits(db: Db, userId: string, settle: CreditSettlement): Promise<number> {
  let marked = 0;
  if (settle.usedIds.length > 0) {
    await db.clientCredit.updateMany({
      where: { user_id: userId, id: { in: settle.usedIds }, used_invoice_id: null },
      data: { used_invoice_id: settle.invoiceId },
    });
    marked = await db.clientCredit.count({ where: { user_id: userId, used_invoice_id: settle.invoiceId } });
    if (marked < settle.usedIds.length) return marked;
  }
  if (settle.leftoverCents > 0) {
    await db.clientCredit.create({
      data: {
        user_id: userId,
        client_id: settle.clientId,
        amount_cents: settle.leftoverCents,
        reason: `Left over from invoice ${settle.invoiceNumber}`,
        from_invoice_id: settle.invoiceId,
      },
    });
  }
  return marked;
}

/** Gives the credits an invoice used back to pending and deletes the leftover it made. */
export async function undoClientCredits(db: Db, userId: string, invoiceId: string): Promise<void> {
  await db.clientCredit.updateMany({
    where: { user_id: userId, used_invoice_id: invoiceId },
    data: { used_invoice_id: null },
  });
  await db.clientCredit.deleteMany({ where: { user_id: userId, from_invoice_id: invoiceId } });
}

/** Takes the new invoice back, credits first, then `undoInvoice`. A failed undo is logged; the caller rethrows. */
async function takeBack(db: Db, userId: string, invoiceId: string): Promise<void> {
  try {
    await undoClientCredits(db, userId, invoiceId);
    await undoInvoice(db, userId, invoiceId);
  } catch (undoErr) {
    logError("client_credit_undo_failed", undoErr, { userId, invoiceId });
  }
}

/**
 * Settles the credits of a just-created invoice. D1 has no real transactions, so this is the rollback: when fewer
 * credits were marked than the invoice uses (another invoice took one first), or any write throws, the credits and the
 * invoice are taken back. A short count is CONFLICT; a thrown error is rethrown.
 */
export async function settleCreditsOrUndo(db: Db, userId: string, settle: CreditSettlement): Promise<void> {
  let marked: number;
  try {
    marked = await settleClientCredits(db, userId, settle);
  } catch (err) {
    await takeBack(db, userId, settle.invoiceId);
    throw err;
  }
  if (marked >= settle.usedIds.length) return;
  await takeBack(db, userId, settle.invoiceId);
  throw new TRPCError({
    code: "CONFLICT",
    message: "That credit from earlier was just used on another invoice. Check the credits and try again.",
  });
}
