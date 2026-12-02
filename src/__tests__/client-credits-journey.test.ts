import { describe, expect, it } from "vitest";

import { sqliteWorld } from "./billed-world";

/**
 * Credits kept on a client: saved, taken off the client's next invoice from the stored row, used once, kept again when
 * the line is left off, and the part of a credit that is more than the invoice. Client c1 is at $100/h with 2:00
 * unbilled, so an invoice for it is $200.00.
 */

const request = { clientId: "c1", from: "2026-10-10", to: "2026-10-10", number: "INV-9", issueDate: "2026-11-02" };
const USED = "That credit from earlier was already used or removed. Reload the page and try again.";

function world() {
  const w = sqliteWorld();
  w.db.exec(
    `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
       VALUES ('e9', 'u1', 'p1', '2026-10-10', 120, 'work', '2026-10-10T10:00:00.000Z', '2026-10-10T10:00:00.000Z');
     INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u1', 'Other');
     INSERT INTO clients (id, user_id, name) VALUES ('c3', 'u2', 'Theirs');`,
  );
  const keep = async (amountCents = 5000, reason = "Late delivery", clientId = "c1") =>
    (await w.c.clients.addCredit({ clientId, amountCents, reason })).id;
  const fromEarlier = (pendingCreditId: string) => ({
    kind: "credit" as const,
    projectId: "p1",
    reason: "x",
    amountCents: 1,
    pendingCreditId,
  });
  const pending = () => w.c.clients.pendingCredits({ clientId: "c1" });
  const credits = () => w.prisma.clientCredit.findMany({ orderBy: { created_at: "asc" } });
  const invoices = () => w.prisma.invoice.count();
  /** A client that marks the credit used by another invoice right after `invoice.create` writes the invoice row. */
  const usedBy = (creditId: string) =>
    w.prisma.$extends({
      query: {
        invoice: {
          async create({ args, query }) {
            const made = await query(args);
            await w.prisma.clientCredit.update({ where: { id: creditId }, data: { used_invoice_id: "inv-other" } });
            return made;
          },
        },
      },
    });
  return { ...w, keep, fromEarlier, pending, credits, invoices, usedBy };
}

describe("a credit kept on a client", () => {
  it("is taken off the next invoice from the stored row, then marked used", async () => {
    const w = world();
    const id = await w.keep();
    expect(await w.pending()).toEqual([expect.objectContaining({ id, amountCents: 5000, reason: "Late delivery" })]);

    const { id: invoiceId, snapshot } = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });
    expect(snapshot.credits).toEqual([expect.objectContaining({ amountCents: 5000, reason: "Late delivery" })]);
    expect(snapshot.totalCents).toBe(15000);
    const stored = await w.prisma.invoice.findFirstOrThrow({ where: { number: "INV-9" } });
    expect(stored.total_cents).toBe(15000);
    expect((await w.credits())[0].used_invoice_id).toBe(invoiceId);
    expect(await w.pending()).toEqual([]);
  });

  it("writes nothing on preview", async () => {
    const w = world();
    const id = await w.keep();
    const { snapshot } = await w.c.invoice.preview({ ...request, credits: [w.fromEarlier(id)] });
    expect(snapshot.totalCents).toBe(15000);
    expect(await w.credits()).toEqual([expect.objectContaining({ id, used_invoice_id: null })]);
  });

  it("stays pending when the invoice is made without it", async () => {
    const w = world();
    const id = await w.keep();
    await w.c.invoice.create({ ...request, credits: [] });
    expect(await w.credits()).toEqual([expect.objectContaining({ id, used_invoice_id: null })]);
    expect(await w.pending()).toEqual([expect.objectContaining({ id, amountCents: 5000 })]);
  });
});

