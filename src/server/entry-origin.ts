/** Who is making a call: the calling access token's name and id (MCP only), both unset for the app. */
export type EntryOriginCtx = { loggedBy?: string; loggedByTokenId?: string };

/**
 * The `logged_by` and `logged_by_token_id` columns for a new entry: the access token's name and id when an assistant
 * logs it, null in both when it is logged in the app. Spread it into every insert; edits never change them.
 */
export function entryOrigin(ctx: EntryOriginCtx): { logged_by: string | null; logged_by_token_id: string | null } {
  return { logged_by: ctx.loggedBy ?? null, logged_by_token_id: ctx.loggedByTokenId ?? null };
}
