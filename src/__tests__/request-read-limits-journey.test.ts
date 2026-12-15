import { afterEach, describe, expect, it, vi } from "vitest";

import { D1_BUSY_MESSAGE } from "@/lib/d1-busy";
import {
  enforceRequestLimits,
  READS_PER_ANON_IP,
  READS_PER_USER,
  WRITES_PER_ANON_IP,
  WRITES_PER_USER,
} from "@/lib/request-limits";

import { memoryRateLimit } from "./helpers/memory-rate-limit";

type Db = ReturnType<typeof memoryRateLimit>;
type Caller = { method: string; userId?: string | null; ip?: string | null; calls?: number };

const SIGNED_IN = { userId: "u1", ip: "203.0.113.1" };
const SIGNED_OUT = { userId: null, ip: "198.51.100.9" };
const BATCH = 20;

/** Sends `times` calls at once, the way many open tabs or a script would, and splits the answers. */
async function burst(db: Db, times: number, who: Caller) {
  const results = await Promise.allSettled(Array.from({ length: times }, () => enforceRequestLimits(db as never, who)));
  const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  return { passed: results.length - refused.length, refused: refused.map((r) => r.reason) };
}

afterEach(() => vi.restoreAllMocks());

describe("a signed-in user's reads have their own budget", () => {
  it("lets READS_PER_USER reads through in a minute, refuses the rest, and still lets the user save", async () => {
    const db = memoryRateLimit();
    const { passed, refused } = await burst(db, READS_PER_USER.limit + 5, { method: "GET", ...SIGNED_IN });

    expect(passed).toBe(READS_PER_USER.limit);
    expect(refused).toHaveLength(5);
    for (const reason of refused) {
      expect(reason).toMatchObject({ code: "TOO_MANY_REQUESTS", message: expect.stringContaining("a little fast") });
    }
    // Refused calls still add to the count (harmless inside a fixed window, see lib/rate-limit.ts).
    expect(db.rows.get("read:user:u1")?.count).toBe(READS_PER_USER.limit + 5);
    expect(db.rows.has(`read:ip:${SIGNED_IN.ip}`)).toBe(false);

    await expect(enforceRequestLimits(db as never, { method: "POST", ...SIGNED_IN })).resolves.toBeUndefined();
    expect(db.rows.get("write:user:u1")?.count).toBe(1);
    expect([...db.rows.keys()].sort()).toEqual(["read:user:u1", "write:user:u1"]);
  });

  it("counts every call in a batched read", async () => {
    const db = memoryRateLimit();
    const batches = READS_PER_USER.limit / BATCH;
    const { passed, refused } = await burst(db, batches, { method: "GET", ...SIGNED_IN, calls: BATCH });
    expect(passed).toBe(batches);
    expect(refused).toHaveLength(0);
    expect(db.rows.get("read:user:u1")?.count).toBe(READS_PER_USER.limit);

    await expect(
      enforceRequestLimits(db as never, { method: "GET", ...SIGNED_IN, calls: BATCH }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });
});

describe("a signed-out connection's reads have their own, tighter budget", () => {
  it("lets READS_PER_ANON_IP reads through, refuses the rest, and keeps the write budget whole", async () => {
    const db = memoryRateLimit();
    const reads = await burst(db, READS_PER_ANON_IP.limit + 7, { method: "GET", ...SIGNED_OUT });

    expect(reads.passed).toBe(READS_PER_ANON_IP.limit);
    expect(reads.refused).toHaveLength(7);
    expect(reads.refused[0]).toMatchObject({
      code: "TOO_MANY_REQUESTS",
      message: expect.stringContaining("a little fast"),
    });
    expect(db.rows.get("read:ip:198.51.100.9")?.count).toBe(READS_PER_ANON_IP.limit + 7);

    const writes = await burst(db, WRITES_PER_ANON_IP.limit, { method: "POST", ...SIGNED_OUT });
    expect(writes.passed).toBe(WRITES_PER_ANON_IP.limit);
    expect(db.rows.get("write:ip:198.51.100.9")?.count).toBe(WRITES_PER_ANON_IP.limit);
  });

  it("reads are generous next to writes, and tighter before sign-in", () => {
    expect(READS_PER_USER.limit).toBeGreaterThan(WRITES_PER_USER.limit);
    expect(READS_PER_ANON_IP.limit).toBeLessThan(READS_PER_USER.limit);
    expect(READS_PER_USER.windowSeconds).toBe(60);
    expect(READS_PER_ANON_IP.windowSeconds).toBe(60);
  });
});

describe("calls that are not counted", () => {
  it("a read with no user and no connection resolves and writes no row", async () => {
    const db = memoryRateLimit();
    await expect(enforceRequestLimits(db as never, { method: "GET", userId: null, ip: null })).resolves.toBeUndefined();
    expect(db.rows.size).toBe(0);
  });

  it("methods other than GET and POST are not limited", async () => {
    const db = memoryRateLimit();
    await expect(enforceRequestLimits(db as never, { method: "OPTIONS", ...SIGNED_IN })).resolves.toBeUndefined();
    await expect(enforceRequestLimits(db as never, { method: "toString", ...SIGNED_IN })).resolves.toBeUndefined();
    expect(db.rows.size).toBe(0);
  });
});

describe("a read while D1 is overloaded", () => {
  it("answers busy and logs d1_overloaded with where read_limit", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => {
      logs.push(line);
    });
    const db = memoryRateLimit();
    db.rateLimit.updateMany.mockRejectedValue(new Error("D1_ERROR: D1 DB is overloaded."));
    db.rateLimit.upsert.mockRejectedValue(new Error("D1_ERROR: D1 DB is overloaded."));
    db.rateLimit.create.mockRejectedValue(new Error("D1_ERROR: D1 DB is overloaded."));

    await expect(enforceRequestLimits(db as never, { method: "GET", ...SIGNED_IN })).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
      message: D1_BUSY_MESSAGE,
    });
    const warns = logs.map((l) => JSON.parse(l) as { event: string; where?: string });
    expect(warns.filter((w) => w.event === "d1_overloaded").map((w) => w.where)).toEqual(["read_limit"]);
  });
});
