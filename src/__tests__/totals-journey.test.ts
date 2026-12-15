import { describe, expect, it } from "vitest";

import { DEFAULT_CURRENCY } from "@/lib/money";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { sqliteWorld } from "./billed-world";

const TODAY = "2026-10-15";
const PERIODS = ["month", "year", "all"] as const;

/**
 * u1 (on top of sqliteWorld's e2: 120 min on p1 'Website' at 10000/h, unpaid invoice inv1):
 *  - Acme c1: p1 e3 90 min on paid inv2 (15000), e5 25 min unbilled (4167), e8 60 min in 2026-03 unbilled (10000);
 *    non-billable project p3 'Support' e6 60 min (0 cents).
 *  - Birch c2: p2 'Logo' at 6000/h, e4 45 min unbilled (4500), e9 200 min in 2025-06 on paid inv3 (20000).
 *  - e7 100 min on 2026-10-21, a non-billable day: never counted.
 * u2: client 'Zed', p9 at 3000/h, e20 90 min unbilled in 2026-10 (4500). u3: an account with nothing.
 */
function totalsWorld() {
  const w = sqliteWorld();
  w.db.exec(
    `INSERT INTO auth_users (id, name, email, password_hash) VALUES ('u3', 'Ny', 'ny@x.invalid', 'x');
     INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u1', 'Birch');
     INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Zed');
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c2', 'Logo', 6000, 1);
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p3', 'u1', 'c1', 'Support', 10000, 0);
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Zed site', 3000, 1);
     INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
       total_minutes, total_cents, snapshot, search_text, paid_date)
       VALUES ('inv2', 'u1', 'c1', 'Acme', 'INV-2026-005', '2026-10-15', '2026-10-10', '2026-10-10', 90, 15000, '{}', '', '2026-10-20');
     INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
       total_minutes, total_cents, snapshot, search_text, paid_date)
       VALUES ('inv3', 'u1', 'c2', 'Birch', 'INV-2025-001', '2025-06-30', '2025-06-10', '2025-06-10', 200, 20000, '{}', '', '2025-07-01');
     INSERT INTO non_billable_days (user_id, date) VALUES ('u1', '2026-10-21');
     INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, invoice_id, created_at, updated_at) VALUES
       ('e3', 'u1', 'p1', '2026-10-10', 90, '', 'inv2', '2026-10-10T10:00:00.000Z', '2026-10-10T10:00:00.000Z'),
       ('e4', 'u1', 'p2', '2026-10-12', 45, '', NULL, '2026-10-12T10:00:00.000Z', '2026-10-12T10:00:00.000Z'),
       ('e5', 'u1', 'p1', '2026-10-14', 25, '', NULL, '2026-10-14T10:00:00.000Z', '2026-10-14T10:00:00.000Z'),
       ('e6', 'u1', 'p3', '2026-10-05', 60, '', NULL, '2026-10-05T10:00:00.000Z', '2026-10-05T10:00:00.000Z'),
       ('e7', 'u1', 'p2', '2026-10-21', 100, '', NULL, '2026-10-21T10:00:00.000Z', '2026-10-21T10:00:00.000Z'),
       ('e8', 'u1', 'p1', '2026-03-02', 60, '', NULL, '2026-03-02T10:00:00.000Z', '2026-03-02T10:00:00.000Z'),
       ('e9', 'u1', 'p2', '2025-06-10', 200, '', 'inv3', '2025-06-10T10:00:00.000Z', '2025-06-10T10:00:00.000Z'),
       ('e20', 'u2', 'p9', '2026-10-05', 90, '', NULL, '2026-10-05T10:00:00.000Z', '2026-10-05T10:00:00.000Z');`,
  );
  return w;
}

type Totals = Awaited<ReturnType<ReturnType<ReturnType<typeof sqliteWorld>["callerFor"]>["totals"]["summary"]>>;

function expectPartsAddUp(totals: Totals) {
  for (const line of [totals.figures, ...totals.clients]) {
    expect(line.paidCents + line.unpaidCents + line.notInvoicedCents).toBe(line.earnedCents);
  }
}

