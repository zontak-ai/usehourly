import { describe, expect, it, vi } from "vitest";

import { feature } from "@/lib/features";
import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { setup } from "./helpers/mcp-world";

/**
 * Adding the same entry to several days is hidden in this release (real switches, no features mock). The server answers
 * as if the feature did not exist, before any read or write, and an assistant is not offered log_time_on_days.
 * The switch-on cases live in entry-journey.test.ts and the mcp-*-journey files.
 */

const createCaller = createCallerFactory(appRouter);

function world() {
  const prisma = {
    project: { findFirst: vi.fn(async () => ({ id: "p1" })) },
    timeEntry: { findMany: vi.fn(async () => []), createMany: vi.fn() },
    authUser: { findUnique: vi.fn(), create: vi.fn() },
  };
  const as = (id: string | null) =>
    createCaller({ session: id ? { user: { id }, expires: "" } : null, prisma: prisma as never });
  return { prisma, as };
}

describe("while adding to several days is hidden", () => {
  it("runs with the release's real switch", () => {
    expect(feature("multiDay")).toBe(false);
  });

  it("refuses entry.createMany as not found and touches nothing", async () => {
    const { prisma, as } = world();
    await expect(
      as("u1").entry.createMany({ projectId: "p1", dates: ["2026-10-07", "2026-10-08"], minutes: 60 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(prisma.project.findFirst).not.toHaveBeenCalled();
    expect(prisma.timeEntry.findMany).not.toHaveBeenCalled();
    expect(prisma.timeEntry.createMany).not.toHaveBeenCalled();
  });

  it("does not offer log_time_on_days to an assistant", async () => {
    const { tools } = (await setup().rpc("tools/list")).result as { tools: { name: string }[] };
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("log_time_on_days");
    expect(names).toContain("log_time");
    expect(Object.keys(OUTPUT_SCHEMAS)).not.toContain("log_time_on_days");
  });

  it("refuses a call to log_time_on_days anyway and saves nothing", async () => {
    const s = setup();
    const r = await s.rpc("tools/call", {
      name: "log_time_on_days",
      arguments: { project: "Acme / Site", dates: ["2026-10-07", "2026-10-08"], minutes: 60 },
    });
    expect(r.error.code).toBe(-32602); // an unknown tool, the same answer as any other name
    expect(r.result).toBeUndefined();
    expect(s.prisma.timeEntry.create).not.toHaveBeenCalled();
  });
});
