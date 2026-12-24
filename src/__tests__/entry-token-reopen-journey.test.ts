import { describe, expect, it, vi } from "vitest";

import { callerFor as mcpCallerFor } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";
import { withEntryWriteHooks } from "./helpers/entry-write-hooks";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["merge"]));

/**
 * An access token's change to an entry the person approved makes it a draft again, in the same
 * statement, and records what was approved and what the token changed (issue 1015). The person's own changes leave it
 * confirmed. The real procedures and Prisma client run over a migrated SQLite standing in for D1. Races with
 * invoice.create are in draft-not-invoiced-journey.test.ts.
 */

const DAY = "2026-10-09";
const LOST = "D1_ERROR: Network connection lost.";
const TOKENS = [{ draftsOnly: true }, { draftsOnly: false }];

type Row = { id?: string; date?: string; minutes?: number; note?: string; state?: string; user?: string };

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c1', 'App', 10000, 1);
    INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  /** An entry on DAY: 30 minutes "logged" on p1 unless said otherwise. "confirmed" = it never was a draft. */
  const add = ({ id = "d1", date = DAY, minutes = 30, note = "logged", state = "draft", user = "u1" }: Row = {}) =>
    w.db
      .prepare(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z')`,
      )
      .run(id, user, user === "u1" ? "p1" : "p9", date, minutes, note, state);
  const approved = async (row: Row = {}) => {
    add(row);
    const { id = "d1", user = "u1" } = row;
    await w.callerFor(user).entry.approveDraft(await w.versionShown(id, user));
  };
  const bill = (id: string) => w.db.prepare("UPDATE time_entries SET invoice_id = 'inv1' WHERE id = ?").run(id);
  /** Every entry but the billed e2 of sqliteWorld, as "id state minutes". */
  const entries = () =>
    (
      w.db.prepare("SELECT id, state, minutes FROM time_entries WHERE id <> 'e2' ORDER BY id").all() as {
        id: string;
        state: string;
        minutes: number;
      }[]
    ).map((e) => `${e.id} ${e.state} ${e.minutes}`);
  const records = () =>
    w.db
      .prepare(
        `SELECT entry_id, decision, date, project_id, minutes, note, date_before, project_id_before, minutes_before,
           note_before FROM entry_decisions ORDER BY rowid`,
      )
      .all() as Record<string, unknown>[];
  const reopened = () => records().filter((r) => r.decision === "reopened");
  const asToken = (settings: { draftsOnly?: boolean } = {}, client = w.prisma) =>
    mcpCallerFor(client, "u1", { tokenId: "t1", tokenName: "Claude", ...settings });
  return { ...w, add, approved, bill, entries, records, reopened, asToken };
}

const BEFORE = { date_before: DAY, project_id_before: "p1", minutes_before: 30, note_before: "logged" };
const REOPENED = { entry_id: "d1", decision: "reopened", date: DAY, project_id: "p1", note: "logged", ...BEFORE };

