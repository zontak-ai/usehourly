import { vi } from "vitest";

/**
 * Empty tables for the models `clearNeverConfirmedAccount` writes, so a mock Prisma world can take over or reset a
 * never-confirmed account. Spread it into the world's `prisma` object; the world's own `authUser` stays in charge.
 */
export function claimWipeStubs() {
  const none = () => vi.fn(async () => ({ count: 0 }));
  const table = () => ({ deleteMany: none(), updateMany: none() });
  return {
    timeEntry: table(),
    invoiceLink: table(),
    invoiceEmail: table(),
    invoice: table(),
    clientCredit: table(),
    project: table(),
    client: table(),
    invoiceLogo: table(),
    apiToken: table(),
    oauthCode: table(),
    teamMember: table(),
  };
}
