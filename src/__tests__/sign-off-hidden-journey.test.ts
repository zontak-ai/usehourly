import { describe, expect, it, vi } from "vitest";

import { feature } from "@/lib/features";
import { findShareByToken } from "@/server/timesheet-share";

import { setup, week, withWeek } from "./helpers/mcp-world";
import { nowS, range, seedShare, world } from "./helpers/timesheet-share-world";

/**
 * What switching sign-off links off does (the release has them on). Nobody can make a new link by calling the server
 * directly or through an assistant, but a link a client already holds keeps working until it expires, so an approval in
 * progress is never cut off. The owner can still see and turn off the links they made.
 */

// Tools are registered once when the module loads, so the switch has to be off before the import: a hoisted mock.
vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, [], ["signOff"]),
);

const TOKEN = "t".repeat(43);
const anon = (w: ReturnType<typeof world>) => w.as(null, { ip: "198.51.100.9" });

describe("while sign-off is hidden", () => {
  it("runs with the switch off", () => {
    expect(feature("signOff")).toBe(false);
  });

  it("refuses to make a new link, as not found, and touches nothing", async () => {
    const w = world();
    await expect(w.as("u1").timesheetShare.create({ ...range })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Not found.",
    });
    expect(w.prisma.timesheetShare.create).not.toHaveBeenCalled();
    expect(w.prisma.timesheetShare.count).not.toHaveBeenCalled();
    expect(w.prisma.timeEntry.findMany).not.toHaveBeenCalled();
    expect(w.shares).toHaveLength(0);
  });

  it("still asks a signed-out caller to sign in first", async () => {
    const w = world();
    await expect(w.as(null).timesheetShare.create({ ...range })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(w.prisma.timesheetShare.create).not.toHaveBeenCalled();
  });

  it("still opens a link that was already sent, and the client can approve it", async () => {
    const w = world();
    const row = await seedShare(w, TOKEN);
    expect((await findShareByToken(w.prisma as never, TOKEN))?.id).toBe(row.id);
    const out = await anon(w).timesheetShare.approve({ token: TOKEN, name: " Kirk Smith ", note: "Looks right" });
    expect(out.approvedAt).toBeGreaterThan(0);
    expect(w.shares[0]).toMatchObject({ approved_name: "Kirk Smith", approved_note: "Looks right" });
    expect(w.shares[0].approved_at).toBe(out.approvedAt);
  });

  it("still refuses an expired or a revoked link with the same words", async () => {
    const w = world();
    await seedShare(w, TOKEN, { expires_at: nowS() - 1 });
    await expect(anon(w).timesheetShare.approve({ token: TOKEN, name: "Kirk" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "This link isn't available any more.",
    });
    const revoked = "r".repeat(43);
    await seedShare(w, revoked, { revoked_at: nowS() - 60 });
    await expect(anon(w).timesheetShare.approve({ token: revoked, name: "Kirk" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "This link isn't available any more.",
    });
    expect(w.shares.map((s) => s.approved_at)).toEqual([null, null]);
  });

  it("still lists your own links and lets you turn one off", async () => {
    const w = world();
    const mine = await seedShare(w, TOKEN);
    await seedShare(w, "b".repeat(43), { user_id: "u2" });
    const listed = await w.as("u1").timesheetShare.list();
    expect(listed.map((s) => [s.id, s.status])).toEqual([[mine.id, "waiting"]]);
    expect(await w.as("u1").timesheetShare.revoke({ id: mine.id })).toEqual({ revoked: true });
    expect(w.shares[0].revoked_at).toBeGreaterThan(0);
    await expect(w.as("u2").timesheetShare.revoke({ id: mine.id })).rejects.toThrow(/not found/);
  });
});

describe("an assistant while sign-off is hidden", () => {
  it("does not offer share_timesheet or list_shared_timesheets", async () => {
    const s = setup();
    const { tools } = (await s.rpc("tools/list")).result as { tools: { name: string }[] };
    const names = tools.map((t) => t.name);
    expect(names).toContain("get_timesheet");
    expect(names).not.toContain("share_timesheet");
    expect(names).not.toContain("list_shared_timesheets");
  });

  it("refuses a call to share_timesheet anyway and stores nothing", async () => {
    const s = await withWeek();
    const r = await s.rpc("tools/call", { name: "share_timesheet", arguments: { ...week, client: "Acme" } });
    expect(r.error.code).toBe(-32602); // an unknown tool, the same answer as any other name
    expect(r.result).toBeUndefined();
    expect(s.prisma.timesheetShare.create).not.toHaveBeenCalled();
  });

  it("offers a prompt that builds a client's timesheet without sharing it", async () => {
    const r = await setup().rpc("prompts/get", {
      name: "client_timesheet",
      arguments: { client: "Acme", from: week.from, to: week.to },
    });
    const text = JSON.stringify(r.result);
    expect(text).toContain("get_timesheet");
    expect(text).not.toContain("share_timesheet");
    const { messages } = r.result as { messages: { content: { text: string } }[] };
    expect(messages.map((m) => m.content.text)).toEqual([
      "Prepare the timesheet for Acme for 2026-10-05 to 2026-10-11. Call get_timesheet for that client and range and show it as a table: a row per project, a column per day with hours, and the totals. List any weekdays with nothing logged and ask whether anything is missing before going on.",
    ]);
  });
});
