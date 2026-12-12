import { describe, expect, it, vi } from "vitest";

import { feature } from "@/lib/features";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { memoryNonBillableDays } from "./helpers/memory-non-billable";
import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * The client's own currency is hidden in this release (real switch, no mock). clients.update still saves the other
 * fields, but refuses a currency (even null) as if it did not exist, before any read or write.
 */

const createCaller = createCallerFactory(appRouter);

function world(currency: string | null) {
  const client = { id: "c1", user_id: "u1", name: "Acme Ltd", legal_name: null, address: null, currency };
  const prisma = {
    ...memoryNonBillableDays(),
    ...memoryRateLimit(),
    client: {
      findFirst: vi.fn(async () => client),
      update: vi.fn(async (a: { data: { currency?: string | null } }) => {
        if (a.data.currency !== undefined) client.currency = a.data.currency;
        return { id: "c1" };
      }),
    },
    authUser: { findUnique: vi.fn(async () => ({ currency: "USD" })) },
    invoice: { count: vi.fn(async () => 0) },
  };
  const caller = createCaller({ session: { user: { id: "u1" }, expires: "" }, prisma: prisma as never });
  return { prisma, caller, client };
}

const base = { id: "c1", name: "Acme Ltd", legalName: "", address: "1 Main St", logo: null };

function expectNothingTouched(prisma: ReturnType<typeof world>["prisma"]) {
  expect(prisma.client.findFirst).toHaveBeenCalledTimes(0);
  expect(prisma.authUser.findUnique).toHaveBeenCalledTimes(0);
  expect(prisma.invoice.count).toHaveBeenCalledTimes(0);
  expect(prisma.client.update).toHaveBeenCalledTimes(0);
}

describe("while the client currency is hidden", () => {
  it("runs with the release's real switch", () => {
    expect(feature("clientCurrency")).toBe(false);
  });

  it("refuses a currency, as not found, and reads and writes nothing", async () => {
    const { prisma, caller, client } = world(null);
    await expect(caller.clients.update({ ...base, currency: "EUR" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Not found.",
    });
    expectNothingTouched(prisma);
    expect(client.currency).toBeNull();
  });

  it("refuses clearing the currency with null too", async () => {
    const { prisma, caller, client } = world("EUR");
    await expect(caller.clients.update({ ...base, currency: null })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Not found.",
    });
    expectNothingTouched(prisma);
    expect(client.currency).toBe("EUR");
  });

  it("still saves the other fields when no currency is sent", async () => {
    const { prisma, caller } = world(null);
    await caller.clients.update({ ...base, name: "Acme Ltd" });
    expect(prisma.client.update).toHaveBeenCalledTimes(1);
    const { data } = (prisma.client.update.mock.calls as unknown as [{ data: Record<string, unknown> }][])[0][0];
    expect(data.name).toBe("Acme Ltd");
    expect(data).not.toHaveProperty("currency");
  });
});
