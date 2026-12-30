import { PrismaD1 } from "@prisma/adapter-d1";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { fakeD1 } from "./helpers/fake-d1";

/** A seeded time entry; `invoice` is the invoice it is billed on, `started` a running timer's start, `state` a draft. */
type EntryRow = {
  id: string;
  user: string;
  project: string;
  date: string;
  minutes: number;
  invoice?: string;
  started?: string;
  state?: "draft";
};
/** A seeded invoice; `paid` is the date the money arrived. */
type InvoiceRow = {
  id: string;
  user: string;
  client: string;
  currency: string;
  issued: string;
  cents: number;
  paid?: string;
};

const sqlOrNull = (value?: string) => (value ? `'${value}'` : "NULL");

/** One INSERT for the given time entries. */
const insertEntries = (rows: EntryRow[]) =>
  `INSERT INTO time_entries
     (id, user_id, project_id, date, minutes, note, invoice_id, started_at, state, created_at, updated_at)
   VALUES ${rows
     .map(
       (e) =>
         `('${e.id}', '${e.user}', '${e.project}', '${e.date}', ${e.minutes}, '', ${sqlOrNull(e.invoice)},
           ${sqlOrNull(e.started)}, '${e.state ?? "confirmed"}', '${e.date}T10:00:00.000Z', '${e.date}T10:00:00.000Z')`,
     )
     .join(", ")};`;

/** One INSERT for the given invoices. */
const insertInvoices = (rows: InvoiceRow[]) =>
  `INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
     total_minutes, total_cents, currency, snapshot, search_text, paid_date)
   VALUES ${rows
     .map(
       (i) =>
         `('${i.id}', '${i.user}', '${i.client}', 'Client', '${i.id.toUpperCase()}', '${i.issued}', '${i.issued}',
           '${i.issued}', 60, ${i.cents}, '${i.currency}', '{}', '', ${sqlOrNull(i.paid)})`,
     )
     .join(", ")};`;

const u1p1 = { user: "u1", project: "p1" };
const u1c1Usd = { user: "u1", client: "c1", currency: "USD" };
/** u1's December 2026 figures from the seed below: 60 hours, $2,831.25 ready, $4,961.25 on unpaid invoices. */
const u1December = { minutes: 3600, readyCents: 283125, waitingCents: 496125 };

/**
 * u1 (USD, account rate 0) in December 2026:
 *  - p1 'Website' at $75/h (client c1, account currency): e1 1200 + e2 1065 unbilled = 2265 min, 283125 cents ready.
 *  - 1335 more minutes that count as hours but not as ready money: e3 300 billed (paid invPaid), e4 240 on the
 *    non-billable project p2, e5 435 unbilled on 2026-12-25 (a non-billable day), e6 300 unbilled for the EUR client
 *    cE (pE at €90/h), and e7 a running timer with 60 minutes.
 *  - Unpaid USD invoices issued in December: invA 300000 + invB 196125 = 496125; invPaid is paid.
 *  - Left out: e8 on 2026-11-30 and e9 on 2027-01-01 (unbilled, p1), invNov unpaid from November, invEur unpaid in EUR.
 * u2 (rate 0): p9 at $100/h, e20 600 min unbilled in December (100000), inv20 unpaid 70000, and 2026-12-01 marked
 * non-billable (u1's e1 on that day must still count). u3: no rate anywhere, e30 60 min unbilled on a billable project.
 */
