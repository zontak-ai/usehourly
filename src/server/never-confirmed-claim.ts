import type { PrismaClient } from "@prisma/client";

import { nowSeconds } from "./routers/account-shared";

/** Removes what the account made, children first: clients, projects, entries, invoices and invoice settings. */
async function wipeAccountData(prisma: PrismaClient, userId: string): Promise<void> {
  const mine = { where: { user_id: userId } };
  await prisma.timeEntry.deleteMany(mine);
  await prisma.invoiceLink.deleteMany(mine);
  await prisma.invoiceEmail.deleteMany(mine);
  await prisma.invoice.deleteMany(mine);
  await prisma.clientCredit.deleteMany(mine);
  await prisma.project.deleteMany(mine);
  await prisma.client.deleteMany(mine);
  await prisma.invoiceLogo.deleteMany(mine);
  await prisma.authUser.update({
    where: { id: userId },
    data: {
      business_name: null,
      ein: null,
      address: null,
      logo: null,
      payment_instructions: null,
      tax_name: null,
      tax_rate: null,
      tax_number: null,
      invoice_branding: true,
    },
  });
}

/** Cuts every way back in the account handed out: MCP tokens, untraded OAuth codes, team invites and memberships. */
async function revokeAccountAccess(prisma: PrismaClient, userId: string): Promise<void> {
  const revoked_at = nowSeconds();
  await prisma.apiToken.updateMany({ where: { user_id: userId, revoked_at: null }, data: { revoked_at } });
  await prisma.oauthCode.deleteMany({ where: { user_id: userId } });
  await prisma.teamMember.updateMany({
    where: { owner_id: userId, revoked_at: null },
    data: { revoked_at, token_hash: null, expires_at: null },
  });
  await prisma.teamMember.updateMany({ where: { member_id: userId, revoked_at: null }, data: { revoked_at } });
}

/**
 * Starts a never-confirmed account clean before its real owner claims it (Google/GitHub take-over or a password
 * reset): whoever registered with the address must leave nothing behind and keep no way in. Sessions are cut by
 * the caller's `token_version` bump. Does nothing when the address was already confirmed. Throws when a database
 * step fails; the account is then still unconfirmed.
 */
export async function clearNeverConfirmedAccount(prisma: PrismaClient, userId: string): Promise<void> {
  const user = await prisma.authUser.findUnique({ where: { id: userId }, select: { email_verified_at: true } });
  if (!user || user.email_verified_at) return;
  // D1 has no real transactions: every step is safe to repeat and the caller confirms last, so a failed claim is redone in full.
  await wipeAccountData(prisma, userId);
  await revokeAccountAccess(prisma, userId);
}
