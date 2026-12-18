import { describe, expect, it, vi } from "vitest";

import { shareCreateInput } from "@/lib/share-create-input";
import { shareBillFrom } from "@/lib/timesheet-share";
import { appRouter } from "@/server/routers/_app";
import { parseSnapshot } from "@/server/schemas/timesheet-share";
import { createCallerFactory } from "@/server/trpc";

import { sqliteWorld } from "./billed-world";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["signOff"]));

const WEEK = { from: "2026-10-12", to: "2026-10-18" };
const NO_CLIENT = "Amounts can only be shown on a link for one client. Choose a client.";

/**
 * Acme (c1) rounds each entry up to 15 minutes and has two billable projects at different rates plus one that is
 * not billable; Beta (c2) is a second client of the same account. All of it is unbilled time in one week.
 */
function world() {
  const w = sqliteWorld();
  const entry = (id: string, projectId: string, date: string, minutes: number) =>
    `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
       VALUES ('${id}', 'u1', '${projectId}', '${date}', ${minutes}, '', '${date}T10:00:00.000Z', '${date}T10:00:00.000Z');`;
  w.db.exec(
    `UPDATE clients SET round_step = 15 WHERE id = 'c1';
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c1', 'App', 8000, 1);
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p3', 'u1', 'c1', 'Internal', 9000, 0);
     INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u1', 'Beta');
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p4', 'u1', 'c2', 'Shop', 5000, 1);
     ${entry("a1", "p1", "2026-10-12", 50)}
     ${entry("a2", "p1", "2026-10-13", 20)}
     ${entry("a3", "p2", "2026-10-13", 65)}
     ${entry("a4", "p3", "2026-10-14", 60)}
     ${entry("a5", "p4", "2026-10-14", 60)}`,
  );
  const anon = createCallerFactory(appRouter)({ prisma: w.prisma, session: null } as never);
  const stored = async (id: string) => {
    const row = await w.prisma.timesheetShare.findUniqueOrThrow({ where: { id } });
    return { raw: row.snapshot, snapshot: parseSnapshot(row.snapshot), row };
  };
  return { ...w, anon, stored };
}

