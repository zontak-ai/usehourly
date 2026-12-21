import { describe, expect, it } from "vitest";

import { feature } from "@/lib/features";
import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";
import { TOOLS } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";

/**
 * While agentInbox is off (its real value), the draft list and every decision procedure answer NOT_FOUND and change
 * nothing, and no MCP client is offered list_drafts. The "on" journeys live in entry-draft-decide-journey.test.ts and
 * list-drafts-journey.test.ts, because a hoisted vi.mock covers a whole file.
 */

describe("draft decisions while agentInbox is off", () => {
  it("answers NOT_FOUND on every procedure and leaves the draft a draft", async () => {
    expect(feature("agentInbox")).toBe(false);
    const { db, c } = sqliteWorld();
    db.exec(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
      VALUES ('d1', 'u1', 'p1', '2026-10-09', 60, '', 'draft', '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z')`);
    const notFound = { code: "NOT_FOUND" };

    await expect(c.entry.drafts()).rejects.toMatchObject(notFound);
    await expect(c.entry.approveDraft({ id: "d1" })).rejects.toMatchObject(notFound);
    await expect(c.entry.approveDay({ date: "2026-10-09" })).rejects.toMatchObject(notFound);
    await expect(c.entry.approveAll()).rejects.toMatchObject(notFound);
    await expect(c.entry.editAndApprove({ id: "d1", minutes: 5 })).rejects.toMatchObject(notFound);
    await expect(c.entry.rejectDraft({ id: "d1" })).rejects.toMatchObject(notFound);

    expect(db.prepare("SELECT state FROM time_entries WHERE id = 'd1'").get()).toEqual({ state: "draft" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM entry_decisions").get()).toEqual({ n: 0 });
  });

  it("offers no list_drafts tool and no output schema for it", () => {
    expect(TOOLS.map((t) => t.name)).not.toContain("list_drafts");
    expect(Object.keys(OUTPUT_SCHEMAS)).not.toContain("list_drafts");
  });
});
