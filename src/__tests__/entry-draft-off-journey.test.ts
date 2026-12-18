import { describe, expect, it, vi } from "vitest";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["multiDay"]));

/**
 * While agentInbox is off (its real value), a drafts-only token's time is confirmed as before; proof lines it sends are
 * still kept. The "on" journeys live in entry-draft-journey.test.ts, because a hoisted vi.mock covers a whole file.
 */

describe("time from a drafts-only token while agentInbox is off", () => {
  it("is confirmed and keeps its proof", async () => {
    const { db, prisma, callerFor: as } = sqliteWorld();
    const t = await as("u1").account.createApiToken({ name: "Claude", access: "write", expires: "never" });
    db.prepare("UPDATE api_tokens SET drafts_only = 1 WHERE id = ?").run(t.id);

    const reply = await callToolOverHttp(prisma, t.token, {
      tool: "log_time",
      args: { project: "p1", date: "2026-10-09", minutes: 120, proof: ["x"] },
    });
    const { logged } = reply.structuredContent as { logged: { id: string; state: string; proof: string[] } };

    expect(logged.state).toBe("confirmed");
    expect(logged.proof).toEqual(["x"]);
    expect(db.prepare("SELECT state, proof FROM time_entries WHERE id = ?").get(logged.id)).toEqual({
      state: "confirmed",
      proof: "x",
    });
  });
});
