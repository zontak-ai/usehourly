import { describe, expect, it } from "vitest";

import { sqliteWorld } from "./billed-world";

/*
 * Issue 1056: D1 refuses a LIKE pattern over 50 bytes, so a long search failed with a database error. Real Prisma over
 * fakeD1, which enforces that limit.
 */

const PHRASE = "Payment by Bank Transfer within Thirty Days of the Issue Date";

/** sqliteWorld plus `addInvoice`: an invoice of 100.00 whose stored search text holds `text`, lowercased as the app does. */
function searchWorld() {
  const w = sqliteWorld();
  const addInvoice = (id: string, text: string, userId = "u1") =>
    w.db
      .prepare(
        `INSERT INTO invoices (id, user_id, client_name, number, issue_date, period_from, period_to, total_minutes,
           total_cents, snapshot, summary, search_text)
         VALUES (?, ?, 'Acme', ?, '2026-12-01', '2026-11-01', '2026-11-30', 60, 10000, '{}', 'Website', ?)`,
      )
      .run(id, userId, `INV-${id}`, `inv-${id} acme ${text.toLowerCase()} thank you`);
  const found = async (q: string) => (await w.c.invoice.list({ q })).map((i) => i.id);
  return { ...w, addInvoice, found };
}

describe("#1056: a long invoice search", () => {
  it.each([
    ["61 characters", PHRASE],
    ["100 characters", `${PHRASE}, Late Fees Apply`.padEnd(100, "z")],
  ])("%s in mixed case: list, listPage and matchTotals find only that invoice", async (_, q) => {
    const { c, addInvoice, found } = searchWorld();
    addInvoice("long", q);
    addInvoice("other", "homepage hero");
    expect(q.length).toBeGreaterThan(60);
    expect(await found(q)).toEqual(["long"]);
    expect((await c.invoice.listPage({ q })).items.map((i) => i.id)).toEqual(["long"]);
    expect(await c.invoice.matchTotals({ q })).toMatchObject({ count: 1, unpaid: [{ cents: 10000 }] });
  });

  it("100 characters that match nothing give an empty list; 101 are still refused", async () => {
    const { c, addInvoice, found } = searchWorld();
    addInvoice("long", PHRASE);
    expect(await found("x".repeat(100))).toEqual([]);
    await expect(c.invoice.list({ q: "x".repeat(101) })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("an invoice with only the first 48 bytes of the phrase is not found", async () => {
    const { addInvoice, found } = searchWorld();
    addInvoice("start", PHRASE.slice(0, 48));
    addInvoice("long", PHRASE);
    expect(await found(PHRASE.slice(0, 48))).toHaveLength(2);
    expect(await found(PHRASE)).toEqual(["long"]);
  });

  it.each([
    ["40 Cyrillic letters", "Оплата".repeat(7).slice(0, 40)],
    ["an emoji across the 48-byte cut", `${"a".repeat(46)}🎉 party 🎉 ${"b".repeat(20)}`],
  ])("%s: finds its invoice", async (_, q) => {
    const { addInvoice, found } = searchWorld();
    addInvoice("multi", q);
    addInvoice("other", PHRASE);
    expect(await found(q)).toEqual(["multi"]);
  });

  it("never returns another account's invoice with the same text", async () => {
    const { addInvoice, found, callerFor } = searchWorld();
    addInvoice("theirs", PHRASE, "u2");
    expect(await found(PHRASE)).toEqual([]);
    addInvoice("mine", PHRASE);
    expect(await found(PHRASE)).toEqual(["mine"]);
    expect((await callerFor("u2").invoice.list({ q: PHRASE })).map((i) => i.id)).toEqual(["theirs"]);
  });
});

describe("#1056: a long word in the entry search", () => {
  it("80 characters find the entry whose note holds them, and not one with only the start", async () => {
    const { c } = searchWorld();
    const word = `https://tracker.example/${"abcdefg".repeat(8)}`;
    expect(word).toHaveLength(80);
    const log = (note: string) => c.entry.create({ projectId: "p1", date: "2026-12-01", minutes: 30, note });
    const wanted = await log(`Fixed ${word} today`);
    await log(`Fixed ${word.slice(0, 48)} today`);
    expect((await c.entry.search({ q: word })).map((e) => e.id)).toEqual([wanted.id]);
  });
});
