import { describe, expect, it } from "vitest";

import { firstEntryLogged, isFirstRun } from "@/lib/first-entry";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

const createCaller = createCallerFactory(appRouter);

/** A tiny entry store whose findFirst honours `where.user_id` and `select`, like Prisma does. */
function memoryEntries(rows: { id: string; user_id: string }[]) {
  return {
    timeEntry: {
      findFirst: async ({ where, select }: { where?: { user_id?: string }; select?: { id?: boolean } }) => {
        const row = rows.find((r) => where?.user_id === undefined || r.user_id === where.user_id);
        if (!row) return null;
        return select ? { id: row.id } : row;
      },
    },
  };
}

const asCaller = (prisma: ReturnType<typeof memoryEntries>, userId: string | null) =>
  createCaller({ session: userId ? { user: { id: userId }, expires: "" } : null, prisma: prisma as never });

describe("Month's first run", () => {
  it("marks the account as having entries only when real entries exist, never while the month is unknown", () => {
    expect(firstEntryLogged({ hasEntries: false, monthHasEntries: false })).toBe(false);
    expect(firstEntryLogged({ hasEntries: false, monthHasEntries: true })).toBe(true);
    expect(firstEntryLogged({ hasEntries: true, monthHasEntries: true })).toBe(false);
    expect(firstEntryLogged({ hasEntries: undefined, monthHasEntries: true })).toBe(false);
  });

  it("counts as first run while hasAny is unknown, so the tools never flash on", () => {
    expect(isFirstRun({ hasEntries: undefined, monthHasEntries: false })).toBe(true);
  });

  it("is first run for an account with no entries and an empty month", () => {
    expect(isFirstRun({ hasEntries: false, monthHasEntries: false })).toBe(true);
  });

  it("ends as soon as the month holds an entry, before hasAny is fetched again", () => {
    expect(isFirstRun({ hasEntries: false, monthHasEntries: true })).toBe(false);
  });

  it("is over for an account with entries elsewhere, even when this month is empty", () => {
    expect(isFirstRun({ hasEntries: true, monthHasEntries: false })).toBe(false);
  });
});

describe("entry.hasAny", () => {
  it("is false for an empty account and true once it has an entry", async () => {
    expect(await asCaller(memoryEntries([]), "u1").entry.hasAny()).toBe(false);
    expect(await asCaller(memoryEntries([{ id: "e1", user_id: "u1" }]), "u1").entry.hasAny()).toBe(true);
  });

  it("does not see another account's entries", async () => {
    const prisma = memoryEntries([{ id: "e1", user_id: "someone-else" }]);
    expect(await asCaller(prisma, "u1").entry.hasAny()).toBe(false);
  });

  it("refuses a signed-out caller", async () => {
    await expect(asCaller(memoryEntries([]), null).entry.hasAny()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
