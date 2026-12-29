import { describe, expect, it, vi } from "vitest";

import { feature } from "@/lib/features";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

/**
 * Merging is hidden in this release (real switches, no mock). Calling the server directly answers as if the feature
 * did not exist, before any read or write.
 */

const createCaller = createCallerFactory(appRouter);

function world() {
  const row = (id: string) => ({ id, user_id: "u1", project_id: "p1", date: "2026-10-16", minutes: 60, note: id });
  const prisma = {
    timeEntry: {
      findMany: vi.fn(async () => [row("a"), row("b")]),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    // A merge writes with a raw UPDATE.
    $queryRaw: vi.fn(),
    authUser: { findUnique: vi.fn(), create: vi.fn() },
  };
  const as = (id: string | null) =>
    createCaller({ session: id ? { user: { id }, expires: "" } : null, prisma: prisma as never });
  return { prisma, as };
}

function expectUntouched(prisma: ReturnType<typeof world>["prisma"]) {
  const { findMany, update, deleteMany } = prisma.timeEntry;
  for (const spy of [findMany, update, deleteMany, prisma.$queryRaw]) {
    expect(spy).toHaveBeenCalledTimes(0);
  }
}

describe("while merging is hidden", () => {
  it("runs with the release's real switch", () => {
    expect(feature("merge")).toBe(false);
  });

  it("refuses to merge, as not found, and keeps both entries", async () => {
    const { prisma, as } = world();
    await expect(as("u1").entry.merge({ ids: ["a", "b"] })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Not found.",
    });
    expectUntouched(prisma);
  });

  it("still asks a signed-out caller to sign in first", async () => {
    const { prisma, as } = world();
    await expect(as(null).entry.merge({ ids: ["a", "b"] })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expectUntouched(prisma);
  });
});
