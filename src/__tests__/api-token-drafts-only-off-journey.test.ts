import { describe, expect, it } from "vitest";

import { tokenWorld } from "./helpers/token-world";

/**
 * With agentInbox off (its real value), a new token is not drafts-only and nobody can switch it yet. The switch-on
 * checks live in api-token-drafts-only-journey.test.ts, because a hoisted vi.mock covers a whole file.
 */

describe("a new token while agentInbox is off", () => {
  it("lists draftsOnly false, and setDraftsOnly answers not found and leaves the row as it was", async () => {
    const w = tokenWorld();
    const { id } = await w.as("u1").account.createApiToken({ name: "Claude Code", access: "write", expires: "never" });
    const stored = () =>
      (w.db.prepare("SELECT drafts_only FROM api_tokens WHERE id = ?").get(id) as { drafts_only: number }).drafts_only;

    const list = await w.as("u1").account.listApiTokens();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, draftsOnly: false });
    expect(stored()).toBe(0);

    await expect(w.as("u1").account.setDraftsOnly({ id, draftsOnly: true })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Not found.",
    });
    expect(stored()).toBe(0);
  });
});
