import type { AuthUser, PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

import { normalizeEmail } from "@/lib/email";
import { clearEmailLoginCounter } from "@/lib/login-throttle";
import { DEFAULT_CURRENCY } from "@/lib/money";
import { getD1 } from "@/lib/prisma";
import { sessionStillValid } from "@/lib/session-version";
import { NO_PASSWORD_HASH } from "@/lib/social-login";

import { findLiveToken, nowSeconds } from "./routers/account-shared";

/**
 * Cuts off everyone who used a never-confirmed account before its real owner claimed it (a password reset, the
 * confirm link, or a Google or GitHub sign-in). Clears the password, signs every session out, revokes every MCP token
 * (OAuth-made ones too), deletes every OAuth code, revokes every team invite this account sent, pending or accepted,
 * and ends every timesheet link and invoice link. Deletes no other row: clients, projects, entries, invoices and
 * business details are kept (only the explicit Start clean of `claimWithNewPassword` deletes them).
 *
 * `keepPasswordAndLinks` is for a person who confirms while signed in to the account, which shows both the password and
 * the mailbox: the password and the links stay; everything else ends.
 *
 * The password and the version are written FIRST, so from then on the old password is refused and no new session can
 * start while the claim runs. A link writer relies on this order (`isSessionCurrent`). The caller writes
 * `email_verified_at` only AFTER this returns, so a claim that throws part-way leaves an unconfirmed account WITHOUT a
 * password: nobody can sign in to it and confirm with the links kept. The next claim runs every step again; each step
 * is safe to repeat.
 *
 * The confirmed flag is read fresh here, by id. Returns true when the account was unconfirmed and its access was
 * revoked, false (writing nothing) when it is already confirmed or does not exist. Database errors are not caught: they
 * reach the caller.
 */
export async function revokeUnconfirmedAccess(
  prisma: PrismaClient,
  userId: string,
  { keepPasswordAndLinks = false } = {},
): Promise<boolean> {
  const account = await prisma.authUser.findUnique({ where: { id: userId }, select: { email_verified_at: true } });
  if (!account || account.email_verified_at) return false;
  await prisma.authUser.updateMany({
    where: { id: userId, email_verified_at: null },
    data: {
      ...(keepPasswordAndLinks ? {} : { password_hash: NO_PASSWORD_HASH }),
      token_version: { increment: 1 },
    },
  });
  const revokedAt = nowSeconds();
  await prisma.apiToken.updateMany({ where: { user_id: userId, revoked_at: null }, data: { revoked_at: revokedAt } });
  await prisma.oauthCode.deleteMany({ where: { user_id: userId } });
  // Accepted members too: people the first sign-up let in must not see the real owner's data.
  await prisma.teamMember.updateMany({
    where: { owner_id: userId, revoked_at: null },
    data: { revoked_at: revokedAt, token_hash: null, expires_at: null },
  });
  if (!keepPasswordAndLinks) {
    const links = { where: { user_id: userId, revoked_at: null }, data: { revoked_at: revokedAt } };
    await prisma.timesheetShare.updateMany(links);
    await prisma.invoiceLink.updateMany(links);
  }
  return true;
}

/**
 * Claims the account for someone who has proved they own its address and chose a new password: cuts off old access
 * when the address was never confirmed, then saves the password, signs every device out, confirms the address and
 * clears the failed-login count of the address.
 *
 * `startClean` is the person's explicit choice to also delete the data of a never-confirmed account
 * (`deleteUnconfirmedData`). `dataDeleted` is false without that choice, and when the address was confirmed before the
 * delete; the password is saved either way. A failed delete throws before the last write, so the account stays
 * unconfirmed without a password and the next claim finishes it.
 *
 * A claim that kept the data of an account with invoice details sets `details_check_due` in the same last write, so the
 * app asks the owner to check them (issue 1302). A claim never clears it: a second reset before the first sign-in keeps
 * the open question.
 */
export async function claimWithNewPassword(
  prisma: PrismaClient,
  userId: string,
  newPassword: string,
  { startClean = false } = {},
): Promise<{ dataDeleted: boolean }> {
  const passwordHash = await hash(newPassword, 10);
  const wasUnconfirmed = await revokeUnconfirmedAccess(prisma, userId);
  const dataDeleted = startClean && (await deleteUnconfirmedData(userId));
  const detailsCheckDue = wasUnconfirmed && !dataDeleted && (await hasInvoiceDetails(prisma, userId));
  const updated = await prisma.authUser.update({
    where: { id: userId },
    data: {
      password_hash: passwordHash,
      token_version: { increment: 1 },
      email_verified_at: new Date(),
      ...(detailsCheckDue ? { details_check_due: true } : {}),
    },
    select: { email: true },
  });
  // A proven owner starts clean; the per-connection counts stay.
  await clearEmailLoginCounter(prisma, normalizeEmail(updated.email));
  return { dataDeleted };
}

/** The tables whose rows Start clean deletes, children first. */
const START_CLEAN_TABLES = ["time_entries", "invoices", "invoice_logos", "projects", "clients"];

/** The invoice settings Start clean empties (the currency goes back to the default and does not count as data). */
const START_CLEAN_SETTINGS = [
  "business_name",
  "ein",
  "address",
  "logo",
  "payment_instructions",
  "tax_name",
  "tax_rate",
  "tax_number",
] as const satisfies readonly (keyof AuthUser)[];

/** What the owner is asked to check: the invoice settings, and the name, which prints without a business name. */
const CHECKED_DETAILS = ["name", ...START_CLEAN_SETTINGS] as const;

/** Whether the account has a name or a filled-in invoice setting (a currency alone does not count). */
export async function hasInvoiceDetails(prisma: PrismaClient, userId: string): Promise<boolean> {
  const select = Object.fromEntries(CHECKED_DETAILS.map((column) => [column, true])) as Record<
    (typeof CHECKED_DETAILS)[number],
    true
  >;
  const account = await prisma.authUser.findUnique({ where: { id: userId }, select });
  return CHECKED_DETAILS.some((column) => String(account?.[column] ?? "").trim() !== "");
}

const UNCONFIRMED_WITH_DATA_SQL = `SELECT id FROM auth_users WHERE id = ? AND email_verified_at IS NULL AND (${[
  ...START_CLEAN_TABLES.map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE ${table}.user_id = auth_users.id)`),
  ...START_CLEAN_SETTINGS.map((column) => `${column} IS NOT NULL`),
].join(" OR ")})`;

/**
 * Whether the reset link may offer Start clean: the link is live, its account was never confirmed, and the account has
 * data that Start clean would delete. False for a dead or unknown link. Writes nothing.
 */
export async function resetLinkHasUnconfirmedData(prisma: PrismaClient, token: string): Promise<boolean> {
  const row = await findLiveToken({ prisma }, token, "reset");
  if (!row) return false;
  const accounts = await prisma.$queryRawUnsafe<{ id: string }[]>(UNCONFIRMED_WITH_DATA_SQL, row.user_id);
  return accounts.length > 0;
}

/**
 * Deletes the clients, projects, entries, invoices (with their stored logos) and invoice settings of a never-confirmed
 * account. Returns false, having written nothing, when the address is confirmed or the account does not exist.
 *
 * One D1 batch, not a Prisma `$transaction` (the D1 adapter runs those statements separately): D1 runs a batch as one
 * transaction, so a confirm link lands wholly before it or wholly after it, and a failed statement deletes nothing.
 * Each statement carries the never-confirmed check itself, because a batch cannot stop after a read.
 */
async function deleteUnconfirmedData(userId: string): Promise<boolean> {
  const db = await getD1();
  const unconfirmed = "id = ? AND email_verified_at IS NULL";
  const deleteRows = (table: string) =>
    db
      .prepare(`DELETE FROM ${table} WHERE user_id = ? AND EXISTS (SELECT 1 FROM auth_users WHERE ${unconfirmed})`)
      .bind(userId, userId);
  // The answer comes from this read: D1's write counts include trigger rows.
  const [account] = await db.batch([
    db.prepare(`SELECT id FROM auth_users WHERE ${unconfirmed}`).bind(userId),
    ...START_CLEAN_TABLES.map(deleteRows),
    db
      .prepare(
        `UPDATE auth_users SET ${START_CLEAN_SETTINGS.map((column) => `${column} = NULL`).join(", ")}, currency = ?
         WHERE ${unconfirmed}`,
      )
      .bind(DEFAULT_CURRENCY, userId),
  ]);
  return account.results.length > 0;
}

/**
 * Whether this confirm link must come with a new password: the link is live, its account was never confirmed, and the
 * browser is not signed in to that account. False for a dead or unknown link. Writes nothing.
 */
export async function confirmLinkNeedsPassword(
  prisma: PrismaClient,
  token: string,
  sessionUserId: string | undefined,
): Promise<boolean> {
  const row = await findLiveToken({ prisma }, token, "verify");
  if (!row || row.user_id === sessionUserId) return false;
  const account = await prisma.authUser.findUnique({
    where: { id: row.user_id },
    select: { email_verified_at: true },
  });
  return account !== null && !account.email_verified_at;
}

/** Whether a session of this version is still the account's current one, read from the database now. */
export async function isSessionCurrent(
  prisma: Pick<PrismaClient, "authUser">,
  userId: string,
  tokenVersion: number | undefined,
): Promise<boolean> {
  const account = await prisma.authUser.findUnique({ where: { id: userId }, select: { token_version: true } });
  return sessionStillValid(tokenVersion, account?.token_version);
}