describe("a credit bigger than the invoice", () => {
  const big = { kind: "credit" as const, projectId: "p1", reason: "oops", amountCents: 25000 };

  it("saves at 0.00 and keeps the exact leftover on the client", async () => {
    const w = world();
    const preview = await w.c.invoice.preview({ ...request, credits: [big] });
    expect(preview.snapshot.totalCents).toBe(0);
    expect(await w.credits()).toEqual([]);

    const { id, snapshot } = await w.c.invoice.create({ ...request, credits: [big] });
    expect(snapshot.totalCents).toBe(0);
    const stored = await w.prisma.invoice.findFirstOrThrow({ where: { number: "INV-9" } });
    expect(stored.total_cents).toBe(0);
    expect(await w.credits()).toEqual([
      expect.objectContaining({
        client_id: "c1",
        amount_cents: 5000,
        reason: "Left over from invoice INV-9",
        from_invoice_id: id,
        used_invoice_id: null,
      }),
    ]);
  });

  it("lands on the client's next invoice, and is used there", async () => {
    const w = world();
    await w.c.invoice.create({ ...request, credits: [big] });
    w.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
         VALUES ('e10', 'u1', 'p1', '2026-10-11', 120, 'more', '2026-10-11T10:00:00.000Z', '2026-10-11T10:00:00.000Z');`,
    );
    const [leftover] = await w.pending();
    const next = { ...request, from: "2026-10-11", to: "2026-10-11", number: "INV-10" };
    const { id, snapshot } = await w.c.invoice.create({ ...next, credits: [w.fromEarlier(leftover.id)] });
    expect(snapshot.totalCents).toBe(15000);
    expect((await w.credits())[0].used_invoice_id).toBe(id);
  });
});

describe("a credit from earlier that cannot be used", () => {
  it("is refused when used, another account's, or another client's, and nothing is written", async () => {
    const w = world();
    const used = await w.keep();
    await w.c.invoice.create({ ...request, credits: [w.fromEarlier(used)] });
    const theirs = (await w.callerFor("u2").clients.addCredit({ clientId: "c3", amountCents: 100, reason: "x" })).id;
    const elsewhere = await w.keep(700, "Other client", "c2");
    w.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
         VALUES ('e10', 'u1', 'p1', '2026-10-11', 120, 'more', '2026-10-11T10:00:00.000Z', '2026-10-11T10:00:00.000Z');`,
    );
    const invoicesBefore = await w.invoices();
    const rowsBefore = await w.credits();
    const next = { ...request, to: "2026-10-11", number: "INV-10" };
    for (const id of [used, theirs, elsewhere, "missing"]) {
      const credits = [w.fromEarlier(id)];
      const expected = { code: "BAD_REQUEST", message: USED };
      await expect(w.c.invoice.preview({ ...next, credits })).rejects.toMatchObject(expected);
      await expect(w.c.invoice.create({ ...next, credits })).rejects.toMatchObject(expected);
    }
    expect(await w.invoices()).toBe(invoicesBefore);
    expect(await w.credits()).toEqual(rowsBefore);
  });

  it("is refused twice on one invoice, and on an hours credit", async () => {
    const w = world();
    const id = await w.keep();
    await expect(w.c.invoice.create({ ...request, credits: [w.fromEarlier(id), w.fromEarlier(id)] })).rejects.toThrow(
      /on the invoice twice/,
    );
    const hours = { kind: "credit" as const, projectId: "p1", reason: "x", minutes: 10, pendingCreditId: id };
    const free = { kind: "freeHours" as const, projectId: "p1", reason: "", minutes: 10, pendingCreditId: id };
    for (const bad of [hours, free]) {
      await expect(w.c.invoice.create({ ...request, credits: [bad] })).rejects.toThrow(
        /A credit from earlier is an amount\./,
      );
    }
    expect(await w.invoices()).toBe(1);
    expect(await w.credits()).toEqual([expect.objectContaining({ id, used_invoice_id: null })]);
  });

  it("takes the invoice back when another invoice used the credit in between", async () => {
    const w = world();
    const id = await w.keep();
    await expect(
      w.callerFor("u1", w.usedBy(id)).invoice.create({ ...request, credits: [w.fromEarlier(id)] }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "That credit from earlier was just used on another invoice. Check the credits and try again.",
    });
    expect(await w.prisma.invoice.findFirst({ where: { number: "INV-9" } })).toBeNull();
    expect((await w.row("e9")).invoice_id).toBeNull();
    expect(await w.credits()).toEqual([expect.objectContaining({ id, used_invoice_id: "inv-other" })]);
  });

  it("keeps no leftover when the invoice is taken back", async () => {
    const w = world();
    const id = await w.keep(30000, "Big");
    await expect(
      w.callerFor("u1", w.usedBy(id)).invoice.create({ ...request, credits: [w.fromEarlier(id)] }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await w.prisma.clientCredit.count({ where: { from_invoice_id: { not: null } } })).toBe(0);
  });
});

describe("the procedures for credits on a client", () => {
  it("do not show, add or remove another account's credits", async () => {
    const w = world();
    const id = await w.keep();
    const other = w.callerFor("u2");
    await expect(other.clients.pendingCredits({ clientId: "c1" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(other.clients.addCredit({ clientId: "c1", amountCents: 100, reason: "x" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(other.clients.removeCredit({ id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await w.credits()).toEqual([expect.objectContaining({ id })]);
  });

  it.each([
    ["an amount of 0", { amountCents: 0, reason: "x" }],
    ["an empty reason", { amountCents: 100, reason: "  " }],
    ["a reason of 121 characters", { amountCents: 100, reason: "x".repeat(121) }],
  ])("refuse %s and add nothing", async (_name, bad) => {
    const w = world();
    await expect(w.c.clients.addCredit({ clientId: "c1", ...bad })).rejects.toThrow();
    expect(await w.credits()).toEqual([]);
  });

  it("refuse the 11th pending credit on one client", async () => {
    const w = world();
    for (let i = 0; i < 10; i++) await w.keep(100 + i, `Credit ${i}`);
    await expect(w.c.clients.addCredit({ clientId: "c1", amountCents: 100, reason: "one more" })).rejects.toMatchObject(
      {
        code: "BAD_REQUEST",
        message: "A client can hold up to 10 credits. Use some on an invoice first.",
      },
    );
    expect(await w.credits()).toHaveLength(10);
  });

  it("remove a pending credit but never a used one", async () => {
    const w = world();
    const gone = await w.keep(100, "Remove me");
    await w.c.clients.removeCredit({ id: gone });
    expect(await w.pending()).toEqual([]);

    const used = await w.keep();
    await w.c.invoice.create({ ...request, credits: [w.fromEarlier(used)] });
    await expect(w.c.clients.removeCredit({ id: used })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await w.credits()).toEqual([expect.objectContaining({ id: used })]);
  });
});
