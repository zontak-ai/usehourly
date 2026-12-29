import { describe, expect, it, vi } from "vitest";

import { shareBillFrom } from "@/lib/timesheet-share";
import { parseSnapshot } from "@/server/schemas/timesheet-share";

import { sqliteWorld } from "./billed-world";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["signOff", "accountingExport"]),
);

/**
 * A client never sees or signs hours the owner has not approved, and the accounting export holds only approved time.
 * Client c1 (Acme) has Website (p1) at $100/h. In one week it has a confirmed hour and a 30-minute draft; the real
 * procedures run on the real Prisma client over a migrated SQLite standing in for D1.
 */

const WEEK = { from: "2026-10-12", to: "2026-10-18" };
const DRAFT_DAY = { from: "2026-10-14", to: "2026-10-14" };
const MONTH = { from: "2026-10-01", to: "2026-10-31" };
const DRAFT_ID = "draft-entry-7f3a";
const DRAFT_NOTE = "guessed by the assistant";
const NOTHING_TO_SHARE =
  "There is no approved time in that range to share. Drafts are left out until you approve them in the Inbox.";

/** The week's two entries; `draftState` is 'confirmed' to see today's output with no drafts at all. */
function world(draftState: "draft" | "confirmed" = "draft") {
  const w = sqliteWorld();
  w.db.exec(
    `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
       VALUES ('confirmed-entry', 'u1', 'p1', '2026-10-12', 60, 'design review', 'confirmed',
         '2026-10-12T10:00:00.000Z', '2026-10-12T10:00:00.000Z');
     INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
       VALUES ('${DRAFT_ID}', 'u1', 'p1', '2026-10-14', 30, '${DRAFT_NOTE}', '${draftState}',
         '2026-10-14T10:00:00.000Z', '2026-10-14T10:00:00.000Z');`,
  );
  const stored = async (id: string) => {
    const row = await w.prisma.timesheetShare.findUniqueOrThrow({ where: { id } });
    return { raw: row.snapshot, snapshot: parseSnapshot(row.snapshot) };
  };
  const exported = async () => {
    await w.c.invoice.create({ clientId: "c1", ...MONTH, number: "INV-10", issueDate: "2026-10-31" });
    return w.c.accounting.invoices(MONTH);
  };
  return { ...w, stored, exported };
}

describe("draft time on a sign-off link", () => {
  it("shows only the confirmed hour, with no trace of the draft", async () => {
    const w = world();
    const { id } = await w.c.timesheetShare.create({ ...WEEK, clientId: "c1", includeNotes: true });
    const { raw, snapshot } = await w.stored(id);
    expect(snapshot?.total).toBe(60);
    expect(snapshot?.rows).toEqual([expect.objectContaining({ project: "Website", total: 60 })]);
    expect(snapshot?.notes).toEqual([expect.objectContaining({ minutes: 60, note: "design review" })]);
    expect(raw).not.toContain(DRAFT_ID);
    expect(raw).not.toContain(DRAFT_NOTE);
  });

  it("freezes the same bill as the unbilled time, which leaves the draft out", async () => {
    const w = world();
    const { id } = await w.c.timesheetShare.create({ ...WEEK, clientId: "c1", includeAmounts: true });
    const { snapshot } = await w.stored(id);
    expect(snapshot?.bill).toEqual(shareBillFrom(await w.c.invoice.unbilledTime({ clientId: "c1", ...WEEK })));
    expect(snapshot?.bill?.totalMinutes).toBe(60);
    expect(snapshot?.bill?.lines).toEqual([{ project: "Website", minutes: 60, rateCents: 10000, amountCents: 10000 }]);
  });

  it("refuses a range that holds only the draft, and stores nothing", async () => {
    const w = world();
    await expect(w.c.timesheetShare.create({ ...DRAFT_DAY, clientId: "c1" })).rejects.toThrow(
      expect.objectContaining({ code: "BAD_REQUEST", message: NOTHING_TO_SHARE }),
    );
    expect(await w.prisma.timesheetShare.count()).toBe(0);
  });

  it("shows and bills the same entry once it is confirmed, as before", async () => {
    const w = world("confirmed");
    const { id } = await w.c.timesheetShare.create({ ...WEEK, clientId: "c1", includeAmounts: true });
    const { raw, snapshot } = await w.stored(id);
    expect(snapshot?.total).toBe(90);
    expect(snapshot?.bill?.lines).toEqual([{ project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 }]);
    expect(raw).toContain(DRAFT_NOTE);
  });
});

describe("draft time in the accounting export", () => {
  it("leaves the draft's minutes out of the month's invoice lines", async () => {
    const w = world();
    const { invoices, more } = await w.exported();
    expect(more).toBe(false);
    expect(invoices).toHaveLength(1);
    expect(invoices[0].totalCents).toBe(10000);
    expect(invoices[0].lines).toEqual([{ project: "Website", minutes: 60, rateCents: 10000, amountCents: 10000 }]);
  });

  it("exports every confirmed minute when there are no drafts", async () => {
    const w = world("confirmed");
    const { invoices } = await w.exported();
    expect(invoices).toHaveLength(1);
    expect(invoices[0].totalCents).toBe(15000);
    expect(invoices[0].lines).toEqual([{ project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 }]);
  });
});
