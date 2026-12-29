import { describe, expect, it, vi } from "vitest";

import { callerFor as mcpCallerFor } from "@/server/mcp/tools";
import { markInvoiced } from "@/server/unbilled";

import { sqliteWorld } from "./billed-world";
import { withEntryWriteHooks } from "./helpers/entry-write-hooks";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["merge", "multiDay"]),
);

/**
 * Money is billed only on approved time: a draft an assistant logged is never counted as unbilled, never shown in the
 * MCP unbilled answer and never put on an invoice, while confirmed time is billed as before. The real procedures, the
 * real MCP endpoint and the real Prisma client run over a migrated SQLite standing in for D1. Client c1 is at $100/h,
 * and e2 (2:00 on 2026-10-03) is already on inv1.
 *
 * The same holds for earned money: the year summary and the totals count a draft only once it is approved (issue 1269).
 */

const DAY = "2026-10-09";
const period = { from: "2026-10-01", to: "2026-10-31" };
const request = { clientId: "c1", ...period, number: "INV-9", issueDate: "2026-11-02" };

type Stored = { state: string; invoice_id: string | null };
type UnbilledAnswer = { total_minutes: number; total: number; projects: { entry_ids: string[] }[] };

/** One confirmed hour typed in the app and a 2 h draft from a drafts-only token, on the same day. */
async function world() {
  const w = sqliteWorld();
  const app = await w.c.entry.create({ projectId: "p1", date: DAY, minutes: 60 });
  const t = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
  const call = (tool: string, args: Record<string, unknown>) => callToolOverHttp(w.prisma, t.token, { tool, args });
  const logged = await call("log_time", { project: "p1", date: DAY, minutes: 120 });
  const draftId = (logged.structuredContent as { logged: { id: string } }).logged.id;
  const stored = (id: string) =>
    w.db.prepare("SELECT state, invoice_id FROM time_entries WHERE id = ?").get(id) as Stored;
  expect(stored(draftId)).toEqual({ state: "draft", invoice_id: null });
  expect(stored(app.id)).toEqual({ state: "confirmed", invoice_id: null });
  return { ...w, appId: app.id, draftId, call, stored };
}

describe("a draft from an assistant is never billed", () => {
  it("the full journey: an agent drafts twice, the person approves one, the invoice bills only approved and typed time", async () => {
    const w = await world();
    const reply = await w.call("log_time", { project: "p1", date: DAY, minutes: 30, proof: ["PR 12 merged"] });
    const waitingId = (reply.structuredContent as { logged: { id: string } }).logged.id;
    const listed = async () => (await w.c.entry.drafts()).drafts.map((d) => d.id).sort();
    expect(await listed()).toEqual([w.draftId, waitingId].sort());

    const approval = await w.c.entry.approveDraft(await w.versionShown(w.draftId));
    expect(approval).toEqual({ id: w.draftId, decision: "approved" });
    const { id, snapshot } = await w.c.invoice.create({ ...request, includeInvoiced: false });

    expect({ minutes: snapshot.totalMinutes, cents: snapshot.totalCents }).toEqual({ minutes: 180, cents: 30000 });
    expect(w.stored(w.appId)).toEqual({ state: "confirmed", invoice_id: id });
    expect(w.stored(w.draftId)).toEqual({ state: "confirmed", invoice_id: id });
    expect(w.stored(waitingId)).toEqual({ state: "draft", invoice_id: null });
    expect(await listed()).toEqual([waitingId]);
  });

  it("is not counted in the unbilled list", async () => {
    const w = await world();
    expect(await w.c.invoice.unbilled()).toEqual([
      expect.objectContaining({ clientId: "c1", minutes: 60, cents: 10000 }),
    ]);
  });

  it("is left out of the MCP unbilled answer", async () => {
    const w = await world();
    const reply = await w.call("unbilled_time", { client: "Acme", ...period });
    const answer = reply.structuredContent as UnbilledAnswer;
    expect(answer).toMatchObject({ total_minutes: 60, total: 100 });
    const ids = answer.projects.flatMap((p) => p.entry_ids);
    expect(ids).toEqual([w.appId]);
    expect(ids).not.toContain(w.draftId);
  });

  it("stays unbilled when an invoice is made for the client, while the confirmed hour is billed", async () => {
    const w = await world();
    const { id } = await w.c.invoice.create({ ...request, includeInvoiced: false });
    const stored = await w.prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect({ minutes: stored.total_minutes, cents: stored.total_cents }).toEqual({ minutes: 60, cents: 10000 });
    expect(w.stored(w.appId)).toEqual({ state: "confirmed", invoice_id: id });
    expect(w.stored(w.draftId)).toEqual({ state: "draft", invoice_id: null });
  });

  it("is left out of a preview that includes time already on an invoice", async () => {
    const w = await world();
    const { snapshot } = await w.c.invoice.preview({ ...request, includeInvoiced: true });
    expect(snapshot.totalMinutes).toBe(180);
  });

  it("is never marked on an invoice, even when its id is passed straight in", async () => {
    const w = await world();
    await markInvoiced(w.prisma, "u1", "inv1", [w.draftId]);
    expect(w.stored(w.draftId)).toEqual({ state: "draft", invoice_id: null });
  });
});