describe("an access token changes an entry the person approved", () => {
  it("update_entry makes it a draft again, says so in the reply, and takes it out of the unbilled time", async () => {
    const w = world();
    await w.approved();
    const t = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });

    const reply = await callToolOverHttp(w.prisma, t.token, { tool: "update_entry", args: { id: "d1", minutes: 480 } });

    expect(reply.structuredContent.updated).toMatchObject({ id: "d1", state: "draft", minutes: 480 });
    expect(w.entries()).toEqual(["d1 draft 480"]);
    expect(await w.c.invoice.unbilled()).toEqual([]);
    expect(w.records()).toEqual([
      expect.objectContaining({ entry_id: "d1", decision: "approved", minutes: 30, date_before: null }),
      { ...REOPENED, minutes: 480 },
    ]);
  });

  it.each(TOKENS)("set_day_totals and update_entry do the same for a token with %o", async (token) => {
    const w = world();
    await w.approved();
    await w.approved({ id: "d2", date: "2026-10-10" });

    const cells = [{ date: DAY, minutes: 480 }];
    expect(await w.asToken(token).entry.bulkSet({ projectId: "p1", cells })).toMatchObject({ updated: 1, skipped: [] });
    expect(await w.asToken(token).entry.update({ id: "d2", minutes: 480 })).toMatchObject({ state: "draft" });

    expect(w.entries()).toEqual(["d1 draft 480", "d2 draft 480"]);
    expect(await w.c.invoice.unbilled()).toEqual([]);
    expect(w.reopened()).toMatchObject([{ ...REOPENED, minutes: 480 }, { entry_id: "d2" }]);
  });

  it.each([
    [{ date: "2026-10-08" }, { date: "2026-10-08" }],
    [{ projectId: "p2" }, { project_id: "p2" }],
    [{ note: "" }, { note: "" }],
  ])("a change of only %o reopens it too", async (change, stored) => {
    const w = world();
    await w.approved();
    await w.asToken().entry.update({ id: "d1", ...change });
    expect(w.entries()).toEqual(["d1 draft 30"]);
    expect(w.reopened()).toEqual([{ ...REOPENED, minutes: 30, ...stored }]);
  });

  it("records the values the person left when they edited it after approving it", async () => {
    const w = world();
    await w.approved();
    await w.c.entry.update({ id: "d1", minutes: 45, note: "mine" });
    await w.asToken().entry.update({ id: "d1", minutes: 480 });
    expect(w.reopened()).toMatchObject([{ minutes: 480, note: "mine", minutes_before: 45, note_before: "mine" }]);
  });

  it("the person can approve the reopened draft again, with the token's values", async () => {
    const w = world();
    await w.approved();
    await w.asToken().entry.update({ id: "d1", minutes: 480 });

    expect(await w.c.entry.approveDraft(await w.versionShown("d1"))).toEqual({ id: "d1", decision: "approved" });

    expect(w.entries()).toEqual(["d1 confirmed 480"]);
    expect(w.records().map((r) => [r.decision, r.minutes])).toEqual([
      ["approved", 30],
      ["reopened", 480],
      ["approved", 480],
    ]);
  });

  it("a timer the person resumed is stopped as a draft by the token, and stays confirmed when the person stops it", async () => {
    for (const stopper of ["stop", "start", "person"] as const) {
      const w = world();
      await w.approved();
      await w.c.entry.resume({ id: "d1" });
      const started = new Date(Date.now() - 24.5 * 60_000).toISOString();
      w.db.prepare("UPDATE time_entries SET started_at = ? WHERE id = 'd1'").run(started);

      if (stopper === "stop") expect(await w.asToken().entry.stop()).toMatchObject({ state: "draft", minutes: 55 });
      if (stopper === "start") await w.asToken().entry.start({ projectId: "p2", date: DAY, note: "next" });
      if (stopper === "person") await w.c.entry.stop();

      const isPerson = stopper === "person";
      expect(w.entries(), stopper).toContain(isPerson ? "d1 confirmed 55" : "d1 draft 55");
      expect((await w.row("d1")).started_at, stopper).toBeNull();
      expect(w.reopened(), stopper).toEqual(isPerson ? [] : [{ ...REOPENED, minutes: 55 }]);
    }
  });
});

describe("what stays as it is", () => {
  it("the signed-in person's own changes leave it confirmed and add no record", async () => {
    const w = world();
    await w.approved();
    await w.c.entry.update({ id: "d1", minutes: 480, date: "2026-10-08", projectId: "p2", note: "mine" });
    expect(w.entries()).toEqual(["d1 confirmed 480"]);
    await w.c.entry.bulkSet({ projectId: "p2", cells: [{ date: "2026-10-08", minutes: 60 }] });
    expect(w.entries()).toEqual(["d1 confirmed 60"]);
    expect(w.reopened()).toEqual([]);
  });

  it("a token that sends the same values leaves it confirmed and adds no record", async () => {
    const w = world();
    await w.approved();
    const same = { id: "d1", minutes: 30, date: DAY, projectId: "p1", note: "logged" };
    expect(await w.asToken().entry.update(same)).toMatchObject({ state: "confirmed" });
    await w.asToken().entry.bulkSet({ projectId: "p1", cells: [{ date: DAY, minutes: 30 }], note: "logged" });
    expect(w.entries()).toEqual(["d1 confirmed 30"]);
    expect(w.reopened()).toEqual([]);
  });

  it("time that never was a draft stays confirmed, a waiting draft stays a draft, and neither is recorded", async () => {
    const w = world();
    w.add({ id: "app", state: "confirmed" });
    w.add({ id: "d1" });
    for (const id of ["app", "d1"]) await w.asToken().entry.update({ id, minutes: 60 });
    expect(w.entries()).toEqual(["app confirmed 60", "d1 draft 60"]);
    expect(w.records()).toEqual([]);
  });

  it("another account's entry answers NOT_FOUND and nothing is written", async () => {
    const w = world();
    await w.approved();
    await w.approved({ id: "x1", user: "u2" });
    const refused = { code: "NOT_FOUND" };
    await expect(w.asToken().entry.update({ id: "x1", minutes: 480 })).rejects.toMatchObject(refused);
    await expect(w.asToken().entry.merge({ ids: ["d1", "x1"] })).rejects.toMatchObject(refused);
    expect(w.entries()).toEqual(["d1 confirmed 30", "x1 confirmed 30"]);
    expect(w.reopened()).toEqual([]);
  });

  it("approved time on an invoice can't be changed by a token: refused by name, or the day is skipped", async () => {
    const w = world();
    await w.approved();
    await w.approved({ id: "d2" });
    for (const id of ["d1", "d2"]) w.bill(id);
    await w.approved({ id: "d3", date: "2026-10-10" });
    const refused = { code: "BAD_REQUEST", message: expect.stringContaining("INV-2026-004") };
    const agent = w.asToken();

    for (const change of [{ minutes: 480 }, { note: "new" }, { date: "2026-10-08" }]) {
      await expect(agent.entry.update({ id: "d1", ...change })).rejects.toMatchObject(refused);
    }
    await expect(agent.entry.merge({ ids: ["d1", "d2"] })).rejects.toMatchObject(refused);
    w.db.exec("DELETE FROM time_entries WHERE id = 'd2'"); // one entry on DAY, so set_day_totals reaches it
    const cells = [DAY, "2026-10-10"].map((date) => ({ date, minutes: 30 }));
    expect(await agent.entry.bulkSet({ projectId: "p1", cells, note: "new" })).toMatchObject({
      updated: 1,
      skipped: [DAY],
    });

    expect(w.entries()).toEqual(["d1 confirmed 30", "d3 draft 30"]);
    expect(await w.row("d1")).toMatchObject({ invoice_id: "inv1", note: "logged", date: DAY });
    expect(w.reopened().map((r) => r.entry_id)).toEqual(["d3"]);
  });
});

