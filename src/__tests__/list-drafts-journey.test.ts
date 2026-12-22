import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentInbox"]),
);

/**
 * The read-only MCP tool list_drafts, over the real MCP endpoint with a bearer token: the account's waiting drafts and
 * the person's decisions of the last 14 days, newest first, at most 50. Another account's never appear. Only the clock
 * is faked (no timers), so decisions get distinct, fixed times.
 */

const NOW = new Date("2026-12-21T12:00:00.000Z");
const MS_PER_DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * MS_PER_DAY);

type Listed = {
  drafts: { id: string; date: string; project: string | null; minutes: number; note: string; proof: string[] }[];
  recent: Record<string, unknown>[];
};

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  const draft = (row: { id: string; user?: string; project?: string; date: string; minutes: number; proof?: string }) =>
    w.db
      .prepare(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, proof, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'drafted', 'draft', ?, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`,
      )
      .run(row.id, row.user ?? "u1", row.project ?? "p1", row.date, row.minutes, row.proof ?? null);
  const listDrafts = async () => {
    const t = await w.c.account.createApiToken({ name: "Claude", access: "read", expires: "never" });
    const reply = await callToolOverHttp(w.prisma, t.token, { tool: "list_drafts", args: {} });
    expect(OUTPUT_SCHEMAS.list_drafts.safeParse(reply.structuredContent).success).toBe(true);
    return reply.structuredContent as Listed;
  };
  return { ...w, draft, listDrafts };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an assistant reads its drafts and the person's recent decisions", () => {
  it("lists only this account's drafts and the decisions of the last 14 days, newest first", async () => {
    const w = world();
    vi.setSystemTime(daysAgo(15));
    w.draft({ id: "old", date: "2026-12-05", minutes: 60 });
    await w.c.entry.rejectDraft({ id: "old" });
    vi.setSystemTime(daysAgo(3));
    w.draft({ id: "d1", date: "2026-12-17", minutes: 60 });
    await w.c.entry.approveDraft({ id: "d1" });
    vi.setSystemTime(daysAgo(1));
    w.draft({ id: "d2", date: "2026-12-19", minutes: 90 });
    await w.c.entry.editAndApprove({ id: "d2", minutes: 30, note: "only the review" });
    vi.setSystemTime(NOW);
    w.draft({ id: "d3", date: "2026-12-20", minutes: 45, proof: "PR 12 merged\nCI green" });
    w.draft({ id: "x1", user: "u2", project: "p9", date: "2026-12-20", minutes: 60 });
    w.draft({ id: "x2", user: "u2", project: "p9", date: "2026-12-20", minutes: 15 });
    await w.callerFor("u2").entry.approveDraft({ id: "x2" });

    const listed = await w.listDrafts();

    expect(listed.drafts).toEqual([
      {
        id: "d3",
        date: "2026-12-20",
        project: "Acme / Website",
        minutes: 45,
        note: "drafted",
        proof: ["PR 12 merged", "CI green"],
      },
    ]);
    expect(listed.recent).toEqual([
      {
        entry_id: "d2",
        decision: "changed",
        decided_at: daysAgo(1).toISOString(),
        date: "2026-12-19",
        project: "Acme / Website",
        minutes: 30,
        note: "only the review",
        minutes_before: 90,
        note_before: "drafted",
      },
      {
        entry_id: "d1",
        decision: "approved",
        decided_at: daysAgo(3).toISOString(),
        date: "2026-12-17",
        project: "Acme / Website",
        minutes: 60,
        note: "drafted",
      },
    ]);
  });

  it("shows 'changed' with the minutes first logged when the person edited the draft before approving it", async () => {
    const w = world();
    vi.setSystemTime(NOW);
    w.draft({ id: "d1", date: "2026-12-20", minutes: 60 });
    await w.c.entry.update({ id: "d1", minutes: 20 });

    expect(await w.c.entry.approveDraft({ id: "d1" })).toEqual({ id: "d1", decision: "changed" });

    expect((await w.listDrafts()).recent).toEqual([
      expect.objectContaining({ entry_id: "d1", decision: "changed", minutes: 20, minutes_before: 60 }),
    ]);
  });

  it("shows approved time an assistant changed as a draft again, with a 'reopened' row and the earlier approval", async () => {
    const w = world();
    w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable)
      VALUES ('p2', 'u1', 'c1', 'App', 10000, 1)`);
    vi.setSystemTime(daysAgo(1));
    w.draft({ id: "d1", date: "2026-12-19", minutes: 30 });
    await w.c.entry.approveDraft({ id: "d1" });
    vi.setSystemTime(NOW);
    const t = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
    const args = { id: "d1", project: "p2", date: "2026-12-20", minutes: 480, note: "more" };
    await callToolOverHttp(w.prisma, t.token, { tool: "update_entry", args });

    const after = { date: "2026-12-20", project: "Acme / App", minutes: 480, note: "more" };
    const approved = { date: "2026-12-19", project: "Acme / Website", minutes: 30, note: "drafted" };
    expect(await w.listDrafts()).toEqual({
      drafts: [{ id: "d1", ...after, proof: [] }],
      recent: [
        {
          entry_id: "d1",
          decision: "reopened",
          decided_at: NOW.toISOString(),
          ...after,
          date_before: "2026-12-19",
          project_before: "Acme / Website",
          minutes_before: 30,
          note_before: "drafted",
        },
        { entry_id: "d1", decision: "approved", decided_at: daysAgo(1).toISOString(), ...approved },
      ],
    });
  });

  it("shows a rejected draft as rejected, and at most 50 decisions", async () => {
    const w = world();
    vi.setSystemTime(daysAgo(2));
    w.draft({ id: "r1", date: "2026-12-18", minutes: 60 });
    await w.c.entry.rejectDraft({ id: "r1" });
    vi.setSystemTime(NOW);
    for (let day = 1; day <= 50; day++) w.draft({ id: `d${day}`, date: "2026-12-20", minutes: day });
    expect(await w.c.entry.approveAll()).toEqual({ approved: 50, running: 0 });

    const listed = await w.listDrafts();

    expect(listed.drafts).toEqual([]);
    expect(listed.recent).toHaveLength(50);
    expect(listed.recent.every((d) => d.decision === "approved")).toBe(true);
    expect(listed.recent.map((d) => d.entry_id)).not.toContain("r1"); // the 51st, oldest decision falls off

    w.db.prepare("DELETE FROM entry_decisions WHERE decision = 'approved' AND entry_id <> 'd1'").run();
    expect((await w.listDrafts()).recent.map((d) => [d.entry_id, d.decision])).toEqual([
      ["d1", "approved"],
      ["r1", "rejected"],
    ]);
  });
});
