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

const SEEDED_AT = "2026-10-01T10:00:00.000Z";
/** What an approval sends for drafts that did not change since they were seeded: each id with the version shown. */
const seeded = (id: string) => ({ id, updatedAt: SEEDED_AT });

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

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
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      )
      .run(row.id, row.user ?? "u1", row.project ?? "p1", row.date, row.minutes, row.note ?? "", SEEDED_AT, SEEDED_AT);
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
  const asToken = (userId: string, settings: { draftsOnly?: boolean } = {}) =>
    mcpCallerFor(w.prisma, userId, { ...token, ...settings });
  return { ...w, draft, stateOf, decisions, asToken };
}

describe("the person decides on drafts", () => {
  it("approving one draft confirms it, counts it as unbilled and records 'approved' with its copy", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 90, note: "login fix" });
    expect(await w.c.invoice.unbilled()).toEqual([]); // a draft is never ready to bill

    expect(await w.c.entry.approveDraft(seeded("d1"))).toEqual({ id: "d1", decision: "approved" });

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

    const drafts = ["d1", "d2", "d3"].map(seeded);
    expect(await w.c.entry.approveAll({ drafts })).toEqual({ approved: 3, running: 0, changed: 0 });

    expect(["d1", "d2", "d3", "x1"].map(w.stateOf)).toEqual(["confirmed", "confirmed", "confirmed", "draft"]);
    expect(w.decisions().map((d) => [d.entry_id, d.decision])).toEqual([
      ["d1", "approved"],
      ["d2", "approved"],
      ["d3", "approved"],
    ]);
    expect(w.decisions("u2")).toEqual([]);
    // Drafts already confirmed are in none of the counts.
    expect(await w.c.entry.approveAll({ drafts })).toEqual({ approved: 0, running: 0, changed: 0 });
  });

  it("a draft logged right after the decision's first write stays a draft with no decision row", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    w.afterNextWrite(() => w.draft({ id: "d2", date: "2026-10-09", minutes: 30 }));

    const answer = await w.c.entry.approveAll({ drafts: [seeded("d1")] });
    expect(answer).toEqual({ approved: 1, running: 0, changed: 0 });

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

    // d3 is named too, but it is on another date: it waits, so it counts as changed.
    const drafts = ["d1", "d2", "d3", "d4"].map(seeded);
    const answer = await w.c.entry.approveDay({ date: "2026-10-09", drafts });
    expect(answer).toEqual({ approved: 2, running: 1, changed: 1 });

    expect(["d1", "d2", "d3", "d4"].map(w.stateOf)).toEqual(["confirmed", "confirmed", "draft", "draft"]);
    await expect(w.c.entry.approveDraft(seeded("d4"))).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Stop the timer first.",
    });
  });

  it("edit then approve stores the new values, confirms, and records 'changed' with before and after", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 90, note: "drafted note" });

    const edit = { projectId: "p2", minutes: 60, note: "what I really did" };
    await w.c.entry.editAndApprove({ ...seeded("d1"), ...edit });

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

    const theirs = { ...seeded("d1"), projectId: "p9", minutes: 60 };
    await expect(w.c.entry.editAndApprove(theirs)).rejects.toMatchObject({ code: "NOT_FOUND" });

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
      const shown = { id, updatedAt: id === "e2" ? "2026-10-03T10:00:00.000Z" : SEEDED_AT };
      await expect(w.c.entry.approveDraft(shown), id).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(w.c.entry.rejectDraft({ id }), id).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(w.c.entry.editAndApprove({ ...shown, minutes: 5 }), id).rejects.toMatchObject({ code: "NOT_FOUND" });
    }

    expect(w.stateOf("x1")).toBe("draft");
    expect(w.stateOf("e2")).toBe("confirmed");
    expect([...w.decisions("u1"), ...w.decisions("u2")]).toEqual([]);
  });

  it("a running draft can't be approved, is counted by approve all, and can be rejected", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 5 });
    w.db.prepare("UPDATE time_entries SET started_at = '2026-10-09T09:00:00.000Z' WHERE id = 'd1'").run();
    const refused = { code: "BAD_REQUEST", message: "Stop the timer first." };

    const drafts = [seeded("d1")];
    const stillRuns = { approved: 0, running: 1, changed: 0 };
    await expect(w.c.entry.approveDraft(seeded("d1"))).rejects.toMatchObject(refused);
    await expect(w.c.entry.editAndApprove({ ...seeded("d1"), minutes: 5 })).rejects.toMatchObject(refused);
    expect(await w.c.entry.approveDay({ date: "2026-10-09", drafts })).toEqual(stillRuns);
    expect(await w.c.entry.approveAll({ drafts })).toEqual(stillRuns);
    expect(w.stateOf("d1")).toBe("draft");
    expect(w.decisions()).toEqual([]);

    expect(await w.c.entry.rejectDraft({ id: "d1" })).toEqual({ id: "d1", decision: "rejected" });
    expect(w.stateOf("d1")).toBeUndefined();
    expect(w.decisions().map((d) => [d.entry_id, d.decision])).toEqual([["d1", "rejected"]]);
  });

  it("deleting a draft, or its whole project, records no decision", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    w.draft({ id: "d2", date: "2026-10-09", minutes: 60, project: "p2" });

    await w.c.entry.delete({ id: "d1" });
    w.db.exec("DELETE FROM projects WHERE id = 'p2'");

    expect(["d1", "d2"].map(w.stateOf)).toEqual([undefined, undefined]);
    expect(w.decisions()).toEqual([]);
  });
});

