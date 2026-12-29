import { describe, expect, it } from "vitest";

import { DEFAULT_CURRENCY } from "@/lib/money";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { totalsWorld } from "./helpers/totals-world";

const TODAY = "2026-10-15";
const PERIODS = ["month", "year", "all"] as const;

type Totals = Awaited<ReturnType<ReturnType<ReturnType<typeof totalsWorld>["callerFor"]>["totals"]["summary"]>>;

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

  it("counts the caller's own drafts per period, apart from the figures, and never another user's", async () => {
    const w = totalsWorld();
    w.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at) VALUES
         ('d1', 'u1', 'p1', '2026-10-02', 15, '', 'draft', '2026-10-02T10:00:00.000Z', '2026-10-02T10:00:00.000Z'),
         ('d2', 'u1', 'p1', '2026-02-02', 30, '', 'draft', '2026-02-02T10:00:00.000Z', '2026-02-02T10:00:00.000Z'),
         ('d3', 'u1', 'p1', '2024-05-02', 45, '', 'draft', '2024-05-02T10:00:00.000Z', '2024-05-02T10:00:00.000Z'),
         ('d9', 'u2', 'p9', '2026-10-02', 500, '', 'draft', '2026-10-02T10:00:00.000Z', '2026-10-02T10:00:00.000Z');`,
    );
    const c = w.callerFor("u1");
    const waiting = [];
    for (const period of PERIODS) {
      const totals = await c.totals.summary({ period, today: TODAY });
      waiting.push([totals.waitingMinutes, totals.figures.minutes]);
    }
    expect(waiting).toEqual([
      [15, 340],
      [45, 400],
      [90, 600],
    ]);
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
