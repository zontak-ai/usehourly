import { describe, expect, it, vi } from "vitest";

import { callerFor as mcpCallerFor, TOOLS } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentInbox"]),
);

/**
 * With agentInbox on, the signed-in person approves, edits then approves, or rejects an assistant's drafts; each decision
 * is written to entry_decisions. An access token can never decide. The real procedures and Prisma client run over a
 * migrated SQLite standing in for D1; u1 has one billed entry (e2), u2 starts with nothing.
 */

type Decision = { entry_id: string; decision: string; date: string; project_id: string; minutes: number; note: string };
type ChangedDecision = Decision & { minutes_before: number | null; note_before: string | null };

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u1', 'Globex');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c2', 'App', 10000, 1);
    INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  const draft = (row: { id: string; user?: string; project?: string; date: string; minutes: number; note?: string }) =>
    w.db
      .prepare(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z')`,
      )
      .run(row.id, row.user ?? "u1", row.project ?? "p1", row.date, row.minutes, row.note ?? "");
  const stateOf = (id: string) =>
    (w.db.prepare("SELECT state FROM time_entries WHERE id = ?").get(id) as { state: string } | undefined)?.state;
  const decisions = (user = "u1") =>
    w.db
      .prepare(
        `SELECT entry_id, decision, date, project_id, minutes, note, minutes_before, note_before
         FROM entry_decisions WHERE user_id = ? ORDER BY entry_id`,
      )
      .all(user) as ChangedDecision[];
  const token = { tokenId: "t1", tokenName: "Claude" };
  const asToken = (userId: string) => mcpCallerFor(w.prisma, userId, token);
  return { ...w, draft, stateOf, decisions, asToken };
}