describe("the record compares with the draft as first logged", () => {
  it("a draft edited before it is approved is recorded as 'changed' with the values first logged", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60, note: "logged" });
    await w.c.entry.update({ id: "d1", minutes: 20 });

    expect(await w.c.entry.approveDraft(await w.versionShown("d1"))).toEqual({ id: "d1", decision: "changed" });

    expect(w.decisions()).toMatchObject([
      { decision: "changed", minutes: 20, note: "logged", minutes_before: 60, note_before: "logged" },
    ]);
  });

  it("an edit of only the date, project or note is 'changed', and an edit that changes nothing is 'approved'", async () => {
    const w = world();
    const edits = { d1: { date: "2026-10-08" }, d2: { projectId: "p2" }, d3: { note: "other" }, d4: { minutes: 60 } };
    for (const id of Object.keys(edits)) w.draft({ id, date: "2026-10-09", minutes: 60, note: "logged" });

    for (const [id, edit] of Object.entries(edits)) await w.c.entry.editAndApprove({ ...seeded(id), ...edit });

    expect(w.decisions().map((d) => [d.entry_id, d.decision])).toEqual([
      ["d1", "changed"],
      ["d2", "changed"],
      ["d3", "changed"],
      ["d4", "approved"],
    ]);
  });

  it("an assistant's timer draft approved untouched is recorded as 'approved'", async () => {
    const w = world();
    const agent = w.asToken("u1", { draftsOnly: true });
    const { id } = await agent.entry.start({ projectId: "p1", date: "2026-10-09", note: "timer" });
    // Started 25 minutes ago, so the stopped minutes differ from the 0 the draft was inserted with.
    w.db.prepare("UPDATE time_entries SET started_at = ? WHERE id = ?").run(minutesAgo(25), id);
    const { minutes } = await agent.entry.stop();
    expect(w.stateOf(id)).toBe("draft");
    expect(minutes).toBeGreaterThanOrEqual(25);

    expect(await w.c.entry.approveDraft(await w.versionShown(id))).toEqual({ id, decision: "approved" });

    expect(w.decisions()).toMatchObject([{ decision: "approved", minutes, minutes_before: null }]);
  });

  it("a rejected draft is recorded with the minutes first logged, not with a later edit", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    await w.c.entry.update({ id: "d1", minutes: 20 });

    await w.c.entry.rejectDraft({ id: "d1" });

    expect(w.decisions()).toMatchObject([{ decision: "rejected", minutes: 60, minutes_before: null }]);
  });
});

