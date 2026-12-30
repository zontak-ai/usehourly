import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ENTRY_GONE } from "@/lib/entry-gone";
import { callerFor as mcpCallerFor } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";

/**
 * Undo after deleting an entry: `entry.delete` with `undoable` answers with a signed copy of the row, and
 * `entry.restore` brings that same entry back. The real procedures and Prisma client run over a migrated SQLite
 * standing in for D1; u1 has one billed entry (e2), u2 owns nothing.
 */

beforeEach(() => vi.stubEnv("AUTH_SECRET", "test-secret"));
afterEach(() => vi.unstubAllEnvs());

const DATE = "2026-10-05";
const MONTH = { from: "2026-10-01", to: "2026-10-31" };
const CANNOT_RESTORE = { code: "BAD_REQUEST", message: "That entry can't be brought back." };
const PROJECT_GONE = {
  code: "NOT_FOUND",
  message: "This entry's project was deleted, so the entry can't be brought back.",
};

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable)
    VALUES ('p2', 'u1', 'c1', 'App', 10000, 1);`);
  const token = mcpCallerFor(w.prisma, "u1", {
    tokenId: "t1",
    tokenName: "Claude",
    draftsOnly: true,
    proof: ["commit abc", "PR 12"],
  });
  /** Every column of an entry's row, or undefined when there is none. */
  const stored = (id: string) => w.db.prepare("SELECT * FROM time_entries WHERE id = ?").get(id);
  /** The row without `updated_at`, the one column a restore writes anew. */
  const kept = (id: string) => {
    const { updated_at: _updatedAt, ...columns } = stored(id) ?? {};
    return columns;
  };
  const countOf = (projectId: string) =>
    w.db.prepare("SELECT COUNT(*) AS n FROM time_entries WHERE project_id = ?").get(projectId)?.n;
  const decisions = () =>
    w.db.prepare("SELECT decision, minutes, minutes_before FROM entry_decisions ORDER BY rowid").all();
  const remove = async (id: string) => {
    const { undo } = await w.c.entry.delete({ id, undoable: true });
    if (!undo) throw new Error("the delete answered without a copy");
    return undo;
  };
  const log = (projectId = "p2", key?: string) =>
    w.c.entry.create({ projectId, date: DATE, minutes: 90, note: 'nav "menu"\nfix', key });
  const logDraft = () => token.entry.create({ projectId: "p2", date: DATE, minutes: 60, note: "login", key: "k1" });
  const approve = async (id: string) => w.c.entry.approveDraft(await w.versionShown(id));
  return { ...w, token, stored, kept, countOf, decisions, remove, log, logDraft, approve };
}

/** What the screens show of the account's month. */
async function figures(w: ReturnType<typeof world>) {
  const entries = await w.c.entry.list(MONTH);
  return {
    totals: await w.c.project.totals(MONTH),
    unbilled: await w.c.invoice.unbilled(),
    entries: entries.map(({ updated_at: _updatedAt, ...entry }) => entry),
  };
}

describe("Undo after deleting an entry (issue 1335)", () => {
  it("brings a confirmed entry back with every column, its id and the same totals", async () => {
    const w = world();
    const { id } = await w.log();
    const row = w.kept(id);
    const before = await figures(w);

    const copy = await w.remove(id);
    expect(w.stored(id)).toBeUndefined();
    expect(await w.c.entry.restore(copy)).toEqual({ id });

    expect(w.kept(id)).toEqual(row);
    expect(await figures(w)).toEqual(before);
    expect(before.entries[0]).toMatchObject({ id, non_billable: false, project: { billable: true } });
  });

  it("brings a token's draft back as a draft, which the person can approve", async () => {
    const w = world();
    const { id } = await w.logDraft();
    const row = w.kept(id);
    expect(row).toMatchObject({
      state: "draft",
      logged_by: "Claude",
      logged_by_token_id: "t1",
      proof: "commit abc\nPR 12",
      retry_key: "k1",
      drafted_date: DATE,
      drafted_project_id: "p2",
      drafted_minutes: 60,
      drafted_note: "login",
    });

    await w.c.entry.restore(await w.remove(id));

    expect(w.kept(id)).toEqual(row);
    expect((await w.c.entry.drafts()).drafts.map((d) => d.id)).toEqual([id]);
    expect(await w.approve(id)).toEqual({ id, decision: "approved" });
  });

  it("keeps the first-logged minutes of an edited draft, so approving it still records 'changed'", async () => {
    const w = world();
    const { id } = await w.logDraft();
    await w.c.entry.update({ id, minutes: 30 });

    await w.c.entry.restore(await w.remove(id));

    expect(w.stored(id)).toMatchObject({ minutes: 30, drafted_minutes: 60 });
    expect(await w.approve(id)).toEqual({ id, decision: "changed" });
    expect(w.decisions()).toEqual([{ decision: "changed", minutes: 30, minutes_before: 60 }]);
  });

  it("keeps the person's approval, so a token's later change makes the entry a draft again", async () => {
    const w = world();
    const { id } = await w.logDraft();
    await w.approve(id);
    const recorded = w.decisions();

    await w.c.entry.restore(await w.remove(id));

    expect(w.stored(id)).toMatchObject({ state: "confirmed", decision: "approved" });
    expect(w.decisions()).toEqual(recorded);
    await w.token.entry.update({ id, minutes: 120 });
    expect(w.stored(id)).toMatchObject({ state: "draft", decision: null });
  });

  it("refuses another account, a changed copy and an access token, and makes no row", async () => {
    const w = world();
    const { id } = await w.log();
    const copy = await w.remove(id);

    await expect(w.callerFor("u2").entry.restore(copy)).rejects.toMatchObject(CANNOT_RESTORE);
    for (const [from, to] of [
      ['"minutes":90', '"minutes":900'],
      ['"logged_by":null', '"logged_by":"Claude"'],
    ]) {
      const changed = copy.copy.replace(from, to);
      expect(changed).not.toBe(copy.copy);
      await expect(w.c.entry.restore({ ...copy, copy: changed })).rejects.toMatchObject(CANNOT_RESTORE);
    }
    await expect(w.token.entry.restore(copy)).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(w.stored(id)).toBeUndefined();
  });

  it("makes one entry when Undo is pressed twice, one after the other or at once", async () => {
    const w = world();
    const { id } = await w.log();

    const first = await w.remove(id);
    expect(await w.c.entry.restore(first)).toEqual({ id });
    expect(await w.c.entry.restore(first)).toEqual({ id });
    expect(w.countOf("p2")).toBe(1);

    const second = await w.remove(id);
    const both = await Promise.all([w.c.entry.restore(second), w.c.entry.restore(second)]);
    expect(both).toEqual([{ id }, { id }]);
    expect(w.countOf("p2")).toBe(1);
  });

  it("says that the project was deleted, also when it goes while the entry is being written", async () => {
    const w = world();
    const early = await w.remove((await w.log()).id);
    const late = await w.remove((await w.log("p1")).id);

    w.db.exec("DELETE FROM projects WHERE id = 'p2'");
    await expect(w.c.entry.restore(early)).rejects.toMatchObject(PROJECT_GONE);

    const goneBeforeInsert = new Proxy(w.prisma, {
      get: (target, name) => {
        if (name !== "$executeRaw") return Reflect.get(target, name);
        return (...args: unknown[]) => {
          w.db.exec("DELETE FROM time_entries WHERE project_id = 'p1'; DELETE FROM projects WHERE id = 'p1'");
          return Reflect.apply(Reflect.get(target, name) as (...a: unknown[]) => unknown, target, args);
        };
      },
    });
    await expect(w.callerFor("u1", goneBeforeInsert).entry.restore(late)).rejects.toMatchObject(PROJECT_GONE);

    expect([w.countOf("p1"), w.countOf("p2")]).toEqual([0, 0]);
  });

  it("brings nothing back over the same time logged again, or over another running timer", async () => {
    const w = world();
    const logged = await w.remove((await w.log("p2", "k2")).id);
    await w.log("p2", "k2");
    await expect(w.c.entry.restore(logged)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "This time was logged again meanwhile, so there is nothing to bring back.",
    });
    expect(w.countOf("p2")).toBe(1);

    const timer = await w.remove((await w.c.entry.start({ projectId: "p1", date: DATE })).id);
    await w.c.entry.start({ projectId: "p1", date: DATE });
    await expect(w.c.entry.restore(timer)).rejects.toMatchObject({
      code: "CONFLICT",
      message: "A timer is already running. Stop it first.",
    });
  });

  it("brings an entry back without its author when that account is gone", async () => {
    const w = world();
    const { id } = await w.log();
    w.db.prepare("UPDATE time_entries SET author_id = 'u2' WHERE id = ?").run(id);
    const copy = await w.remove(id);

    w.db.exec("DELETE FROM auth_users WHERE id = 'u2'");
    await w.c.entry.restore(copy);

    expect(w.stored(id)).toMatchObject({ author_id: null, minutes: 90 });
  });

  it("refuses the delete as before for billed, foreign and missing entries, and without a signing secret", async () => {
    const w = world();
    await expect(w.c.entry.delete({ id: "e2", undoable: true })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("invoice INV-2026-004"),
    });
    const gone = { code: "NOT_FOUND", message: ENTRY_GONE };
    await expect(w.callerFor("u2").entry.delete({ id: "e2", undoable: true })).rejects.toMatchObject(gone);
    await expect(w.c.entry.delete({ id: "nope", undoable: true })).rejects.toMatchObject(gone);
    expect(w.stored("e2")).toMatchObject({ minutes: 120, invoice_id: "inv1" });

    const { id } = await w.log();
    vi.stubEnv("AUTH_SECRET", "");
    await expect(w.c.entry.delete({ id, undoable: true })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
    expect(w.stored(id)).toMatchObject({ minutes: 90 });
  });
});