describe("the person decides on drafts", () => {
  it("approving one draft confirms it, counts it as unbilled and records 'approved' with its copy", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 90, note: "login fix" });
    expect(await w.c.invoice.unbilled()).toEqual([]); // a draft is never ready to bill

    expect(await w.c.entry.approveDraft({ id: "d1" })).toEqual({ id: "d1", decision: "approved" });

    expect(w.stateOf("d1")).toBe("confirmed");
    expect(await w.c.invoice.unbilled()).toEqual([
      { clientId: "c1", minutes: 90, cents: 15000, from: "2026-10-09", to: "2026-10-09" },
    ]);
    expect(w.decisions()).toEqual([
      {
        entry_id: "d1",
        decision: "approved",
        date: "2026-10-09",
        project_id: "p1",
        minutes: 90,
        note: "login fix",
        minutes_before: null,
        note_before: null,
      },
    ]);
  });

  it("approve all confirms every draft of the account in one call and leaves another account's drafts alone", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    w.draft({ id: "d2", date: "2026-10-10", minutes: 30, project: "p2" });
    w.draft({ id: "d3", date: "2026-10-12", minutes: 45 });
    w.draft({ id: "x1", user: "u2", project: "p9", date: "2026-10-09", minutes: 60 });

    expect(await w.c.entry.approveAll()).toEqual({ approved: 3 });

    expect(["d1", "d2", "d3", "x1"].map(w.stateOf)).toEqual(["confirmed", "confirmed", "confirmed", "draft"]);
    expect(w.decisions().map((d) => [d.entry_id, d.decision])).toEqual([
      ["d1", "approved"],
      ["d2", "approved"],
      ["d3", "approved"],
    ]);
    expect(w.decisions("u2")).toEqual([]);
    expect(await w.c.entry.approveAll()).toEqual({ approved: 0 });
  });

  it("a draft logged between the decision's two statements stays a draft with no decision row", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    const runStatement = w.prisma.$executeRaw.bind(w.prisma);
    // The first statement is the decision INSERT; the agent logs d2 just before the second (the UPDATE) runs.
    vi.spyOn(w.prisma, "$executeRaw")
      .mockImplementationOnce((query, ...values) => runStatement(query, ...values))
      .mockImplementationOnce((query, ...values) => {
        w.draft({ id: "d2", date: "2026-10-09", minutes: 30 });
        return runStatement(query, ...values);
      });

    expect(await w.c.entry.approveAll()).toEqual({ approved: 1 });

    expect(["d1", "d2"].map(w.stateOf)).toEqual(["confirmed", "draft"]);
    expect(w.decisions().map((d) => [d.entry_id, d.decision])).toEqual([["d1", "approved"]]);
  });

  it("approve a day confirms only that day's drafts and skips a running one", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    w.draft({ id: "d2", date: "2026-10-09", minutes: 30, project: "p2" });
    w.draft({ id: "d3", date: "2026-10-10", minutes: 45 });
    w.draft({ id: "d4", date: "2026-10-09", minutes: 0 });
    w.db.prepare("UPDATE time_entries SET started_at = '2026-10-09T09:00:00.000Z' WHERE id = 'd4'").run();

    expect(await w.c.entry.approveDay({ date: "2026-10-09" })).toEqual({ approved: 2 });

    expect(["d1", "d2", "d3", "d4"].map(w.stateOf)).toEqual(["confirmed", "confirmed", "draft", "draft"]);
    await expect(w.c.entry.approveDraft({ id: "d4" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Stop the timer first.",
    });
  });

  it("edit then approve stores the new values, confirms, and records 'changed' with before and after", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 90, note: "drafted note" });

    await w.c.entry.editAndApprove({ id: "d1", projectId: "p2", minutes: 60, note: "what I really did" });

    const row = await w.row("d1");
    expect(row).toMatchObject({ state: "confirmed", project_id: "p2", minutes: 60, note: "what I really did" });
    expect(row.date).toBe("2026-10-09");
    expect(w.decisions()).toEqual([
      {
        entry_id: "d1",
        decision: "changed",
        date: "2026-10-09",
        project_id: "p2",
        minutes: 60,
        note: "what I really did",
        minutes_before: 90,
        note_before: "drafted note",
      },
    ]);
  });

  it("edit then approve with another account's project answers NOT_FOUND and changes nothing", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 90 });

    await expect(w.c.entry.editAndApprove({ id: "d1", projectId: "p9", minutes: 60 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    expect(await w.row("d1")).toMatchObject({ state: "draft", project_id: "p1", minutes: 90 });
    expect(w.decisions()).toEqual([]);
  });

  it("rejecting a draft removes it everywhere and records 'rejected' with a copy of it", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 90, note: "not mine" });
    const t = await w.c.account.createApiToken({ name: "Claude", access: "read", expires: "never" });

    expect(await w.c.entry.rejectDraft({ id: "d1" })).toEqual({ id: "d1", decision: "rejected" });

    expect(w.stateOf("d1")).toBeUndefined();
    expect((await w.c.entry.list({ from: "2026-10-01", to: "2026-10-31" })).map((e) => e.id)).toEqual(["e2"]);
    expect(await w.c.invoice.unbilled()).toEqual([]);
    const listed = await callToolOverHttp(w.prisma, t.token, {
      tool: "list_entries",
      args: { from: "2026-10-01", to: "2026-10-31" },
    });
    expect((listed.structuredContent.entries as { id: string }[]).map((e) => e.id)).toEqual(["e2"]);
    expect(w.decisions()).toEqual([
      {
        entry_id: "d1",
        decision: "rejected",
        date: "2026-10-09",
        project_id: "p1",
        minutes: 90,
        note: "not mine",
        minutes_before: null,
        note_before: null,
      },
    ]);
    const { recent } = await w.c.entry.drafts();
    expect(recent.map((d) => [d.entry_id, d.decision, d.project])).toEqual([["d1", "rejected", "Acme / Website"]]);
  });

  it("a confirmed entry, an unknown id or another account's draft answers NOT_FOUND and records nothing", async () => {
    const w = world();
    w.draft({ id: "x1", user: "u2", project: "p9", date: "2026-10-09", minutes: 60 });

    for (const id of ["e2", "nope", "x1"]) {
      await expect(w.c.entry.approveDraft({ id }), id).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(w.c.entry.rejectDraft({ id }), id).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(w.c.entry.editAndApprove({ id, minutes: 5 }), id).rejects.toMatchObject({ code: "NOT_FOUND" });
    }

    expect(w.stateOf("x1")).toBe("draft");
    expect(w.stateOf("e2")).toBe("confirmed");
    expect([...w.decisions("u1"), ...w.decisions("u2")]).toEqual([]);
  });
});

describe("an access token never decides", () => {
  it("is refused with FORBIDDEN on every decision and changes nothing", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    const agent = w.asToken("u1");
    const refused = { code: "FORBIDDEN", message: "Only you can approve or reject drafts, in the app." };

    await expect(agent.entry.approveDraft({ id: "d1" })).rejects.toMatchObject(refused);
    await expect(agent.entry.approveAll()).rejects.toMatchObject(refused);
    await expect(agent.entry.rejectDraft({ id: "d1" })).rejects.toMatchObject(refused);
    await expect(agent.entry.approveDay({ date: "2026-10-09" })).rejects.toMatchObject(refused);
    await expect(agent.entry.editAndApprove({ id: "d1", minutes: 5 })).rejects.toMatchObject(refused);

    expect(w.stateOf("d1")).toBe("draft");
    expect(w.decisions()).toEqual([]);
  });

  it("no MCP tool approves or rejects", () => {
    expect(TOOLS.map((t) => t.name).filter((name) => /approve|reject/i.test(name))).toEqual([]);
    expect(TOOLS.map((t) => t.name)).toContain("list_drafts");
  });
});
