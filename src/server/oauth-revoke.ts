import type { PrismaClient } from "@prisma/client";

import { hashApiToken } from "@/lib/api-token";
import { hitRateLimit } from "@/lib/rate-limit";

import { type OAuthError, oauthError } from "./oauth";

const REVOKE_PER_IP = { limit: 60, windowSeconds: 60 };

// ------------------------------------------------------------------ the revocation endpoint (RFC 7009)

export type RevokeRequest = { token?: string; token_type_hint?: string; client_id?: string };

/**
 * An app says it no longer needs a token (the person disconnected it there). Only a token this app was given
 * through OAuth is revoked: a personal token made on the Account page, or another app's token, is left alone.
 * Like RFC 7009 asks, an unknown, already revoked or someone else's token still gets a plain 200, so the answer
 * never tells a caller whether a token exists.
 */
export async function revokeToken(
  prisma: PrismaClient,
  req: RevokeRequest,
  ip: string | null,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<{ ok: true } | OAuthError> {
  if (ip) {
    const hit = await hitRateLimit(
      prisma,
      `oauth-revoke:${ip}`,
      REVOKE_PER_IP.limit,
      REVOKE_PER_IP.windowSeconds,
      nowSeconds,
    );
    if (!hit.allowed) return oauthError("temporarily_unavailable", "Too many requests. Slow down.", 429);
  }
  if (!req.token || req.token.length > 200) return oauthError("invalid_request", "token is required.");
  if (!req.client_id || req.client_id.length > 100) {
    return oauthError("invalid_client", "client_id is required.", 401);
  }
  // token_type_hint is only a hint (RFC 7009 2.1): there is one kind of token here, so it is ignored.
  await prisma.apiToken.updateMany({
    where: { token_hash: await hashApiToken(req.token), oauth_client_id: req.client_id, revoked_at: null },
    data: { revoked_at: nowSeconds },
  });
  return { ok: true };
}