describe("a draft from an assistant is not earned time or money (issue 1269)", () => {
  const month = { period: "month", today: "2026-10-15" } as const;
  const typedOnly = { minutes: 180, earnedCents: 30000, unpaidCents: 20000, notInvoicedCents: 10000 };

  /** What the year summary and both totals procedures say about the time of 2026. */
  async function figures({ c }: Awaited<ReturnType<typeof world>>) {
    const year = (await c.report.annual({ year: 2026 })).totals;
    const summary = (await c.totals.summary(month)).figures;
    const client = (await c.totals.clientProjects({ ...month, clientId: "c1" })).figures;
    return { year, summary, client };
  }

  it("is left out of the year summary and the totals until the person approves it", async () => {
    const w = await world();
    const before = await figures(w);
    expect(before.year).toMatchObject({ minutes: 180, earnedCents: 30000, entryCount: 2 });
    expect(before.summary).toMatchObject(typedOnly);
    expect(before.client).toMatchObject(typedOnly);

    await w.c.entry.approveDraft(await w.versionShown(w.draftId));

    const approved = { minutes: 300, earnedCents: 50000 };
    const after = await figures(w);
    expect(after.year).toMatchObject({ ...approved, entryCount: 3 });
    expect(after.summary).toMatchObject(approved);
    expect(after.client).toMatchObject(approved);
  });

  it("stays out of them after the person rejects it", async () => {
    const w = await world();
    await w.c.entry.rejectDraft(await w.versionShown(w.draftId));

    const after = await figures(w);
    expect(after.year).toMatchObject({ minutes: 180, earnedCents: 30000, entryCount: 2 });
    expect(after.summary).toMatchObject(typedOnly);
    expect(after.client).toMatchObject(typedOnly);
  });
});

/**
 * Approved time that a token changes, or that a token or the person merges, while an invoice is being made is never
 * billed twice, and never with minutes the person did not approve. The other request runs at a fixed point: just before
 * or after one write to time_entries.
 */
