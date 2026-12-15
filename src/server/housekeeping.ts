import type { PrismaClient } from "@prisma/client";

import { SYNC_LOG_KEEP_DAYS } from "@/lib/entry-sync";
import { LINK_KEEP_AFTER_EXPIRY_DAYS } from "@/lib/invoice-link";
import { logError } from "@/lib/log";
import { OAUTH_CLIENT_IDLE_DAYS } from "@/lib/oauth";
import { SHARE_KEEP_AFTER_EXPIRY_DAYS } from "@/lib/timesheet-share";
import { dbStamp } from "@/server/insights-activity";

export type Housekeeping = {
  rateLimits: number;
  emailTokens: number;
  oauthCodes: number;
  oauthClients: number;
  timesheetShares: number;
  invoiceLinks: number;
  entryChanges: number;
};

const HOUR = 3600;
const DAY = 24 * HOUR;

// Raw SQL because ApiToken.oauth_client_id has no Prisma relation. RETURNING counts clients only: D1's
// `changes` can include the codes removed by the cascade. A token made before the client id was stored has none,
// so it is matched by name, the same way the grant matches it (src/server/oauth.ts).
const IDLE_OAUTH_CLIENTS_SQL = `DELETE FROM oauth_clients WHERE created_at < ?
  AND NOT EXISTS (SELECT 1 FROM api_tokens t WHERE (t.oauth_client_id = oauth_clients.id
      OR (t.oauth_client_id IS NULL AND t.name = substr(oauth_clients.name || ' (OAuth)', 1, 60)))
    AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > ?))
  AND NOT EXISTS (SELECT 1 FROM oauth_codes c WHERE c.client_id = oauth_clients.id
    AND c.used_at IS NULL AND c.expires_at > ?)
  RETURNING id`;

async function deleteIdleOauthClients(prisma: PrismaClient, nowSeconds: number): Promise<{ count: number }> {
  const cutoff = dbStamp(new Date((nowSeconds - OAUTH_CLIENT_IDLE_DAYS * DAY) * 1000));
  const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(IDLE_OAUTH_CLIENTS_SQL, cutoff, nowSeconds, nowSeconds);
  return { count: rows.length };
}

/**
 * Sweeps rows that are only useful for a short time and that anyone can create for free: spent
 * throttle counters (a made-up key per request would otherwise pile up for ever), email links that
 * expired a week ago, authorization codes that expired a day ago, and OAuth clients older than a day
 * (OAUTH_CLIENT_IDLE_DAYS) with no live token (matched as the grant matches it) and no pending code.
 * Called by the hourly cron job.
 * Each sweep stands alone, so one failing never stops the others.
 */
export async function runHousekeeping(
  prisma: PrismaClient,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<Housekeeping> {
  const count = async (sweep: () => Promise<{ count: number }>) => {
    try {
      return (await sweep()).count;
    } catch (err) {
      logError("housekeeping_sweep_failed", err);
      return 0;
    }
  };
  return {
    rateLimits: await count(() => prisma.rateLimit.deleteMany({ where: { reset_at: { lt: nowSeconds - HOUR } } })),
    emailTokens: await count(() =>
      prisma.emailToken.deleteMany({ where: { expires_at: { lt: nowSeconds - 7 * DAY } } }),
    ),
    oauthCodes: await count(() => prisma.oauthCode.deleteMany({ where: { expires_at: { lt: nowSeconds - DAY } } })),
    oauthClients: await count(() => deleteIdleOauthClients(prisma, nowSeconds)),
    invoiceLinks: await count(() =>
      prisma.invoiceLink.deleteMany({ where: { expires_at: { lt: nowSeconds - LINK_KEEP_AFTER_EXPIRY_DAYS * DAY } } }),
    ),
    // Shared timesheets hold a client's hours, so they are not kept long after they stop working.
    timesheetShares: await count(() =>
      prisma.timesheetShare.deleteMany({
        where: { expires_at: { lt: nowSeconds - SHARE_KEEP_AFTER_EXPIRY_DAYS * DAY } },
      }),
    ),
    // The sync change log only has to reach back as far as a device may stay away (lib/entry-sync.ts).
    entryChanges: await count(() =>
      prisma.entryChange.deleteMany({ where: { at: { lt: nowSeconds - SYNC_LOG_KEEP_DAYS * DAY } } }),
    ),
  };
}
