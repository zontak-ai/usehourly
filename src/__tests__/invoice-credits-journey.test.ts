import { describe, expect, it, vi } from "vitest";

import { buildSearchText } from "@/lib/invoice";

import { input, NO_TAX, setup, VAT, WEBSITE_ENTRY } from "./helpers/invoice-tax-world";

const features = vi.hoisted(() => ({ tax: true }));
vi.mock("@/lib/features", async (orig) => {
  const real = await orig<typeof import("@/lib/features")>();
  return {
    ...real,
    feature: (name: Parameters<typeof real.feature>[0]) => (name === "invoiceTax" ? features.tax : real.feature(name)),
  };
});

/**
 * Credits and free hours on a draft invoice: 1:30 at €100/h is €150.00. A 30-minute credit and 30 free minutes take
 * €100.00 off before tax, so VAT at 20% is on €50.00.
 */
const credits = [
  { kind: "credit" as const, projectId: "p1", reason: "counted too high on one day", minutes: 30 },
  { kind: "freeHours" as const, projectId: "p1", reason: "ignored", minutes: 30 },
];

describe("an invoice with credits", () => {
  it("stores the total after credits and tax, with the credits priced at the project's rate", async () => {
    features.tax = true;
    const { prisma, caller } = setup(VAT);
    const made = await caller.invoice.create({ ...input, addTax: true, credits });
    const s = made.snapshot;
    expect(s.credits).toEqual([
      {
        kind: "credit",
        projectId: "p1",
        reason: "counted too high on one day",
        minutes: 30,
        rateCents: 10000,
        amountCents: 5000,
      },
      {
        kind: "freeHours",
        projectId: "p1",
        reason: "Free hours, on us",
        minutes: 30,
        rateCents: 10000,
        amountCents: 5000,
      },
    ]);
    expect(s.subtotalCents).toBe(5000);
    expect(s.tax).toEqual({ name: "VAT", rate: 2000, cents: 1000 });
    expect(s.totalCents).toBe(6000);
    const data = prisma.invoice.create.mock.calls[0][0].data;
    expect(data.total_cents).toBe(s.totalCents);
    expect(buildSearchText(s)).toContain("counted too high on one day");
  });

  it("adds no tax when addTax is false, or when the tax switch is off", async () => {
    for (const [tax, addTax] of [
      [true, false],
      [false, true],
    ] as const) {
      features.tax = tax;
      const { caller } = setup(VAT);
      const s = (await caller.invoice.create({ ...input, addTax, credits })).snapshot;
      expect(s).not.toHaveProperty("tax");
      expect(s.subtotalCents).toBe(5000);
      expect(s.totalCents).toBe(5000);
    }
  });

  it("previews exactly what create then stores", async () => {
    features.tax = true;
    const { caller } = setup(VAT);
    const asked = { ...input, addTax: true, credits };
    const preview = (await caller.invoice.preview(asked)).snapshot;
    const created = (await caller.invoice.create(asked)).snapshot;
    expect(preview.credits).toEqual(created.credits);
    expect(preview.subtotalCents).toBe(created.subtotalCents);
    expect(preview.totalCents).toBe(created.totalCents);
  });

  it("leaves an invoice without credits as before", async () => {
    features.tax = true;
    const { caller } = setup(NO_TAX);
    const s = (await caller.invoice.create(input)).snapshot;
    expect(s).not.toHaveProperty("credits");
    expect(s).not.toHaveProperty("subtotalCents");
    expect(s.totalCents).toBe(15000);
  });

  it("prices each credit at the rate of the project it names", async () => {
    const other = {
      ...WEBSITE_ENTRY,
      id: "e2",
      project_id: "p2",
      project: { name: "Logo", hourly_rate: 5000, billable: true },
    };
    const { caller } = setup(NO_TAX, [WEBSITE_ENTRY, other]); // 15000 + 7500
    const s = (
      await caller.invoice.create({
        ...input,
        credits: [{ kind: "freeHours", projectId: "p2", reason: "", minutes: 60 }],
      })
    ).snapshot;
    expect(s.credits?.[0]).toMatchObject({ rateCents: 5000, amountCents: 5000 });
    expect(s.totalCents).toBe(17500);
  });
});

describe("credits that are refused", () => {
  it("saves a credit larger than the invoice at 0.00 and keeps the leftover", async () => {
    const { prisma, caller } = setup(NO_TAX);
    const big = {
      ...input,
      credits: [{ kind: "credit" as const, projectId: "p1", reason: "oops", amountCents: 20000 }],
    };
    const previewed = await caller.invoice.preview(big);
    expect(previewed.snapshot.totalCents).toBe(0);
    expect(prisma.invoice.create).not.toHaveBeenCalled();
    expect(prisma.clientCredit.create).not.toHaveBeenCalled();

    const made = await caller.invoice.create(big);
    expect(made.snapshot.totalCents).toBe(0);
    expect(prisma.invoice.create.mock.calls[0][0].data.total_cents).toBe(0);
    expect(prisma.clientCredit.create).toHaveBeenCalledTimes(1);
    expect(prisma.clientCredit.create).toHaveBeenCalledWith({
      data: {
        user_id: "u1",
        client_id: "c1",
        amount_cents: 5000,
        reason: "Left over from invoice INV-1",
        from_invoice_id: "inv1",
      },
    });
  });

  it.each([
    ["both minutes and an amount", [{ kind: "credit", projectId: "p1", reason: "x", minutes: 5, amountCents: 500 }]],
    ["an empty reason", [{ kind: "credit", projectId: "p1", reason: "  ", minutes: 5 }]],
    ["11 credits", Array.from({ length: 11 }, () => ({ kind: "credit", projectId: "p1", reason: "x", minutes: 1 }))],
    ["another client's project", [{ kind: "credit", projectId: "p9", reason: "x", minutes: 5 }]],
  ])("refuses %s and touches nothing", async (_name, bad) => {
    const { prisma, caller } = setup(NO_TAX);
    await expect(caller.invoice.create({ ...input, credits: bad as never })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(prisma.invoice.create).not.toHaveBeenCalled();
    expect(prisma.timeEntry.updateMany).not.toHaveBeenCalled();
  });
});
