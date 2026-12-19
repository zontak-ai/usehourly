import type { PrismaClient } from "@prisma/client";

import { nowSeconds } from "./routers/account-shared";

/**
 * Cuts off everyone who used a never-confirmed account before its real owner claimed it (a password reset, the
 * confirm link, or a Google or GitHub sign-in). Revokes every MCP token (OAuth-made ones too), deletes every OAuth
 * code, and revokes every team invite this account sent, pending or accepted. Never touches clients, projects,
 * entries, invoices or business details: the claim keeps all data.
 *
 * The confirmed flag is read fresh here, by id. The caller writes `email_verified_at` only AFTER this returns, so a
 * claim that throws part-way leaves the account unconfirmed and the next claim runs every step again; each step is
 * safe to repeat.
 *
 * Returns true when the account was unconfirmed and its access was revoked, false (writing nothing) when it is
 * already confirmed or does not exist. Database errors are not caught: they reach the caller.
 */
export async function revokeUnconfirmedAccess(prisma: PrismaClient, userId: string): Promise<boolean> {
  const account = await prisma.authUser.findUnique({ where: { id: userId }, select: { email_verified_at: true } });
  if (!account || account.email_verified_at) return false;
  const revokedAt = nowSeconds();
  await prisma.apiToken.updateMany({ where: { user_id: userId, revoked_at: null }, data: { revoked_at: revokedAt } });
  await prisma.oauthCode.deleteMany({ where: { user_id: userId } });
  // Accepted members too: people the first sign-up let in must not see the real owner's data.
  await prisma.teamMember.updateMany({
    where: { owner_id: userId, revoked_at: null },
    data: { revoked_at: revokedAt, token_hash: null, expires_at: null },
  });
  return true;
}
