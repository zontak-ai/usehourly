import { describe, expect, it } from "vitest";

import { TOOLS_BY_NAME, type ToolContext } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";

/**
 * Deleting an invoice gives its client credits back: a credit it used is pending again and can be used on the next
 * invoice, and a leftover credit it made is gone. Client c1 is at $100/h with 2:00 unbilled, so an invoice is $200.00.
 */

const request = { clientId: "c1", from: "2026-10-10", to: "2026-10-10", number: "INV-9", issueDate: "2026-11-02" };

function world() {
  const w = sqliteWorld();
  w.db.exec(
    `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
       VALUES ('e9', 'u1', 'p1', '2026-10-10', 120, 'work', '2026-10-10T10:00:00.000Z', '2026-10-10T10:00:00.000Z');`,
  );
  const keep = async (amountCents = 5000, reason = "Late delivery") =>
    (await w.c.clients.addCredit({ clientId: "c1", amountCents, reason })).id;
  const fromEarlier = (pendingCreditId: string) => ({
    kind: "credit" as const,
    projectId: "p1",
    reason: "x",
    amountCents: 1,
    pendingCreditId,
  });
  const pending = () => w.c.clients.pendingCredits({ clientId: "c1" });
  const credits = () => w.prisma.clientCredit.findMany({ orderBy: { created_at: "asc" } });
  return { ...w, keep, fromEarlier, pending, credits };
}

describe("deleting an invoice that used a credit", () => {
  it("puts the credit back to pending", async () => {
    const w = world();
    const id = await w.keep();
    const made = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });
    expect(made.snapshot.totalCents).toBe(15000);
    expect((await w.credits())[0].used_invoice_id).toBe(made.id);

    await expect(w.c.invoice.delete({ id: made.id })).resolves.toEqual({ ok: true });

    expect((await w.credits())[0].used_invoice_id).toBeNull();
    expect(await w.pending()).toEqual([expect.objectContaining({ id, amountCents: 5000 })]);
  });

  it("lets the credit be used on the next invoice", async () => {
    const w = world();
    const id = await w.keep();
    const first = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });
    await w.c.invoice.delete({ id: first.id });

    const again = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });
    expect(again.snapshot.totalCents).toBe(15000);
    expect((await w.credits())[0].used_invoice_id).toBe(again.id);
  });

  it("through the MCP delete_invoice tool puts the credit back to pending", async () => {
    const w = world();
    const id = await w.keep();
    const made = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });

    const tool = TOOLS_BY_NAME.get("delete_invoice");
    const reply = await tool?.run(w.c as never, { invoice: made.id } as never, { access: "write" } as ToolContext);

    expect(reply).toEqual({ ok: true });
    expect((await w.credits())[0].used_invoice_id).toBeNull();
    expect(await w.pending()).toEqual([expect.objectContaining({ id, amountCents: 5000 })]);
  });
});

describe("deleting an invoice that made a leftover credit", () => {
  it("removes the leftover and keeps the original credit pending", async () => {
    const w = world();
    const id = await w.keep(25000, "Big");
    const made = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });
    expect(await w.credits()).toEqual([
      expect.objectContaining({ id, used_invoice_id: made.id }),
      expect.objectContaining({ amount_cents: 5000, from_invoice_id: made.id, reason: "Left over from invoice INV-9" }),
    ]);

    await w.c.invoice.delete({ id: made.id });

    expect(await w.prisma.clientCredit.count({ where: { from_invoice_id: made.id } })).toBe(0);
    expect(await w.pending()).toEqual([expect.objectContaining({ id, amountCents: 25000 })]);
  });
});

describe("deleting an invoice that is not there or not yours", () => {
  it("fails NOT_FOUND on an unknown id and leaves every credit as it was", async () => {
    const w = world();
    const id = await w.keep();
    await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });
    const before = await w.credits();

    await expect(w.c.invoice.delete({ id: "missing" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(await w.credits()).toEqual(before);
  });

  it("fails NOT_FOUND for another account and leaves the invoice and its credit alone", async () => {
    const w = world();
    const id = await w.keep();
    const made = await w.c.invoice.create({ ...request, credits: [w.fromEarlier(id)] });

    await expect(w.callerFor("u2").invoice.delete({ id: made.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(await w.prisma.invoice.count({ where: { id: made.id } })).toBe(1);
    expect((await w.credits())[0].used_invoice_id).toBe(made.id);
  });
});