describe("approved time changes while an invoice is being made", () => {
  const CHANGED = "Some of this time changed while the invoice was being made. Check the period and try again.";
  const TAKEN = "Some of this time was just put on another invoice. Check the period and try again.";
  const LOST = "D1_ERROR: Network connection lost.";
  const BOTH = [{ includeInvoiced: true }, { includeInvoiced: false }];
  const conflict = (includeInvoiced: boolean) => ({ code: "CONFLICT", message: includeInvoiced ? CHANGED : TAKEN });
  const MERGES = BOTH.flatMap((mode) => (["token", "person"] as const).map((by) => ({ ...mode, by })));
  type Merge = (typeof MERGES)[number];

  /** Who sends the merge, over a client that runs another request around its write. */
  function mergerOf(w: ReturnType<typeof sqliteWorld>, by: Merge["by"], client: typeof w.prisma) {
    if (by === "person") return w.callerFor("u1", client);
    return mcpCallerFor(client, "u1", { tokenId: "t1", tokenName: "Claude" });
  }

  /** The 60 minutes typed in the app, and two entries the person approved: 120 and 30 minutes. e2 stays on inv1. */
  async function approvedWorld() {
    const w = await world();
    const logged = await w.call("log_time", { project: "p1", date: DAY, minutes: 30 });
    const secondId = (logged.structuredContent as { logged: { id: string } }).logged.id;
    await w.c.entry.approveAll({ drafts: await w.versionsShown() });
    const approvedIds = [w.draftId, secondId];
    const minutesOf = async (id: string) => (await w.row(id)).minutes;
    const newInvoice = () => w.prisma.invoice.findFirst({ where: { number: request.number } });
    const createWith = (hooks: Parameters<typeof withEntryWriteHooks>[1], includeInvoiced: boolean) =>
      w.callerFor("u1", withEntryWriteHooks(w.prisma, hooks)).invoice.create({ ...request, includeInvoiced });
    /** Runs a token's call once, just before the nth marking write, and expects it to succeed. */
    const during = (tool: string, args: Record<string, unknown>, nth = 1) => ({
      before: async (write: number) => {
        if (write === nth) expect((await w.call(tool, args)).isError).toBe(false);
      },
    });
    const reopenedCount = () =>
      w.db.prepare("SELECT COUNT(*) AS n FROM entry_decisions WHERE decision = 'reopened'").get();
    const left = () =>
      (w.db.prepare("SELECT id FROM time_entries WHERE id <> 'e2' ORDER BY id").all() as { id: string }[]).map(
        (e) => e.id,
      );
    return { ...w, secondId, approvedIds, minutesOf, newInvoice, createWith, during, reopenedCount, left };
  }

  it.each(BOTH)("update_entry before the marking undoes the invoice (%o), and it can be made again", async (mode) => {
    const w = await approvedWorld();
    const change = w.during("update_entry", { id: w.draftId, minutes: 480 });

    await expect(w.createWith(change, mode.includeInvoiced)).rejects.toMatchObject(conflict(mode.includeInvoiced));

    expect(await w.newInvoice()).toBeNull();
    expect(w.stored(w.draftId)).toEqual({ state: "draft", invoice_id: null });
    expect(w.stored(w.appId)).toEqual({ state: "confirmed", invoice_id: null });
    expect(w.stored("e2").invoice_id).toBe("inv1");

    await w.c.entry.approveDraft(await w.versionShown(w.draftId));
    const { id, snapshot } = await w.c.invoice.create({ ...request, ...mode });
    expect(snapshot.totalMinutes).toBe(60 + 30 + 480 + (mode.includeInvoiced ? 120 : 0));
    expect(w.stored(w.draftId)).toEqual({ state: "confirmed", invoice_id: id });
  });

  it.each(BOTH)("merge_entries before the marking undoes the invoice (%o); the sum is billed once", async (mode) => {
    const w = await approvedWorld();
    const merge = w.during("merge_entries", { ids: w.approvedIds });

    await expect(w.createWith(merge, mode.includeInvoiced)).rejects.toMatchObject(conflict(mode.includeInvoiced));

    expect(await w.newInvoice()).toBeNull();
    expect(w.left()).toEqual([w.appId, w.draftId].sort());
    await w.c.entry.approveDraft(await w.versionShown(w.draftId));
    const { id, snapshot } = await w.c.invoice.create({ ...request, includeInvoiced: false });
    expect(snapshot.totalMinutes).toBe(60 + 150);
    expect(w.stored(w.draftId)).toEqual({ state: "confirmed", invoice_id: id });
    expect(await w.c.invoice.unbilled()).toEqual([]);
  });

  it("finds a changed entry in the second group of 80, and frees the first group again", async () => {
    const w = await approvedWorld();
    const insert = w.db.prepare(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
       VALUES (?, 'u1', 'p1', '2026-10-02', 5, 'early', '2026-10-02T10:00:00.000Z', '2026-10-02T10:00:00.000Z')`,
    );
    for (let i = 0; i < 85; i++) insert.run(`m${i}`);
    // Just before the second group is marked: the first is on the invoice already, so a change there would be refused.
    const change = w.during("update_entry", { id: w.draftId, minutes: 480 }, 2);

    await expect(w.createWith(change, true)).rejects.toMatchObject(conflict(true));

    expect(await w.newInvoice()).toBeNull();
    expect(w.stored(w.draftId)).toEqual({ state: "draft", invoice_id: null });
    expect(await w.prisma.timeEntry.count({ where: { invoice_id: { not: null } } })).toBe(1); // e2, on inv1
    expect(w.stored("e2").invoice_id).toBe("inv1");
  });

  it("undoes the invoice when an entry it bills is deleted before the marking", async () => {
    const w = await approvedWorld();
    const removal = w.during("delete_entry", { id: w.draftId });
    await expect(w.createWith(removal, true)).rejects.toMatchObject(conflict(true));
    expect(await w.newInvoice()).toBeNull();
    expect(w.stored(w.appId)).toEqual({ state: "confirmed", invoice_id: null });
  });

  it("passes a failed read-back on and leaves no invoice and no time marked on it", async () => {
    const w = await approvedWorld();
    const entries = new Proxy(w.prisma.timeEntry, {
      get: (target, name) =>
        name === "count"
          ? async (args: { where: { id?: unknown } }) => {
              if (args.where.id) throw new Error(LOST); // only the read-back of the billed entries names ids
              return target.count(args as never);
            }
          : Reflect.get(target, name),
    });
    const failing = new Proxy(w.prisma, {
      get: (target, name) => (name === "timeEntry" ? entries : Reflect.get(target, name)),
    });

    const saving = w.callerFor("u1", failing).invoice.create({ ...request, includeInvoiced: true });
    await expect(saving).rejects.toThrow(LOST);

    expect(await w.newInvoice()).toBeNull();
    for (const id of [w.appId, ...w.approvedIds]) expect(w.stored(id).invoice_id).toBeNull();
    expect(w.stored("e2").invoice_id).toBe("inv1");
  });

  it("saves an undisturbed invoice that includes billed time as before", async () => {
    const w = await approvedWorld();
    const { id, snapshot } = await w.c.invoice.create({ ...request, includeInvoiced: true });
    expect(snapshot.totalMinutes).toBe(60 + 120 + 30 + 120);
    for (const entryId of [w.appId, ...w.approvedIds]) expect(w.stored(entryId).invoice_id).toBe(id);
    expect(w.stored("e2").invoice_id).toBe("inv1");
  });

  it.each(MERGES)("a merge whose entries are billed before it writes changes nothing (%o)", async (merge) => {
    const w = await approvedWorld();
    const { includeInvoiced } = merge;
    const racing = withEntryWriteHooks(w.prisma, {
      before: () => w.c.invoice.create({ ...request, includeInvoiced }),
    });

    const merging = mergerOf(w, merge.by, racing).entry.merge({ ids: w.approvedIds });
    await expect(merging).rejects.toMatchObject({ code: "CONFLICT" });

    const invoice = await w.newInvoice();
    for (const id of w.approvedIds) expect(w.stored(id)).toEqual({ state: "confirmed", invoice_id: invoice?.id });
    expect(await Promise.all(w.approvedIds.map(w.minutesOf))).toEqual([120, 30]);
    expect(w.reopenedCount()).toEqual({ n: 0 });
  });

  it.each(MERGES)("an invoice made after any write of a merge never bills its minutes twice (%o)", async (merge) => {
    const { by, includeInvoiced } = merge;
    // The person's kept entry stays confirmed, so the invoice bills the sum; a token's is a draft again.
    const isPerson = by === "person";
    let invoices = 0;
    for (const nth of [1, 2]) {
      const w = await approvedWorld();
      const racing = withEntryWriteHooks(w.prisma, {
        after: async (write) => {
          if (write === nth) await w.c.invoice.create({ ...request, includeInvoiced });
        },
      });

      await mergerOf(w, by, racing).entry.merge({ ids: w.approvedIds });

      const invoice = await w.newInvoice();
      if (invoice) {
        invoices++;
        // The app's hour, the merged entry if it is confirmed, and e2 if asked.
        expect(invoice.total_minutes).toBe(60 + (isPerson ? 150 : 0) + (includeInvoiced ? 120 : 0));
        expect(await w.c.invoice.unbilled()).toEqual([]);
      }
      expect(w.left()).toEqual([w.appId, w.draftId].sort());
      expect(w.stored(w.draftId)).toEqual({
        state: isPerson ? "confirmed" : "draft",
        invoice_id: isPerson ? (invoice?.id ?? null) : null,
      });
      expect(await w.minutesOf(w.draftId)).toBe(150);
    }
    expect(invoices).toBeGreaterThan(0);
  });
});
