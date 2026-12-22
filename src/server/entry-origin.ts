import { feature } from "@/lib/features";

/** Most proof lines an entry keeps. */
export const PROOF_MAX_LINES = 5;
/** Most characters in one proof line. */
export const PROOF_LINE_MAX = 200;

/**
 * Who is making a call: the calling access token's name, id and drafts-only setting, and the proof lines it sent
 * (MCP only). All unset for the app.
 */
export type EntryOriginCtx = {
  loggedBy?: string;
  loggedByTokenId?: string;
  draftsOnly?: boolean;
  proof?: readonly string[];
};

/** A new entry's state and proof; each is left out when it equals the column default ("confirmed", NULL). */
type DraftState = { state?: "draft"; proof?: string };

type EntryOrigin = { logged_by: string | null; logged_by_token_id: string | null } & DraftState;

/**
 * The columns that say where a new entry came from (four at most): `logged_by` and `logged_by_token_id` are the access
 * token's name and id when an assistant logs it (null in both in the app); `state` is "draft" for a drafts-only token
 * while agentInbox is on; `proof` is the proof lines it sent. Spread it into every insert. Later, `state` changes when
 * the person approves a draft, and back to "draft" when a token changes an approved entry (routers/entry-drafts.ts); the
 * other columns never change.
 */
export function entryOrigin(ctx: EntryOriginCtx): EntryOrigin {
  return {
    logged_by: ctx.loggedBy ?? null,
    logged_by_token_id: ctx.loggedByTokenId ?? null,
    ...entryDraftState(ctx),
  };
}

// Defaults are left out, so an app insert writes exactly the columns it wrote before drafts existed.
function entryDraftState(ctx: EntryOriginCtx): DraftState {
  const isDraft = ctx.draftsOnly === true && feature("agentInbox");
  // The zod edge already refuses longer input; trimming and capping here keeps any other caller inside the caps too.
  const lines = (ctx.proof ?? [])
    .map((line) => line.replace(/[\r\n]+/g, " ").trim())
    .filter((line) => line !== "")
    .slice(0, PROOF_MAX_LINES)
    .map((line) => line.slice(0, PROOF_LINE_MAX));
  return { ...(isDraft && { state: "draft" }), ...(lines.length > 0 && { proof: lines.join("\n") }) };
}

/** The stored proof text as its lines; [] when the entry has no proof. */
export function proofLines(stored: string | null): string[] {
  return stored === null ? [] : stored.split("\n");
}