function stripWorld() {
  const { db, DB } = fakeD1();
  const prisma = new PrismaClient({ adapter: new PrismaD1(DB as never) });
  db.exec(
    `INSERT INTO auth_users (id, name, email, password_hash, currency, hourly_rate) VALUES
       ('u1', 'Jo', 'jo@x.invalid', 'x', 'USD', 0), ('u2', 'Al', 'al@x.invalid', 'x', 'USD', 0),
       ('u3', 'Ny', 'ny@x.invalid', 'x', 'USD', 0);
     INSERT INTO clients (id, user_id, name, currency) VALUES
       ('c1', 'u1', 'Acme', NULL), ('cE', 'u1', 'Euro GmbH', 'EUR'), ('c9', 'u2', 'Zed', NULL), ('c3', 'u3', 'Kit', NULL);
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES
       ('p1', 'u1', 'c1', 'Website', 7500, 1), ('p2', 'u1', 'c1', 'Support', 7500, 0),
       ('pE', 'u1', 'cE', 'Shop', 9000, 1), ('p9', 'u2', 'c9', 'Zed site', 10000, 1), ('p3', 'u3', 'c3', 'Kit', 0, 1);
     INSERT INTO non_billable_days (user_id, date) VALUES ('u1', '2026-12-25'), ('u2', '2026-12-01');
     ${insertInvoices([
       { ...u1c1Usd, id: "invA", issued: "2026-12-01", cents: 300000 },
       { ...u1c1Usd, id: "invB", issued: "2026-12-31", cents: 196125 },
       { ...u1c1Usd, id: "invPaid", issued: "2026-12-10", cents: 22500, paid: "2026-12-12" },
       { ...u1c1Usd, id: "invNov", issued: "2026-11-30", cents: 10000 },
       { id: "invEur", user: "u1", client: "cE", currency: "EUR", issued: "2026-12-05", cents: 50000 },
       { id: "inv20", user: "u2", client: "c9", currency: "USD", issued: "2026-12-15", cents: 70000 },
     ])}
     ${insertEntries([
       { ...u1p1, id: "e1", date: "2026-12-01", minutes: 1200 },
       { ...u1p1, id: "e2", date: "2026-12-31", minutes: 1065 },
       { ...u1p1, id: "e3", date: "2026-12-02", minutes: 300, invoice: "invPaid" },
       { id: "e4", user: "u1", project: "p2", date: "2026-12-03", minutes: 240 },
       { ...u1p1, id: "e5", date: "2026-12-25", minutes: 435 },
       { id: "e6", user: "u1", project: "pE", date: "2026-12-04", minutes: 300 },
       { ...u1p1, id: "e7", date: "2026-12-05", minutes: 60, started: "2026-12-05T09:00:00.000Z" },
       { ...u1p1, id: "e8", date: "2026-11-30", minutes: 120 },
       { ...u1p1, id: "e9", date: "2027-01-01", minutes: 120 },
       { id: "e20", user: "u2", project: "p9", date: "2026-12-10", minutes: 600 },
       { id: "e30", user: "u3", project: "p3", date: "2026-12-10", minutes: 60 },
     ])}`,
  );
  const callerFor = (userId: string) =>
    createCallerFactory(appRouter)({ prisma, session: { user: { id: userId }, expires: "" } } as never);
  return { db, callerFor };
}

