import { describe, expect, it } from "vitest";

import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { totalsWorld } from "./helpers/totals-world";

const TODAY = "2026-10-15";
const PERIODS = ["month", "year", "all"] as const;
const ZERO = { minutes: 0, earnedCents: 0, paidCents: 0, unpaidCents: 0, notInvoicedCents: 0 };

type Caller = ReturnType<ReturnType<typeof totalsWorld>["callerFor"]>;

async function expectNotFound(caller: Caller, clientId: string) {
  const error = await caller.totals.clientProjects({ clientId, period: "all", today: TODAY }).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "NOT_FOUND", message: "Client not found." });
  expect(String((error as Error).message)).not.toMatch(/Acme|Website|\d/);
}

describe("totals.clientProjects: one client's projects per period, only the caller's own", () => {
  it("this year for Acme: one row per project that adds up to Acme's line in summary", async () => {
    const c = totalsWorld().callerFor("u1");
    const acme = await c.totals.clientProjects({ clientId: "c1", period: "year", today: TODAY });
    expect(acme).toMatchObject({
      period: "year",
      from: "2026-01-01",
      to: "2026-12-31",
      clientId: "c1",
      client: "Acme",
    });
    // Website: e2 120 unpaid (20000) + e3 90 paid (15000) + e5 25 (4167) + e8 60 in March (10000).
    expect(acme.projects).toEqual([
      {
        projectId: "p1",
        project: "Website",
        minutes: 295,
        earnedCents: 49167,
        paidCents: 15000,
        unpaidCents: 20000,
        notInvoicedCents: 14167,
      },
      { projectId: "p3", project: "Support", ...ZERO, minutes: 60 },
    ]);
    const summary = await c.totals.summary({ period: "year", today: TODAY });
    const acmeLine = summary.clients.find((l) => l.client === "Acme");
    expect({ clientId: "c1", client: "Acme", ...acme.figures }).toEqual(acmeLine);
    expect(acme.figures).toMatchObject({ minutes: 355, earnedCents: 49167 });
  });

  it("for every period and client, the rows add up to that client's line and each row's parts add up", async () => {
    const c = totalsWorld().callerFor("u1");
    for (const period of PERIODS) {
      const summary = await c.totals.summary({ period, today: TODAY });
      for (const clientId of ["c1", "c2"]) {
        const result = await c.totals.clientProjects({ clientId, period, today: TODAY });
        const line = summary.clients.find((l) => l.clientId === clientId);
        const sum = (key: "minutes" | "earnedCents") => result.projects.reduce((total, row) => total + row[key], 0);
        expect([period, clientId, sum("minutes"), sum("earnedCents")]).toEqual([
          period,
          clientId,
          line?.minutes,
          line?.earnedCents,
        ]);
        for (const row of [result.figures, ...result.projects]) {
          expect(row.paidCents + row.unpaidCents + row.notInvoicedCents).toBe(row.earnedCents);
        }
      }
    }
  });

  it("Birch: this month only October's Logo time, all time adds the paid 2025 work; the non-billable day never counts", async () => {
    const c = totalsWorld().callerFor("u1");
    const month = await c.totals.clientProjects({ clientId: "c2", period: "month", today: TODAY });
    expect(month.projects).toEqual([
      { projectId: "p2", project: "Logo", ...ZERO, minutes: 45, earnedCents: 4500, notInvoicedCents: 4500 },
    ]);
    const all = await c.totals.clientProjects({ clientId: "c2", period: "all", today: TODAY });
    expect(all.projects).toEqual([
      {
        projectId: "p2",
        project: "Logo",
        minutes: 245,
        earnedCents: 24500,
        paidCents: 20000,
        unpaidCents: 0,
        notInvoicedCents: 4500,
      },
    ]);
  });

  it("a client with no counted time in the period gets no rows and zero figures", async () => {
    const c = totalsWorld().callerFor("u1");
    const march = await c.totals.clientProjects({ clientId: "c2", period: "month", today: "2026-03-15" });
    expect(march).toMatchObject({ clientId: "c2", client: "Birch", from: "2026-03-01", to: "2026-03-31" });
    expect(march.projects).toEqual([]);
    expect(march.figures).toEqual(ZERO);
  });

  it("another user's client or an unknown id is NOT_FOUND and shows no numbers", async () => {
    const w = totalsWorld();
    await expectNotFound(w.callerFor("u2"), "c1");
    await expectNotFound(w.callerFor("u2"), "nope");
    await expectNotFound(w.callerFor("u1"), "c9");
  });

  it("refuses a signed-out caller", async () => {
    const anon = createCallerFactory(appRouter)({ prisma: totalsWorld().prisma, session: null } as never);
    await expect(anon.totals.clientProjects({ clientId: "c1", period: "month", today: TODAY })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("refuses a bad period, a date that is not real, an unknown currency and an empty client id", async () => {
    const c = totalsWorld().callerFor("u1");
    const bad = [
      { clientId: "c1", period: "week", today: TODAY },
      { clientId: "c1", period: "month", today: "2026-13-40" },
      { clientId: "c1", period: "month", today: TODAY, currency: "XXX" },
      { clientId: "", period: "month", today: TODAY },
    ];
    for (const input of bad) {
      await expect(c.totals.clientProjects(input as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });
});
