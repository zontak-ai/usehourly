import { describe, expect, it, vi } from "vitest";

import { feature } from "@/lib/features";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { memoryNonBillableDays } from "./helpers/memory-non-billable";
import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * Billing rounding is hidden in this release (real switch, no mock). clients.update still saves name and address,
 * but refuses the rounding field as if it did not exist, before any read or write.
 */

const createCaller = createCallerFactory(appRouter);

function mockPrisma() {
  return {
    ...memoryNonBillableDays(),
    ...memoryRateLimit(),
    client: {
      findFirst: vi.fn(async () => ({ id: "c1", name: "Acme Ltd", legal_name: null, address: null, currency: null })),
      update: vi.fn(async () => ({ id: "c1" })),
    },
    invoice: { count: vi.fn(async () => 0) },
  };
}

const asOwner = (prisma: ReturnType<typeof mockPrisma>) =>
  createCaller({ session: { user: { id: "u1" }, expires: "" }, prisma: prisma as never });

const UPDATE = { id: "c1", name: "Acme Ltd", legalName: "", address: "1 Main St", logo: null };

describe("while billing rounding is hidden", () => {
  it("runs with the release's real switch", () => {
    expect(feature("rounding")).toBe(false);
  });

  it("refuses a rounding, as not found, and reads and writes nothing", async () => {
    const prisma = mockPrisma();
    await expect(
      asOwner(prisma).clients.update({ ...UPDATE, rounding: { step: 15, mode: "up", min: 0 } }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", message: "Not found." });
    expect(prisma.client.findFirst).toHaveBeenCalledTimes(0);
    expect(prisma.client.update).toHaveBeenCalledTimes(0);
  });

  it("still saves name and address when no rounding is sent", async () => {
    const prisma = mockPrisma();
    await asOwner(prisma).clients.update(UPDATE);
    expect(prisma.client.update).toHaveBeenCalledTimes(1);
    const { data } = (prisma.client.update.mock.calls as unknown as [{ data: Record<string, unknown> }][])[0][0];
    expect(data).toMatchObject({ name: "Acme Ltd", address: "1 Main St" });
    for (const key of ["round_step", "round_mode", "round_min"]) expect(data).not.toHaveProperty(key);
  });
});
