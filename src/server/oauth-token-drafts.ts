import type { PrismaClient } from "@prisma/client";

import { feature } from "@/lib/features";

/** The `where` that finds this app's earlier live tokens for the user, for reading and revoking them on reconnect. */
export function connectMine(userId: string, clientId: string, name: string) {
  // This app's earlier token: matched by the app's id (two apps can pick the same display name). A token made before
  // the id was kept has none, so it is matched the old way, by name.
  return {
    user_id: userId,
    revoked_at: null,
    OR: [{ oauth_client_id: clientId }, { oauth_client_id: null, name }],
  };
}

/**
 * The drafts-only value for a new app token: the newest earlier live token's choice for the same app (`mine`), so a
 * reconnect keeps what the person picked, or the agentInbox switch when the app has no earlier token.
 */
export async function connectDraftsOnly(prisma: PrismaClient, mine: ReturnType<typeof connectMine>): Promise<boolean> {
  const found = await prisma.apiToken.findFirst({
    where: mine,
    orderBy: { created_at: "desc" },
    select: { drafts_only: true },
  });
  return found ? found.drafts_only : feature("agentInbox");
}
