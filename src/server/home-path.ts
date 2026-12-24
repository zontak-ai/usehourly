import type { Prisma } from "@prisma/client";

import { tokenState } from "@/lib/api-token";
import { sessionStillValid } from "@/lib/session-version";

/** The account's tokens that decide its home, for a select on the user: write access and not revoked. */
export const HOME_TOKENS = {
  where: { access: "write", revoked_at: null },
  select: { expires_at: true, revoked_at: true, token_version: true },
} satisfies Prisma.AuthUser$api_tokensArgs;

type HomeUser = Prisma.AuthUserGetPayload<{ select: { token_version: true; api_tokens: typeof HOME_TOKENS } }>;

/**
 * Where an account lands: Inbox when it has a connected agent, else the month page. A connected agent is a token with
 * write access that still works: not revoked, not expired, and not signed out by a password change. A read-only token
 * cannot draft or ask, so it does not count.
 */
export function homePathFor(user: HomeUser, nowSeconds?: number): string {
  const hasAgent = user.api_tokens.some(
    (token) => tokenState(token, nowSeconds) === "active" && sessionStillValid(token.token_version, user.token_version),
  );
  return hasAgent ? "/dashboard/inbox" : "/dashboard/month";
}
