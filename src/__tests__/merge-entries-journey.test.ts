import { beforeEach, describe, expect, it, vi } from "vitest";

import { NOTE_MAX } from "@/lib/notes";

import { sqliteWorld } from "./billed-world";
import { withEntryWriteHooks } from "./helpers/entry-write-hooks";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["merge"]));

/** The signed-in person's merge, over a migrated SQLite standing in for D1: the merge is one raw UPDATE. */

type Row = {
  user_id: string;
  project_id: string;
  date: string;
  minutes: number;
  note: string;
  started_at: string | null;
  invoice_id: string | null;
  state: "draft" | "confirmed";
};

const LOST = "D1_ERROR: Network connection lost.";
const CHANGED = "Some of these entries changed while they were being merged. Check them and try again.";

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c1', 'App', 10000, 1);
    INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  const add = (id: string, over: Partial<Row> = {}) => {
    const row: Row = {
      user_id: "u1",
      project_id: over.user_id === "u2" ? "p9" : "p1",
      date: "2026-10-16",
      minutes: 60,
      note: `work ${id}`,
      started_at: null,
      invoice_id: null,
      state: "confirmed",
      ...over,
    };
    w.db
      .prepare(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, started_at, invoice_id, state,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z')`,
      )
      .run(id, row.user_id, row.project_id, row.date, row.minutes, row.note, row.started_at, row.invoice_id, row.state);
  };
  /** Every stored entry with all its columns. */
  const stored = () => w.db.prepare("SELECT * FROM time_entries ORDER BY id").all();
  /** The named entries that are still stored, as "id state minutes". */
  const left = (...ids: string[]) =>
    (
      w.db.prepare("SELECT id, state, minutes FROM time_entries ORDER BY id").all() as {
        id: string;
        state: string;
        minutes: number;
      }[]
    )
      .filter((e) => ids.includes(e.id))
      .map((e) => `${e.id} ${e.state} ${e.minutes}`);
  const decisions = () => w.db.prepare("SELECT decision FROM entry_decisions ORDER BY rowid").all();
  return { ...w, add, stored, left, decisions };
}

