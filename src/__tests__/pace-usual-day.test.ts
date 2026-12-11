import { TRPCError } from "@trpc/server";
import { describe, expect, it, vi } from "vitest";

import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { sqliteWorld } from "./billed-world";

const BEFORE = "2026-06-30"; // the window is 2026-05-05 to 2026-06-29

/** Time on `date` for user `userId`, one row per entry in `minutes`. */
function log(world: ReturnType<typeof sqliteWorld>, userId: string, date: string, ...minutes: number[]) {
  const stamp = "2026-06-01T10:00:00.000Z";
  minutes.forEach((m, i) => {
    world.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
       VALUES ('${userId}-${date}-${i}', '${userId}', 'p1', '${date}', ${m}, 'x', '${stamp}', '${stamp}');`,
    );
  });
}

describe("pace.usualDay", () => {
  it("gives 8 hours to a new account and the median once 5 days have time", async () => {
    const world = sqliteWorld();
    await expect(world.callerFor("u2").pace.usualDay({ before: BEFORE })).resolves.toEqual({ minutes: 480 });

    log(world, "u1", "2026-06-01", 90);
    log(world, "u1", "2026-06-02", 180);
    log(world, "u1", "2026-06-03", 100, 140); // two entries, one day of 240
    log(world, "u1", "2026-06-04", 360);
    log(world, "u1", "2026-06-05", 360);
    await expect(world.c.pace.usualDay({ before: BEFORE })).resolves.toEqual({ minutes: 240 });
  });

  it("leaves out the day it is asked before and the days older than 56 days, and other accounts", async () => {
    const world = sqliteWorld();
    log(world, "u1", "2026-06-01", 90);
    log(world, "u1", "2026-06-02", 180);
    log(world, "u1", "2026-06-03", 240);
    log(world, "u1", "2026-06-04", 360);
    // Four days only; each of these would make a fifth day if it counted.
    log(world, "u1", BEFORE, 600);
    log(world, "u1", "2026-05-04", 600); // 57 days before
    log(world, "u2", "2026-06-05", 600);
    await expect(world.c.pace.usualDay({ before: BEFORE })).resolves.toEqual({ minutes: 480 });

    log(world, "u1", "2026-05-05", 600); // 56 days before: the window's first day
    await expect(world.c.pace.usualDay({ before: BEFORE })).resolves.toEqual({ minutes: 240 });
  });

  it("refuses a signed-out caller and a date that is not real, without a query", async () => {
    const world = sqliteWorld();
    const groupBy = vi.spyOn(world.prisma.timeEntry, "groupBy");
    const signedOut = createCallerFactory(appRouter)({ prisma: world.prisma, session: null } as never);
    await expect(signedOut.pace.usualDay({ before: BEFORE })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const bad = world.c.pace.usualDay({ before: "2026-13-40" });
    await expect(bad).rejects.toBeInstanceOf(TRPCError);
    await expect(bad).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(groupBy).not.toHaveBeenCalled();
  });
});