describe("totals.summary: hours and money per period, only the caller's own", () => {
  it("this month: u1's October 2026, leaving out the non-billable day and other months", async () => {
    const totals = await totalsWorld().callerFor("u1").totals.summary({ period: "month", today: TODAY });
    expect(totals).toMatchObject({ period: "month", from: "2026-10-01", to: "2026-10-31", currency: DEFAULT_CURRENCY });
    // 120 (e2) + 90 (e3) + 45 (e4) + 25 (e5) + 60 (e6, non-billable project); e7 and e8 are left out.
    expect(totals.figures).toEqual({
      minutes: 340,
      earnedCents: 43667,
      paidCents: 15000,
      unpaidCents: 20000,
      notInvoicedCents: 8667,
    });
    expect(totals.clients).toEqual([
      {
        clientId: "c1",
        client: "Acme",
        minutes: 295,
        earnedCents: 39167,
        paidCents: 15000,
        unpaidCents: 20000,
        notInvoicedCents: 4167,
      },
      {
        clientId: "c2",
        client: "Birch",
        minutes: 45,
        earnedCents: 4500,
        paidCents: 0,
        unpaidCents: 0,
        notInvoicedCents: 4500,
      },
    ]);
    expectPartsAddUp(totals);
  });

  it("this year adds March, all time adds 2025; the non-billable project counts minutes but no money", async () => {
    const c = totalsWorld().callerFor("u1");
    const year = await c.totals.summary({ period: "year", today: TODAY });
    expect(year).toMatchObject({ from: "2026-01-01", to: "2026-12-31" });
    expect(year.clients.map((l) => [l.client, l.minutes, l.earnedCents])).toEqual([
      ["Acme", 355, 49167],
      ["Birch", 45, 4500],
    ]);
    expect(year.figures).toMatchObject({ minutes: 400, earnedCents: 53667, notInvoicedCents: 18667 });
    expectPartsAddUp(year);

    const all = await c.totals.summary({ period: "all", today: TODAY });
    expect(all).toMatchObject({ from: undefined, to: undefined });
    expect(all.clients.map((l) => [l.client, l.minutes, l.earnedCents, l.paidCents])).toEqual([
      ["Acme", 355, 49167, 15000],
      ["Birch", 245, 24500, 20000],
    ]);
    expect(all.figures).toEqual({
      minutes: 600,
      earnedCents: 73667,
      paidCents: 35000,
      unpaidCents: 20000,
      notInvoicedCents: 18667,
    });
    expectPartsAddUp(all);
  });

  it("u2 sees only u2's numbers, never u1's", async () => {
    const c = totalsWorld().callerFor("u2");
    for (const period of PERIODS) {
      const totals = await c.totals.summary({ period, today: TODAY });
      expect(totals.figures).toEqual({
        minutes: 90,
        earnedCents: 4500,
        paidCents: 0,
        unpaidCents: 0,
        notInvoicedCents: 4500,
      });
      expect(totals.clients).toEqual([
        {
          clientId: "c9",
          client: "Zed",
          minutes: 90,
          earnedCents: 4500,
          paidCents: 0,
          unpaidCents: 0,
          notInvoicedCents: 4500,
        },
      ]);
      expect(JSON.stringify(totals)).not.toMatch(/Acme|Birch/);
    }
  });

  it("a new account gets zero figures, no client lines and its default currency", async () => {
    const c = totalsWorld().callerFor("u3");
    for (const period of PERIODS) {
      const totals = await c.totals.summary({ period, today: TODAY });
      expect(totals.figures).toEqual({ minutes: 0, earnedCents: 0, paidCents: 0, unpaidCents: 0, notInvoicedCents: 0 });
      expect(totals.clients).toEqual([]);
      expect(totals.currency).toBe(DEFAULT_CURRENCY);
      expect(totals.currencies).toEqual([DEFAULT_CURRENCY]);
    }
  });

  it("refuses a signed-out caller", async () => {
    const anon = createCallerFactory(appRouter)({ prisma: totalsWorld().prisma, session: null } as never);
    await expect(anon.totals.summary({ period: "month", today: TODAY })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("refuses a bad period, a date that is not real and an unknown currency", async () => {
    const c = totalsWorld().callerFor("u1");
    const bad = [
      { period: "week", today: TODAY },
      { period: "month", today: "2026-13-40" },
      { period: "month", today: TODAY, currency: "XXX" },
    ];
    for (const input of bad) {
      await expect(c.totals.summary(input as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });
});
