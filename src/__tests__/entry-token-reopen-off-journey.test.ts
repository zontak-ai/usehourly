import { describe, expect, it, vi } from "vitest";

import { feature } from "@/lib/features";
import { callerFor as mcpCallerFor } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["merge"]));

/**
 * While agentInbox is off (its real value), an access token's change to an approved entry works as before: the entry
 * stays confirmed and nothing is recorded. The "on" journeys are in entry-token-reopen-journey.test.ts, because a
 * hoisted vi.mock covers a whole file.
 */

const DAY = "2026-10-09";

/** The approved entry d1 (30 minutes) and an access token's caller. */
function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
      VALUES ('d1', 'u1', 'p1', '${DAY}', 30, 'logged', 'draft', '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z');
    UPDATE time_entries SET state = 'confirmed', decision = 'approved' WHERE id = 'd1';`);
  const decisions = () => w.db.prepare("SELECT entry_id, decision, minutes FROM entry_decisions").all();
  const agent = mcpCallerFor(w.prisma, "u1", { tokenId: "t1", tokenName: "Claude" });
  return { ...w, agent, decisions };
}

const APPROVED_ONLY = [{ entry_id: "d1", decision: "approved", minutes: 30 }];

describe("an access token changes approved time while agentInbox is off", () => {
  it("update_entry and set_day_totals leave it confirmed with the new values and add no record", async () => {
    expect(feature("agentInbox")).toBe(false);
    const w = world();

    expect(await w.agent.entry.update({ id: "d1", minutes: 480 })).toMatchObject({ state: "confirmed", minutes: 480 });
    await w.agent.entry.bulkSet({ projectId: "p1", cells: [{ date: DAY, minutes: 60 }], note: "new" });

    expect(await w.row("d1")).toMatchObject({ state: "confirmed", minutes: 60, note: "new" });
    expect(w.decisions()).toEqual(APPROVED_ONLY);
  });

  it("a merge of approved time into time that never was a draft still merges", async () => {
    const w = world();
    const app = await w.c.entry.create({ projectId: "p1", date: DAY, minutes: 450 });

    expect(await w.agent.entry.merge({ ids: [app.id, "d1"] })).toMatchObject({ id: app.id, minutes: 480 });

    expect(await w.row(app.id)).toMatchObject({ state: "confirmed", minutes: 480 });
    expect(await w.prisma.timeEntry.count({ where: { date: DAY } })).toBe(1);
    expect(w.decisions()).toEqual(APPROVED_ONLY);
  });
});
