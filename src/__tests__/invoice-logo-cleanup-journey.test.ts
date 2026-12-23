import { afterEach, describe, expect, it, vi } from "vitest";

import { sha256Hex } from "@/lib/sha256";
import { MAX_INVOICE_LOGOS } from "@/server/invoice-logos";

import { sqliteWorld } from "./billed-world";

/*
 * Issue 1059: deleting the last invoice that uses a logo deletes the stored logo too, and never one that another
 * invoice needs, also when that invoice is being made at the same moment. Real Prisma over fakeD1, which enforces D1's
 * 50-byte LIKE limit.
 */

const SELLER = "data:image/png;base64,iVBORw0KGgo=";
const SELLER_2 = "data:image/png;base64,iVBORw0KGgoB";
const CLIENT = "data:image/png;base64,iVBORw0KGgoC";
const CLIENT_2 = "data:image/png;base64,iVBORw0KGgoD";

/** sqliteWorld where u1 and client c1 have a logo each. */
function logoWorld() {
  const w = sqliteWorld();
  const setLogos = (seller: string, client: string) => {
    w.db.prepare("UPDATE auth_users SET logo = ? WHERE id = 'u1'").run(seller);
    w.db.prepare("UPDATE clients SET logo = ? WHERE id = 'c1'").run(client);
  };
  setLogos(SELLER, CLIENT);
  /** Logs 2:00 on that day of October 2026 (entry `e<day>`) and invoices it as INV-<day>. */
  const makeInvoice = (day: number, client?: unknown) => {
    const date = `2026-10-${day}`;
    w.db
      .prepare(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
         VALUES (?, 'u1', 'p1', ?, 120, 'work', '2026-10-10T10:00:00.000Z', '2026-10-10T10:00:00.000Z')`,
      )
      .run(`e${day}`, date);
    const request = { clientId: "c1", from: date, to: date, number: `INV-${day}`, issueDate: "2026-11-02" };
    return w.callerFor("u1", client).invoice.create(request);
  };
  /** The images stored for the user, sorted. */
  const storedLogos = (userId = "u1") =>
    w.db
      .prepare("SELECT data FROM invoice_logos WHERE user_id = ? ORDER BY data")
      .all(userId)
      .map((row) => row.data);
  const logosOf = async (id: string) => {
    const { snapshot } = await w.c.invoice.get({ id });
    return [snapshot.seller.logo, snapshot.client.logo];
  };
  /** A client that does some work just before or right after `invoice.create` inserts the invoice row. */
  const aroundInsert = (work: { before?: () => Promise<unknown>; after?: () => Promise<unknown> }) =>
    w.prisma.$extends({
      query: {
        invoice: {
          async create({ args, query }) {
            await work.before?.();
            const made = await query(args);
            await work.after?.();
            return made;
          },
        },
      },
    });
  return { ...w, setLogos, makeInvoice, storedLogos, logosOf, aroundInsert };
}

afterEach(() => vi.restoreAllMocks());

describe("#1059: deleting an invoice removes the logos no other invoice uses", () => {
  it("removes both logos with the only invoice made with them", async () => {
    const w = logoWorld();
    const { id } = await w.makeInvoice(10);
    expect(w.storedLogos()).toEqual([SELLER, CLIENT].sort());

    await expect(w.c.invoice.delete({ id })).resolves.toEqual({ ok: true });

    expect(w.storedLogos()).toEqual([]);
  });

  it("keeps the seller's logo while another invoice uses it, and removes it with the last one", async () => {
    const w = logoWorld();
    const first = await w.makeInvoice(10);
    w.setLogos(SELLER, CLIENT_2);
    const second = await w.makeInvoice(11);

    await w.c.invoice.delete({ id: first.id });
    expect(w.storedLogos()).toEqual([SELLER, CLIENT_2].sort());

    await w.c.invoice.delete({ id: second.id });
    expect(w.storedLogos()).toEqual([]);
  });

  it("keeps the client's logo while another invoice uses it, and that invoice still shows both of its logos", async () => {
    const w = logoWorld();
    const first = await w.makeInvoice(10);
    w.setLogos(SELLER_2, CLIENT);
    const second = await w.makeInvoice(11);

    await w.c.invoice.delete({ id: first.id });

    expect(w.storedLogos()).toEqual([SELLER_2, CLIENT].sort());
    expect(await w.logosOf(second.id)).toEqual([SELLER_2, CLIENT]);
  });

  it("looks only at the user's own invoices, and leaves another account's copy of the image", async () => {
    const w = logoWorld();
    const { id } = await w.makeInvoice(10);
    const hash = await sha256Hex(SELLER);
    w.db.prepare("INSERT INTO invoice_logos (id, user_id, hash, data) VALUES ('l2', 'u2', ?, ?)").run(hash, SELLER);
    w.db
      .prepare(
        `INSERT INTO invoices (id, user_id, client_name, number, issue_date, period_from, period_to, total_minutes,
           total_cents, snapshot, search_text)
         VALUES ('theirs', 'u2', 'Acme', 'INV-10', '2026-11-02', '2026-10-10', '2026-10-10', 60, 10000, ?, '')`,
      )
      .run(JSON.stringify({ seller: { logoHash: hash }, client: {} }));

    await w.c.invoice.delete({ id });

    expect(w.storedLogos("u1")).toEqual([]);
    expect(w.storedLogos("u2")).toEqual([SELLER]);
  });
});

describe("#1059: a failed clean-up", () => {
  it("still deletes the invoice, keeps both logos and logs the failure", async () => {
    const w = logoWorld();
    const { id } = await w.makeInvoice(10);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = w.prisma.$extends({
      query: { $executeRaw: () => Promise.reject(new Error("D1_ERROR: Network connection lost.")) },
    });

    await expect(w.callerFor("u1", failing).invoice.delete({ id })).resolves.toEqual({ ok: true });

    expect(await w.prisma.invoice.count({ where: { id } })).toBe(0);
    expect(w.storedLogos()).toEqual([SELLER, CLIENT].sort());
    const events = errors.mock.calls.map(([line]) => JSON.parse(String(line)).event);
    expect(events).toEqual(["invoice_logo_cleanup_failed"]);
  });
});

describe("#1059: the last older invoice with the same logos is deleted while a new one is being made", () => {
  it("just before the insert: the new invoice has both logos", async () => {
    const w = logoWorld();
    const older = await w.makeInvoice(10);
    let storedAfterDelete: unknown[] | undefined;
    const client = w.aroundInsert({
      before: async () => {
        await w.c.invoice.delete({ id: older.id });
        storedAfterDelete = w.storedLogos();
      },
    });

    const { id } = await w.makeInvoice(11, client);

    expect(storedAfterDelete).toEqual([]); // the delete did take them away
    expect(await w.logosOf(id)).toEqual([SELLER, CLIENT]);
  });

  it("right after the insert: the delete keeps both logos", async () => {
    const w = logoWorld();
    const older = await w.makeInvoice(10);
    let storedAfterDelete: unknown[] | undefined;
    const client = w.aroundInsert({
      after: async () => {
        await w.c.invoice.delete({ id: older.id });
        storedAfterDelete = w.storedLogos();
      },
    });

    const { id } = await w.makeInvoice(11, client);

    expect(storedAfterDelete).toEqual([SELLER, CLIENT].sort());
    expect(await w.logosOf(id)).toEqual([SELLER, CLIENT]);
  });

  it("takes the new invoice back when a logo cannot be stored again", async () => {
    const w = logoWorld();
    const client = w.aroundInsert({
      after: async () => {
        // The client's logo is gone and other logos took every free place.
        w.db.prepare("DELETE FROM invoice_logos WHERE user_id = 'u1' AND data = ?").run(CLIENT);
        const fill = w.db.prepare("INSERT INTO invoice_logos (id, user_id, hash, data) VALUES (?, 'u1', ?, 'x')");
        for (let n = w.storedLogos().length; n < MAX_INVOICE_LOGOS; n++) fill.run(`fill${n}`, `hash${n}`);
      },
    });

    await expect(w.makeInvoice(10, client)).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("30 different logos"),
    });

    expect(await w.prisma.invoice.count({ where: { number: "INV-10" } })).toBe(0);
    expect((await w.row("e10")).invoice_id).toBeNull();
  });
});

describe("#1061: a new invoice with the same logos is saved while the last older one is being deleted", () => {
  it("just before the clean-up statement: both logos stay, go with the new invoice, and no failure is logged", async () => {
    const w = logoWorld();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const older = await w.makeInvoice(10);
    let newer: { id: string } | undefined;
    const client = w.prisma.$extends({
      query: {
        async $executeRaw({ args, query }) {
          newer ??= await w.makeInvoice(11);
          return query(args);
        },
      },
    });

    await w.callerFor("u1", client).invoice.delete({ id: older.id });

    if (!newer) throw new Error("The delete sent no clean-up statement.");
    expect(w.storedLogos()).toEqual([SELLER, CLIENT].sort());
    expect(await w.logosOf(newer.id)).toEqual([SELLER, CLIENT]);

    await w.c.invoice.delete({ id: newer.id });
    expect(w.storedLogos()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });
});
