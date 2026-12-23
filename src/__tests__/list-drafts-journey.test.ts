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
  next_cursor: string | null;
  recent: Record<string, unknown>[];
};
type PageArgs = { limit?: number; cursor?: string };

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
  let token = "";
  /** Calls list_drafts over the MCP endpoint and returns the reply as it is, an error too. */
  const callListDrafts = async (args: PageArgs = {}) => {
    token ||= (await w.c.account.createApiToken({ name: "Claude", access: "read", expires: "never" })).token;
    return callToolOverHttp(w.prisma, token, { tool: "list_drafts", args });
  };
  const listDrafts = async (args: PageArgs = {}) => {
    const reply = await callListDrafts(args);
    expect(reply.isError, reply.content[0].text.slice(0, 200)).toBe(false);
    expect(OUTPUT_SCHEMAS.list_drafts.safeParse(reply.structuredContent).success).toBe(true);
    return reply.structuredContent as Listed;
  };
  /** Follows next_cursor from the first page to the last; `between` runs after the first page. */
  const listEveryPage = async (args: PageArgs = {}, between?: (first: Listed) => Promise<unknown>) => {
    let page = await listDrafts(args);
    const pages = [page];
    await between?.(page);
    while (page.next_cursor !== null) {
      page = await listDrafts({ ...args, cursor: page.next_cursor });
      pages.push(page);
    }
    return pages;
  };
  return { ...w, draft, callListDrafts, listDrafts, listEveryPage };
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
    await w.c.entry.approveDraft(await w.versionShown("d1"));
    vi.setSystemTime(daysAgo(1));
    w.draft({ id: "d2", date: "2026-12-19", minutes: 90 });
    await w.c.entry.editAndApprove({ ...(await w.versionShown("d2")), minutes: 30, note: "only the review" });
    vi.setSystemTime(NOW);
    w.draft({ id: "d3", date: "2026-12-20", minutes: 45, proof: "PR 12 merged\nCI green" });
    w.draft({ id: "x1", user: "u2", project: "p9", date: "2026-12-20", minutes: 60 });
    w.draft({ id: "x2", user: "u2", project: "p9", date: "2026-12-20", minutes: 15 });
    await w.callerFor("u2").entry.approveDraft(await w.versionShown("x2", "u2"));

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

    expect(await w.c.entry.approveDraft(await w.versionShown("d1"))).toEqual({ id: "d1", decision: "changed" });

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
    await w.c.entry.approveDraft(await w.versionShown("d1"));
    vi.setSystemTime(NOW);
    const t = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
    const args = { id: "d1", project: "p2", date: "2026-12-20", minutes: 480, note: "more" };
    await callToolOverHttp(w.prisma, t.token, { tool: "update_entry", args });

    const after = { date: "2026-12-20", project: "Acme / App", minutes: 480, note: "more" };
    const approved = { date: "2026-12-19", project: "Acme / Website", minutes: 30, note: "drafted" };
    expect(await w.listDrafts()).toEqual({
      drafts: [{ id: "d1", ...after, proof: [] }],
      next_cursor: null,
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
    const drafts = await w.versionsShown();
    expect(await w.c.entry.approveAll({ drafts })).toEqual({ approved: 50, running: 0, changed: 0 });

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

describe("an assistant reads its drafts a page at a time (issue 1022)", () => {
  const PROOF = Array.from({ length: 5 }, (_, i) => `Proof line ${i}: ${"x".repeat(60)}`).join("\n");
  /** Seeds `count` drafts over `days` days, the days and ids mixed, and returns the ids in the order of the pages. */
  function seed(w: ReturnType<typeof world>, count: number, days: number) {
    const rows = Array.from({ length: count }, (_, i) => ({
      id: `d${String((i * 37) % count).padStart(3, "0")}`,
      date: `2026-12-${String(10 + (i % days)).padStart(2, "0")}`,
    }));
    for (const row of rows) w.draft({ ...row, minutes: 30, proof: PROOF });
    return rows.sort((a, b) => (a.date + a.id < b.date + b.id ? -1 : 1)).map((r) => r.id);
  }
  const idsOf = (pages: Listed[]) => pages.flatMap((p) => p.drafts.map((d) => d.id));

  beforeEach(() => vi.setSystemTime(NOW));

  it("lists 350 drafts with notes and proof, each once, oldest day first, with 'recent' on the first page", async () => {
    const w = world();
    w.draft({ id: "gone", date: "2026-12-10", minutes: 30 });
    await w.c.entry.rejectDraft({ id: "gone" });
    const ids = seed(w, 350, 7);
    w.draft({ id: "x1", user: "u2", project: "p9", date: "2026-12-12", minutes: 60 });

    const pages = await w.listEveryPage();

    expect(new Set(ids).size).toBe(350);
    expect(idsOf(pages)).toEqual(ids);
    expect(pages.map((p) => p.drafts.length)).toEqual([...Array(17).fill(20), 10]);
    expect(pages.map((p) => p.recent.length)).toEqual([1, ...Array(17).fill(0)]);
    expect(idsOf(await w.listEveryPage({ limit: 100 }))).toEqual(ids);
    // Without input the Inbox page and the menu count still get every draft at once.
    const whole = await w.c.entry.drafts();
    expect([whole.drafts.length, whole.nextCursor]).toEqual([350, null]);
  });

  it("loses no other draft when the one the cursor names is rejected between two pages", async () => {
    const w = world();
    const ids = seed(w, 12, 3);

    const pages = await w.listEveryPage({ limit: 5 }, () => w.c.entry.rejectDraft({ id: ids[5] }));

    expect(pages[0].next_cursor).toMatch(new RegExp(`\\|${ids[5]}$`));
    expect(idsOf(pages)).toEqual(ids.filter((id) => id !== ids[5]));
  });

  it("a cursor from another account's list shows only this account's drafts", async () => {
    const w = world();
    w.draft({ id: "mine", date: "2026-12-12", minutes: 30 });
    for (const id of ["x1", "x2"]) w.draft({ id, user: "u2", project: "p9", date: "2026-12-11", minutes: 60 });
    const { nextCursor } = await w.callerFor("u2").entry.drafts({ limit: 1 });

    expect(nextCursor).toBe("2026-12-11|x2");
    expect(idsOf([await w.listDrafts({ cursor: nextCursor ?? undefined })])).toEqual(["mine"]);
  });

  it.each([
    { cursor: "d1" },
    { cursor: "2026-12-10" },
    { cursor: "2026-12-10|" },
    { cursor: "2026-13-40|d1" },
    { cursor: `2026-12-10|${"d".repeat(100)}` },
    { limit: 0 },
    { limit: 101 },
  ])("answers %o with an error", async (args) => {
    const w = world();
    w.draft({ id: "d1", date: "2026-12-10", minutes: 30 });
    expect((await w.callListDrafts(args)).isError).toBe(true);
    await expect(w.c.entry.drafts({ limit: 20, ...args })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