describe("a decision and its record are one step", () => {
  it("an assistant's edit right after the decision's first write never makes the record differ from the entry", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 30 });
    w.afterNextWrite(() => w.db.exec("UPDATE time_entries SET minutes = 480 WHERE id = 'd1' AND state = 'draft'"));

    await w.c.entry.approveDraft(seeded("d1"));

    expect(await w.row("d1")).toMatchObject({ state: "confirmed", minutes: 30 });
    expect(w.decisions()).toMatchObject([{ decision: "approved", minutes: 30 }]);
  });

  it("a timer resumed right after the decision's first write never leaves a confirmed, running entry", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 30 });
    w.afterNextWrite(() =>
      w.db.exec("UPDATE time_entries SET started_at = '2026-10-09T09:00:00.000Z' WHERE id = 'd1' AND state = 'draft'"),
    );

    await w.c.entry.approveDraft(seeded("d1"));

    expect(await w.row("d1")).toMatchObject({ state: "confirmed", started_at: null });
  });

  it("two 'approve all' at once count and record each draft once", async () => {
    const w = world();
    for (const id of ["d1", "d2", "d3"]) w.draft({ id, date: "2026-10-09", minutes: 60 });

    const approveAll = () => w.c.entry.approveAll({ drafts: ["d1", "d2", "d3"].map(seeded) });
    const [first, second] = await Promise.all([approveAll(), approveAll()]);

    expect(first.approved + second.approved).toBe(3);
    expect(w.decisions().map((d) => d.entry_id)).toEqual(["d1", "d2", "d3"]);
  });

  it.each(["approve first", "reject first"])(
    "approve and reject at once (%s): one wins and is recorded",
    async (order) => {
      const w = world();
      w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
      const approve = () => w.c.entry.approveDraft(seeded("d1"));
      const reject = () => w.c.entry.rejectDraft({ id: "d1" });

      const calls = order === "approve first" ? [approve, reject] : [reject, approve];
      const results = await Promise.allSettled(calls.map((call) => call()));

      const won = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.decision] : []));
      const lost = results.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
      expect(won).toHaveLength(1);
      expect(lost).toEqual([expect.objectContaining({ code: "NOT_FOUND" })]);
      expect(w.decisions().map((d) => d.decision)).toEqual(won);
      expect(w.stateOf("d1")).toBe(won[0] === "approved" ? "confirmed" : undefined);
    },
  );

  it("a database failure at any statement leaves no decision on a waiting draft, and a retry records one", async () => {
    const LOST = "D1_ERROR: Network connection lost.";
    for (const decision of ["approveDraft", "approveAll", "rejectDraft"] as const) {
      for (const failure of ["first statement", "after the first write"]) {
        const w = world();
        w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
        const shown = seeded("d1");
        const decide = () =>
          decision === "approveAll" ? w.c.entry.approveAll({ drafts: [shown] }) : w.c.entry[decision](shown);
        if (failure === "first statement") w.failNext(LOST);
        else w.afterNextWrite(() => w.failNext(LOST));

        await Promise.allSettled([decide()]);
        w.failNext("", 0); // drop a fault no statement met

        const { drafts, recent } = await w.c.entry.drafts();
        const waiting = drafts.map((d) => d.id);
        expect(
          recent.filter((d) => waiting.includes(d.entry_id)),
          `${decision}, ${failure}`,
        ).toEqual([]);

        await Promise.allSettled([decide()]);
        expect(w.decisions(), `${decision}, ${failure}`).toHaveLength(1);
        expect(w.stateOf("d1")).toBe(decision === "rejectDraft" ? undefined : "confirmed");
      }
    }
  });
});

describe("an access token never decides", () => {
  it("is refused with FORBIDDEN on every decision and changes nothing", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-09", minutes: 60 });
    const agent = w.asToken("u1");
    const refused = { code: "FORBIDDEN", message: "Only you can approve or reject drafts, in the app." };

    await expect(agent.entry.approveDraft(seeded("d1"))).rejects.toMatchObject(refused);
    const drafts = [seeded("d1")];
    await expect(agent.entry.approveAll({ drafts })).rejects.toMatchObject(refused);
    await expect(agent.entry.rejectDraft({ id: "d1" })).rejects.toMatchObject(refused);
    await expect(agent.entry.approveDay({ date: "2026-10-09", drafts })).rejects.toMatchObject(refused);
    await expect(agent.entry.editAndApprove({ ...seeded("d1"), minutes: 5 })).rejects.toMatchObject(refused);

    expect(w.stateOf("d1")).toBe("draft");
    expect(w.decisions()).toEqual([]);
  });

  it("no MCP tool approves or rejects", () => {
    expect(TOOLS.map((t) => t.name).filter((name) => /approve|reject/i.test(name))).toEqual([]);
    expect(TOOLS.map((t) => t.name)).toContain("list_drafts");
  });
});