describe("an access token merges entries", () => {
  it.each(["confirmed", "approved"])("approved time with %s time: the kept entry is a draft again", async (other) => {
    const w = world();
    await w.approved();
    if (other === "approved") await w.approved({ id: "d2", minutes: 20, note: "more" });
    else w.add({ id: "d2", minutes: 20, note: "more", state: "confirmed" });

    expect(await w.asToken().entry.merge({ ids: ["d1", "d2"] })).toEqual({ id: "d1", minutes: 50, merged: 2 });

    expect(w.entries()).toEqual(["d1 draft 50"]);
    expect(w.reopened()).toEqual([{ ...REOPENED, minutes: 50, note: "logged\nmore" }]);
  });

  it("waiting drafts become one draft with no record, also 20 at once", async () => {
    const w = world();
    const ids = Array.from({ length: 20 }, (_, i) => `d${i + 1}`);
    for (const id of ids) w.add({ id, minutes: 10 });
    await w.asToken().entry.merge({ ids });
    expect(w.entries()).toEqual(["d1 draft 200"]);
    expect(w.records()).toEqual([]);
  });

  it.each(TOKENS)("approved time is never folded into time that never was a draft (token with %o)", async (token) => {
    const w = world();
    w.add({ id: "app", minutes: 450, note: "typed", state: "confirmed" });
    await w.approved();

    await expect(w.asToken(token).entry.merge({ ids: ["app", "d1"] })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("Put an approved entry first."),
    });

    expect(w.entries()).toEqual(["app confirmed 450", "d1 confirmed 30"]);
    expect([(await w.row("app")).note, (await w.row("d1")).note]).toEqual(["typed", "logged"]);
    expect(w.reopened()).toEqual([]);
  });

  it("time that never was a draft merges as before, on one invoice or on none", async () => {
    for (const isBilled of [true, false]) {
      const w = world();
      for (const id of ["a1", "a2"]) {
        w.add({ id, state: "confirmed" });
        if (isBilled) w.bill(id);
      }
      await w.asToken().entry.merge({ ids: ["a1", "a2"] });
      expect(w.entries()).toEqual(["a1 confirmed 60"]);
      expect((await w.row("a1")).invoice_id).toBe(isBilled ? "inv1" : null);
      expect(w.records()).toEqual([]);
    }
  });

  it("the person's own merge of the same entries gives one confirmed entry", async () => {
    const w = world();
    w.add({ id: "app", minutes: 450, state: "confirmed" });
    await w.approved();
    await w.c.entry.merge({ ids: ["app", "d1"] });
    expect(w.entries()).toEqual(["app confirmed 480"]);
    expect(w.reopened()).toEqual([]);
  });
});

