import { describe, expect, it } from "vitest";

import { buildShareSnapshot, shareBillFrom } from "@/lib/timesheet-share";
import { parseSnapshot } from "@/server/schemas/timesheet-share";

const emptySheet = {
  owner: "O",
  title: "T",
  from: "2026-10-12",
  to: "2026-10-13",
  entries: [],
  includeNotes: true,
};

const unbilled = {
  currency: "EUR",
  lines: [
    { projectId: "p1", project: "Alpha", minutes: 90, rateCents: 10000, amountCents: 15000 },
    { projectId: "p2", project: "Beta", minutes: 30, rateCents: 6000, amountCents: 3000 },
  ],
  totalMinutes: 120,
  totalCents: 18000,
};

const frozenBill = {
  currency: "EUR",
  lines: [
    { project: "Alpha", minutes: 90, rateCents: 10000, amountCents: 15000 },
    { project: "Beta", minutes: 30, rateCents: 6000, amountCents: 3000 },
  ],
  totalMinutes: 120,
  totalCents: 18000,
};

describe("a shared timesheet that can carry a frozen bill", () => {
  it("is hours only when the link is made without a bill", () => {
    const snap = buildShareSnapshot(emptySheet);
    expect(snap.bill).toBeNull();
    expect(snap).toMatchObject({ total: 0, days: [], rows: [], notes: [] });
  });

  it("keeps the bill it was given, as it was when the link was made", () => {
    const snap = buildShareSnapshot({ ...emptySheet, bill: frozenBill });
    expect(snap.bill).toEqual(frozenBill);
    expect(snap).toMatchObject({ total: 0, days: [], rows: [], notes: [] });
  });

  it("turns unbilled time into one bill line per project, without the project id", () => {
    const bill = shareBillFrom(unbilled);
    expect(bill).toEqual(frozenBill);
    expect(bill.lines).toHaveLength(2);
    for (const line of bill.lines) expect(line).not.toHaveProperty("projectId");
    expect(bill.totalCents).toBe(unbilled.totalCents);
  });

  it("reads a link saved before bills existed as hours only", () => {
    const { bill: _bill, ...oldSnapshot } = buildShareSnapshot(emptySheet);
    const read = parseSnapshot(JSON.stringify(oldSnapshot));
    expect(read).not.toBeNull();
    expect(read?.bill).toBeUndefined();
    expect(read).toMatchObject({ version: 1, owner: "O", title: "T", total: 0, days: [], rows: [], notes: [] });
  });

  it("reads a saved bill back as it was stored", () => {
    const stored = JSON.stringify(buildShareSnapshot({ ...emptySheet, bill: shareBillFrom(unbilled) }));
    expect(parseSnapshot(stored)?.bill).toEqual(frozenBill);
  });

  it("refuses a stored bill whose amounts are not numbers", () => {
    const broken = { ...buildShareSnapshot(emptySheet), bill: { ...frozenBill, totalCents: "18000" } };
    expect(parseSnapshot(JSON.stringify(broken))).toBeNull();
  });
});