describe("timeStrip.month: the Time page strip's month figures, only the caller's own", () => {
  it("u1's December 2026: 60 hours, $2,831.25 ready to invoice, $4,961.25 waiting for payment", async () => {
    const strip = await stripWorld().callerFor("u1").timeStrip.month({ month: "2026-12" });
    expect(strip).toEqual({ ...u1December, waitingMinutes: 0, currency: "USD", hasRates: true });
  });

  it("draft time is waiting, not worked", async () => {
    const w = stripWorld();
    w.db.exec(
      insertEntries([
        { id: "d30", user: "u3", project: "p3", date: "2026-12-11", minutes: 180 },
        { id: "d31", user: "u3", project: "p3", date: "2026-12-12", minutes: 120, state: "draft" },
      ]),
    );
    const strip = await w.callerFor("u3").timeStrip.month({ month: "2026-12" });
    expect(strip).toMatchObject({ minutes: 240, waitingMinutes: 120 });
  });

  it("an unbilled draft leaves u1's hours and money as they were and shows only as waiting minutes", async () => {
    const w = stripWorld();
    w.db.exec(insertEntries([{ ...u1p1, id: "d1", date: "2026-12-10", minutes: 120, state: "draft" }]));
    const strip = await w.callerFor("u1").timeStrip.month({ month: "2026-12" });
    expect(strip).toEqual({ ...u1December, waitingMinutes: 120, currency: "USD", hasRates: true });
  });

  it("an unbilled draft on a non-billable day leaves u1's ready money at 283125", async () => {
    const w = stripWorld();
    w.db.exec(insertEntries([{ ...u1p1, id: "d25", date: "2026-12-25", minutes: 120, state: "draft" }]));
    const strip = await w.callerFor("u1").timeStrip.month({ month: "2026-12" });
    expect(strip).toEqual({ ...u1December, waitingMinutes: 120, currency: "USD", hasRates: true });
  });

  it("u2's draft is u2's waiting time only", async () => {
    const w = stripWorld();
    w.db.exec(
      insertEntries([{ id: "d20", user: "u2", project: "p9", date: "2026-12-12", minutes: 300, state: "draft" }]),
    );
    expect(await w.callerFor("u2").timeStrip.month({ month: "2026-12" })).toMatchObject({ waitingMinutes: 300 });
    expect(await w.callerFor("u1").timeStrip.month({ month: "2026-12" })).toMatchObject({ waitingMinutes: 0 });
  });

  it("a draft dated 2026-11-30 waits in November, not in December", async () => {
    const w = stripWorld();
    w.db.exec(insertEntries([{ ...u1p1, id: "d8", date: "2026-11-30", minutes: 90, state: "draft" }]));
    const december = await w.callerFor("u1").timeStrip.month({ month: "2026-12" });
    expect(december).toMatchObject({ minutes: 3600, waitingMinutes: 0 });
    const november = await w.callerFor("u1").timeStrip.month({ month: "2026-11" });
    expect(november).toMatchObject({ minutes: 120, readyCents: 15000, waitingMinutes: 90 });
  });

  it("leaves out non-billable days, the EUR client and invoices issued in another month", async () => {
    const w = stripWorld();
    // More of each left-out kind: none may move the money figures, only the hours.
    w.db.exec(
      `${insertEntries([
        { ...u1p1, id: "x1", date: "2026-12-25", minutes: 600 },
        { id: "x2", user: "u1", project: "pE", date: "2026-12-20", minutes: 600 },
      ])}
       ${insertInvoices([
         { ...u1c1Usd, id: "xNov", issued: "2026-11-01", cents: 5000 },
         { id: "xEur", user: "u1", client: "cE", currency: "EUR", issued: "2026-12-20", cents: 5000 },
       ])}`,
    );
    const strip = await w.callerFor("u1").timeStrip.month({ month: "2026-12" });
    expect(strip).toMatchObject({ minutes: 4800, readyCents: 283125, waitingCents: 496125 });
  });

  it("Unpaid on Time is the sum of the unpaid invoices that Invoices lists for the month", async () => {
    const w = stripWorld();
    // December then holds a late invoice (invA), a waiting one (invB) and a paid one. invNov is unpaid from another
    // month, and every seeded invoice bills work of its own issue day, so two more bill work of July and August.
    // A stored summary spares the list from reading the seeded, empty snapshot.
    w.db.exec(
      `UPDATE invoices SET summary = 'Work';
       UPDATE invoices SET due_date = '2026-12-10' WHERE id = 'invA';
       UPDATE invoices SET period_from = '2026-07-01', period_to = '2026-07-31' WHERE id IN ('invA', 'invPaid');
       UPDATE invoices SET period_from = '2026-08-01', period_to = '2026-08-31' WHERE id = 'invB';`,
    );
    const u1 = w.callerFor("u1");
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const { waitingCents } = await u1.timeStrip.month({ month: "2026-12" });
    const totals = await u1.invoice.totals({ today: "2026-12-15", ...range });
    const { items } = await u1.invoice.listPage(range);
    const listed = items.filter((i) => !i.paid_date && i.currency === "USD");

    expect(waitingCents).toBe(496125);
    expect(totals.money.find((line) => line.currency === "USD")).toEqual({
      currency: "USD",
      paid: 22500,
      unpaid: waitingCents,
      late: 300000,
    });
    expect(totals.counts).toEqual({ all: 4, waiting: 2, overdue: 1, paid: 1 });
    expect(listed.reduce((sum, i) => sum + i.total_cents, 0)).toBe(waitingCents);
  });

  it("the month's invoice totals count only the caller's invoices", async () => {
    const w = stripWorld();
    const december = { today: "2026-12-15", from: "2026-12-01", to: "2026-12-31" };
    // u2's one invoice (inv20) is in the same month as u1's four.
    expect(await w.callerFor("u2").invoice.totals(december)).toEqual({
      money: [{ currency: "USD", paid: 0, unpaid: 70000, late: 0 }],
      counts: { all: 1, waiting: 1, overdue: 0, paid: 0 },
    });
    const u1 = await w.callerFor("u1").invoice.totals(december);
    expect(u1.money.find((line) => line.currency === "USD")?.unpaid).toBe(496125);
    expect(u1.counts.all).toBe(4);
  });

  it("November and January only see the entries and invoices dated in them", async () => {
    const w = stripWorld();
    const november = await w.callerFor("u1").timeStrip.month({ month: "2026-11" });
    expect(november).toMatchObject({ minutes: 120, readyCents: 15000, waitingCents: 10000 });
    const january = await w.callerFor("u1").timeStrip.month({ month: "2027-01" });
    expect(january).toMatchObject({ minutes: 120, readyCents: 15000, waitingCents: 0 });
  });

  it("u2 gets only their own totals, and u2's rows and non-billable day never change u1's", async () => {
    const w = stripWorld();
    const u2 = await w.callerFor("u2").timeStrip.month({ month: "2026-12" });
    expect(u2).toEqual({
      minutes: 600,
      readyCents: 100000,
      waitingCents: 70000,
      waitingMinutes: 0,
      currency: "USD",
      hasRates: true,
    });
    w.db.exec(
      `${insertEntries([{ id: "e21", user: "u2", project: "p9", date: "2026-12-11", minutes: 900 }])}
       ${insertInvoices([{ id: "inv21", user: "u2", client: "c9", currency: "USD", issued: "2026-12-16", cents: 80000 }])}`,
    );
    const u1 = await w.callerFor("u1").timeStrip.month({ month: "2026-12" });
    expect(u1).toMatchObject({ minutes: 3600, readyCents: 283125, waitingCents: 496125 });
  });

  it("an account with no rate on itself or any project gets hasRates false and no ready money", async () => {
    const strip = await stripWorld().callerFor("u3").timeStrip.month({ month: "2026-12" });
    expect(strip).toEqual({
      minutes: 60,
      readyCents: 0,
      waitingCents: 0,
      waitingMinutes: 0,
      currency: "USD",
      hasRates: false,
    });
  });

  it("an account rate alone is enough for hasRates", async () => {
    const w = stripWorld();
    w.db.exec("UPDATE auth_users SET hourly_rate = 5000 WHERE id = 'u3'");
    const strip = await w.callerFor("u3").timeStrip.month({ month: "2026-12" });
    expect(strip.hasRates).toBe(true);
  });

  it("a month with nothing in it returns zeros", async () => {
    const strip = await stripWorld().callerFor("u1").timeStrip.month({ month: "2026-06" });
    expect(strip).toEqual({
      minutes: 0,
      readyCents: 0,
      waitingCents: 0,
      waitingMinutes: 0,
      currency: "USD",
      hasRates: true,
    });
  });

  it("refuses a month that is not YYYY-MM, and a signed-out caller", async () => {
    const w = stripWorld();
    for (const month of ["2026-13", "2026-12-01", "2026-00", "26-12"]) {
      await expect(w.callerFor("u1").timeStrip.month({ month })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    const signedOut = createCallerFactory(appRouter)({ prisma: {}, session: null } as never);
    await expect(signedOut.timeStrip.month({ month: "2026-12" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
