import type { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";

import { normalizeEmail } from "@/lib/email";
import { clearEmailLoginCounter } from "@/lib/login-throttle";
import { sessionStillValid } from "@/lib/session-version";
import { NO_PASSWORD_HASH } from "@/lib/social-login";

import { findLiveToken, nowSeconds } from "./routers/account-shared";

/**
 * Cuts off everyone who used a never-confirmed account before its real owner claimed it (a password reset, the
 * confirm link, or a Google or GitHub sign-in). Clears the password, signs every session out, revokes every MCP token
 * (OAuth-made ones too), deletes every OAuth code, revokes every team invite this account sent, pending or accepted,
 * and ends every timesheet link and invoice link. Deletes no other row: clients, projects, entries, invoices and
 * business details are kept.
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
 */
export async function claimWithNewPassword(prisma: PrismaClient, userId: string, newPassword: string): Promise<void> {
  const passwordHash = await hash(newPassword, 10);
  await revokeUnconfirmedAccess(prisma, userId);
  const updated = await prisma.authUser.update({
    where: { id: userId },
    data: { password_hash: passwordHash, token_version: { increment: 1 }, email_verified_at: new Date() },
    select: { email: true },
  });
  // A proven owner starts clean; the per-connection counts stay.
  await clearEmailLoginCounter(prisma, normalizeEmail(updated.email));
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