describe("merge several entries from one day into one", () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
    w.add("a", { minutes: 90, note: "Store features" });
    w.add("b", { minutes: 45, note: "Bird follow-up" });
    w.add("c", { minutes: 30, note: "" });
    w.add("d", { minutes: 20, note: "store features" });
    w.add("run", { started_at: "2026-10-16T09:00:00.000Z" });
    w.add("billed", { invoice_id: "inv1" });
    w.add("draft", { state: "draft" });
    w.add("confirmed");
    w.add("other", { project_id: "p2" });
    w.add("otherday", { date: "2026-10-15" });
    w.add("theirs", { user_id: "u2" });
    w.add("big1", { note: "x".repeat(1500) });
    w.add("big2", { note: "y".repeat(600) });
    w.add("long1", { minutes: 800 });
    w.add("long2", { minutes: 700 });
  });

  it("sums hours, joins distinct descriptions in order, keeps the first entry and deletes the rest", async () => {
    const r = await w.c.entry.merge({ ids: ["a", "b", "c", "d"] });

    expect(r).toEqual({ id: "a", minutes: 185, merged: 4 });
    expect(w.left("a", "b", "c", "d")).toEqual(["a confirmed 185"]);
    expect((await w.row("a")).note).toBe("Store features\nBird follow-up"); // blank and repeat skipped
  });

  it("leaves approved entries confirmed and drafts a draft, and records no change of approved time", async () => {
    for (const id of ["approved1", "approved2", "draft2"]) w.add(id, { state: "draft" });
    for (const id of ["approved1", "approved2"]) await w.c.entry.approveDraft(await w.versionShown(id));
    const before = w.decisions();

    await w.c.entry.merge({ ids: ["approved1", "approved2"] });
    await w.c.entry.merge({ ids: ["draft", "draft2"] });

    expect(w.left("approved1", "approved2")).toEqual(["approved1 confirmed 120"]);
    expect(w.left("draft", "draft2")).toEqual(["draft draft 120"]);
    expect(w.decisions()).toEqual(before);
  });

  it("keeps the entry on the invoice that all of them are on, with the sum", async () => {
    w.add("billed2", { invoice_id: "inv1", minutes: 30 });

    await w.c.entry.merge({ ids: ["billed", "billed2"] });

    expect(w.left("billed", "billed2")).toEqual(["billed confirmed 90"]);
    expect((await w.row("billed")).invoice_id).toBe("inv1");
  });

  it.each([
    ["different projects", ["a", "other"], "different projects"],
    ["different days", ["a", "otherday"], "same day"],
    ["a running timer", ["a", "run"], "running timer"],
    ["a billed and an unbilled entry", ["a", "billed"], "already on an invoice and some are not"],
    ["a draft into a confirmed entry", ["confirmed", "draft"], "drafts and some are confirmed"],
    ["a confirmed entry into a draft", ["draft", "confirmed"], "drafts and some are confirmed"],
    ["more than 24 hours", ["long1", "long2"], "24 hours"],
    ["a description over the limit", ["big1", "big2"], String(NOTE_MAX.toLocaleString("en-US"))],
  ])("refuses %s and changes nothing", async (_n, ids, message) => {
    const before = w.stored();
    await expect(w.c.entry.merge({ ids })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining(message),
    });
    expect(w.stored()).toEqual(before);
  });

  it("never touches someone else's entry", async () => {
    const before = w.stored();
    await expect(w.c.entry.merge({ ids: ["a", "theirs"] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(w.stored()).toEqual(before);
  });

  it("needs two different entries and a signed-in user", async () => {
    const before = w.stored();
    await expect(w.c.entry.merge({ ids: ["a"] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(w.c.entry.merge({ ids: ["a", "a"] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const signedOut = w.callerFor(""); // a session without a user id is signed out
    await expect(signedOut.entry.merge({ ids: ["a", "b"] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(w.stored()).toEqual(before);
  });

  it.each([
    { change: "minutes", sql: "UPDATE time_entries SET minutes = 45" },
    { change: "note", sql: "UPDATE time_entries SET note = 'newer'" },
    { change: "date", sql: "UPDATE time_entries SET date = '2026-10-08'" },
    { change: "project", sql: "UPDATE time_entries SET project_id = 'p2'" },
    { change: "timer", sql: "UPDATE time_entries SET started_at = '2026-10-16T09:00:00.000Z'" },
    { change: "removal", sql: "DELETE FROM time_entries" },
  ])("changes nothing when an entry's $change happens between the read and the write", async ({ sql }) => {
    for (const changed of ["a", "b"]) {
      // A fresh world for the second entry: the first run's change is still stored.
      const run = world();
      run.add("a");
      run.add("b");
      let afterChange: unknown[] = [];
      const racing = withEntryWriteHooks(run.prisma, {
        before: async () => {
          run.db.prepare(`${sql} WHERE id = ?`).run(changed);
          afterChange = run.stored();
        },
      });

      const merging = run.callerFor("u1", racing).entry.merge({ ids: ["a", "b"] });
      await expect(merging, changed).rejects.toMatchObject({ code: "CONFLICT", message: CHANGED });

      expect(afterChange, changed).not.toEqual([]);
      expect(run.stored(), changed).toEqual(afterChange);
    }
  });

  it.each(["draft", "draft2"])(
    "changes nothing when only %s of two drafts is approved in between",
    async (approved) => {
      w.add("draft2", { state: "draft", minutes: 30 });
      const shown = await w.versionShown(approved);
      const racing = withEntryWriteHooks(w.prisma, { before: () => w.c.entry.approveDraft(shown) });

      const merging = w.callerFor("u1", racing).entry.merge({ ids: ["draft", "draft2"] });
      await expect(merging).rejects.toMatchObject({ code: "CONFLICT", message: CHANGED });

      const stateOf = (id: string) => (id === approved ? "confirmed" : "draft");
      expect(w.left("draft", "draft2")).toEqual([`draft ${stateOf("draft")} 60`, `draft2 ${stateOf("draft2")} 30`]);
    },
  );

  it("leaves every entry unchanged when the database fails on the write", async () => {
    const before = w.stored();
    const failing = withEntryWriteHooks(w.prisma, { before: async () => w.failNext(LOST) });

    const merging = w.callerFor("u1", failing).entry.merge({ ids: ["a", "b"] });
    await expect(merging).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    expect(w.stored()).toEqual(before);
  });
});

describe("finding days to merge across a week or month", () => {
  const e = (id: string, date: string, project_id: string, minutes = 30) => ({
    id,
    date,
    project_id,
    minutes,
    note: id,
    started_at: null,
  });

  it("lists only (day, project) pairs with 2+ entries, oldest first", async () => {
    const { findMergeGroups } = await import("@/lib/merge-entries");
    const groups = findMergeGroups([
      e("a", "2026-10-16", "p1"),
      e("b", "2026-10-14", "p1"),
      e("c", "2026-10-16", "p1"),
      e("d", "2026-10-16", "p2"), // same day, other project: not a pair
      e("f", "2026-10-14", "p1"),
      e("g", "2026-10-14", "p1"),
    ]);
    expect(groups.map((g) => [g.date, g.projectId, g.entries.map((x) => x.id)])).toEqual([
      ["2026-10-14", "p1", ["b", "f", "g"]],
      ["2026-10-16", "p1", ["a", "c"]],
    ]);
  });

  it("returns nothing when every day has one entry per project", async () => {
    const { findMergeGroups } = await import("@/lib/merge-entries");
    expect(findMergeGroups([e("a", "2026-10-14", "p1"), e("b", "2026-10-15", "p1")])).toEqual([]);
  });
});