describe("the change and its record are one step", () => {
  it("an approval between the token's read and its write never confirms the token's values", async () => {
    for (const call of ["update", "merge"] as const) {
      const w = world();
      w.add();
      w.add({ id: "d2" });
      const drafts = await w.versionsShown();
      const racing = withEntryWriteHooks(w.prisma, { before: () => w.c.entry.approveAll({ drafts }) });
      const agent = w.asToken({}, racing);

      if (call === "update") await agent.entry.update({ id: "d1", minutes: 60 });
      else await agent.entry.merge({ ids: ["d1", "d2"] });

      expect(w.entries(), call).toEqual(call === "update" ? ["d1 draft 60", "d2 confirmed 30"] : ["d1 draft 60"]);
      expect(w.reopened(), call).toEqual([{ ...REOPENED, minutes: 60 }]);
    }
  });

  it("an entry the person rejects or deletes just before the write answers NOT_FOUND, or CONFLICT for a merge", async () => {
    const w = world();
    w.add();
    w.add({ id: "d2" });
    w.add({ id: "d3" });
    const reject = async (id: string) => w.c.entry.rejectDraft(await w.versionShown(id));
    const rejecting = (id: string) => w.asToken({}, withEntryWriteHooks(w.prisma, { before: () => reject(id) }));

    await expect(rejecting("d1").entry.update({ id: "d1", minutes: 60 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(rejecting("d3").entry.merge({ ids: ["d2", "d3"] })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(w.entries()).toEqual(["d2 draft 30"]);
  });

  it.each([
    { field: "minutes", sql: "minutes = 45" },
    { field: "note", sql: "note = 'theirs'" },
    { field: "date", sql: "date = '2026-10-08'" },
    { field: "project", sql: "project_id = 'p2'" },
    { field: "timer", sql: "started_at = '2026-10-09T09:00:00.000Z'" },
  ])("a merge changes nothing when an entry's $field changed after it was read (issue 1022)", async ({ sql }) => {
    for (const changed of ["d1", "d2"]) {
      const w = world();
      await w.approved();
      await w.approved({ id: "d2" });
      const stored = () => w.db.prepare("SELECT * FROM time_entries ORDER BY id").all();
      let left: unknown[] = [];
      const racing = withEntryWriteHooks(w.prisma, {
        before: async () => {
          w.db.prepare(`UPDATE time_entries SET ${sql} WHERE id = ?`).run(changed);
          left = stored();
        },
      });

      await expect(w.asToken({}, racing).entry.merge({ ids: ["d1", "d2"] }), changed).rejects.toMatchObject({
        code: "CONFLICT",
        message: "Some of these entries changed while they were being merged. Check them and try again.",
      });

      expect(left, changed).toHaveLength(3); // d1, d2 and the billed e2
      expect(stored(), changed).toEqual(left);
      expect(w.reopened(), changed).toEqual([]);
    }
  });

  it("a change refused for an invoice that is undone right after answers CONFLICT, not NOT_FOUND (issue 1022)", async () => {
    const w = world();
    await w.approved();
    w.bill("d1");
    const undone = withEntryWriteHooks(w.prisma, {
      after: async () => w.db.exec("UPDATE time_entries SET invoice_id = NULL WHERE id = 'd1'"),
    });

    await expect(w.asToken({}, undone).entry.update({ id: "d1", note: "new" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This entry changed while it was being saved. Try again.",
    });

    expect(await w.row("d1")).toMatchObject({ state: "confirmed", note: "logged", minutes: 30, invoice_id: null });
    expect(w.reopened()).toEqual([]);
    expect(await w.asToken().entry.update({ id: "d1", note: "new" })).toMatchObject({ state: "draft", note: "new" });
  });

  it("a database failure leaves the entries unchanged, or the whole change done and recorded once", async () => {
    for (const call of ["update", "merge"] as const) {
      for (const failure of ["on the write", "after the write"] as const) {
        const w = world();
        await w.approved();
        await w.approved({ id: "d2" });
        const fail = async () => w.failNext(LOST);
        const hooks = failure === "on the write" ? { before: fail } : { after: fail };
        const agent = w.asToken({}, withEntryWriteHooks(w.prisma, hooks));

        await Promise.allSettled([
          call === "update" ? agent.entry.update({ id: "d1", minutes: 60 }) : agent.entry.merge({ ids: ["d1", "d2"] }),
        ]);
        w.failNext("", 0); // drop a fault no statement met

        const label = `${call}, ${failure}`;
        const others = call === "update" ? ["d2 confirmed 30"] : [];
        const isDone = failure === "after the write";
        expect(w.entries(), label).toEqual(
          isDone ? ["d1 draft 60", ...others] : ["d1 confirmed 30", "d2 confirmed 30"],
        );
        expect(w.reopened(), label).toHaveLength(isDone ? 1 : 0);
      }
    }
  });
});
