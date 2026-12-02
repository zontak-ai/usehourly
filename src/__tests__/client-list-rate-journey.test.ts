import { describe, expect, it } from "vitest";

import { sqliteWorld } from "./billed-world";

/** A client's usual rate: saved and removed on the client, refused when wrong, and frozen on each new invoice. */

const base = { id: "c1", name: "Acme", legalName: "", address: "", logo: null };
const invoiceInput = { clientId: "c1", from: "2026-10-10", to: "2026-10-10", number: "INV-9", issueDate: "2026-11-02" };

function world() {
  const w = sqliteWorld();
  w.db.exec(
    `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
       VALUES ('e9', 'u1', 'p1', '2026-10-10', 120, 'work', '2026-10-10T10:00:00.000Z', '2026-10-10T10:00:00.000Z');`,
  );
  const listRate = async () => (await w.c.clients.get({ id: "c1" })).list_rate;
  return { ...w, listRate };
}

describe("the usual rate on a client", () => {
  it("is saved, kept when left out, and removed with null", async () => {
    const w = world();
    expect(await w.listRate()).toBeNull();
    await w.c.clients.update({ ...base, listRate: 15000 });
    expect(await w.listRate()).toBe(15000);
    await w.c.clients.update(base);
    expect(await w.listRate()).toBe(15000);
    await w.c.clients.update({ ...base, listRate: null });
    expect(await w.listRate()).toBeNull();
  });

  it.each([0, -100, 12.5, 1_000_001])("refuses %s and keeps the stored rate", async (bad) => {
    const w = world();
    await w.c.clients.update({ ...base, listRate: 15000 });
    await expect(w.c.clients.update({ ...base, listRate: bad })).rejects.toThrow();
    expect(await w.listRate()).toBe(15000);
  });

  it("is not changed by another account, nor by a signed-out caller", async () => {
    const w = world();
    await expect(w.callerFor("u2").clients.update({ ...base, listRate: 15000 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await w.listRate()).toBeNull();
    await expect(w.callerFor("").clients.update({ ...base, listRate: 15000 })).rejects.toThrow();
    expect(await w.listRate()).toBeNull();
  });
});

describe("the usual rate on an invoice", () => {
  it("is frozen in the snapshot by create and shown by preview, even if the client's rate changes later", async () => {
    const w = world();
    await w.c.clients.update({ ...base, listRate: 15000 });
    const preview = await w.c.invoice.preview(invoiceInput);
    expect(preview.snapshot.listRateCents).toBe(15000);
    const { snapshot } = await w.c.invoice.create(invoiceInput);
    expect(snapshot.listRateCents).toBe(15000);

    await w.c.clients.update({ ...base, listRate: 20000 });
    const stored = await w.prisma.invoice.findFirstOrThrow({ where: { number: "INV-9" } });
    expect(JSON.parse(stored.snapshot).listRateCents).toBe(15000);
  });

  it("has no listRateCents key for a client without a usual rate", async () => {
    const w = world();
    const { snapshot } = await w.c.invoice.create(invoiceInput);
    expect("listRateCents" in snapshot).toBe(false);
  });
});