describe("a sign-off link that also shows amounts", () => {
  it("freezes the same bill invoice.unbilledTime gives for the client and range", async () => {
    const w = world();
    const { id } = await w.c.timesheetShare.create({ ...WEEK, clientId: "c1", includeAmounts: true });
    const { snapshot } = await w.stored(id);
    const unbilled = await w.c.invoice.unbilledTime({ clientId: "c1", ...WEEK });
    expect(snapshot?.bill).toEqual(shareBillFrom(unbilled));
    // Website 50 + 20 minutes bill as 60 + 30 at 100/h; App 65 bills as 75 at 80/h. Internal is not billable.
    expect(snapshot?.bill).toEqual({
      currency: "USD",
      lines: [
        { project: "App", minutes: 75, rateCents: 8000, amountCents: 10000 },
        { project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 },
      ],
      totalMinutes: 165,
      totalCents: 25000,
    });
    // The sheet itself still shows every logged hour of the client, the non-billable project too.
    expect(snapshot?.total).toBe(195);
  });

  it("keeps only the chosen project's line when the link is for one project", async () => {
    const w = world();
    const { id } = await w.c.timesheetShare.create({ ...WEEK, clientId: "c1", projectId: "p1", includeAmounts: true });
    const { snapshot } = await w.stored(id);
    expect(snapshot?.bill?.lines).toEqual([{ project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 }]);
    expect(snapshot?.bill?.totalMinutes).toBe(90);
    expect(snapshot?.bill?.totalCents).toBe(15000);
  });

  it("stores no rate or amount anywhere unless amounts are asked for", async () => {
    const w = world();
    const byDefault = await w.stored((await w.c.timesheetShare.create({ ...WEEK, clientId: "c1" })).id);
    const off = await w.stored((await w.c.timesheetShare.create({ ...WEEK, includeAmounts: false })).id);
    for (const share of [byDefault, off]) {
      expect(share.snapshot?.bill).toBeNull();
      expect(share.raw).not.toMatch(/rate|amount|cents|currency/i);
    }
    expect(off.snapshot?.total).toBe(255);
  });

  it("makes the link the share form asks for: a bill only when Show amounts is ticked", async () => {
    const w = world();
    const rows = await w.prisma.client.findMany({ select: { id: true, projects: { select: { id: true } } } });
    const clients = rows.map((client) => ({ id: client.id, projects: client.projects }));
    expect(
      clients
        .find((client) => client.id === "c1")
        ?.projects.map((p) => p.id)
        .sort(),
    ).toEqual(["p1", "p2", "p3"]);
    expect(clients.find((client) => client.id === "c2")?.projects).toEqual([{ id: "p4" }]);
    const made = async (scope: string, includeAmounts: boolean) => {
      const input = shareCreateInput({
        ...WEEK,
        scope,
        includeAmounts,
        includeNotes: true,
        expiresInDays: 30,
        clients,
      });
      return w.stored((await w.c.timesheetShare.create(input)).id);
    };

    expect((await made("c:c1", true)).snapshot?.bill?.totalCents).toBe(25000);
    const oneProject = (await made("p:p1", true)).snapshot?.bill;
    expect(oneProject?.lines).toEqual([{ project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 }]);
    expect(oneProject?.totalCents).toBe(15000);
    for (const scope of ["c:c1", "p:p1"]) {
      expect((await made(scope, false)).raw).not.toMatch(/rate|amount|cents|currency/i);
    }
  });

  it("refuses amounts on a link that is not for one client, and stores nothing", async () => {
    const w = world();
    await expect(w.c.timesheetShare.create({ ...WEEK, includeAmounts: true })).rejects.toThrow(
      expect.objectContaining({ code: "BAD_REQUEST", message: NO_CLIENT }),
    );
    await expect(w.c.timesheetShare.create({ ...WEEK, projectId: "p1", includeAmounts: true })).rejects.toThrow(
      expect.objectContaining({ code: "BAD_REQUEST", message: NO_CLIENT }),
    );
    expect(await w.prisma.timesheetShare.count()).toBe(0);
  });

  it("refuses amounts for another account's client, and stores nothing", async () => {
    const w = world();
    await expect(
      w.callerFor("u2").timesheetShare.create({ ...WEEK, clientId: "c1", includeAmounts: true }),
    ).rejects.toThrow(expect.objectContaining({ code: "NOT_FOUND", message: "Client not found." }));
    expect(await w.prisma.timesheetShare.count()).toBe(0);
  });

  it("revokes, approves and expires like any other link", async () => {
    const w = world();
    const make = () => w.c.timesheetShare.create({ ...WEEK, clientId: "c1", includeAmounts: true });

    const revoked = await make();
    await w.c.timesheetShare.revoke({ id: revoked.id });
    expect((await w.stored(revoked.id)).row.revoked_at).not.toBeNull();
    expect((await w.c.timesheetShare.list()).find((s) => s.id === revoked.id)?.status).toBe("revoked");

    const approved = await make();
    const before = (await w.stored(approved.id)).snapshot?.bill;
    await w.anon.timesheetShare.approve({ token: approved.token, name: "Pat" });
    const after = await w.stored(approved.id);
    expect(after.row.approved_name).toBe("Pat");
    expect(after.snapshot?.bill).toEqual(before);
    expect(after.snapshot?.bill?.totalCents).toBe(25000);

    const expired = await make();
    await w.prisma.timesheetShare.update({ where: { id: expired.id }, data: { expires_at: 1 } });
    await expect(w.anon.timesheetShare.approve({ token: expired.token, name: "Pat" })).rejects.toThrow(
      "This link isn't available any more.",
    );
    expect((await w.stored(expired.id)).row.approved_name).toBeNull();
  });
});
