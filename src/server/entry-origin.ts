/**
 * The `logged_by` column for a new entry: the access token's name when an assistant logs it, null when it is
 * logged in the app. Spread it into every insert; edits never change it.
 */
export function entryOrigin(ctx: { loggedBy?: string }): { logged_by: string | null } {
  return { logged_by: ctx.loggedBy ?? null };
}
