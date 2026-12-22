import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { retryTransientD1 } from "@/lib/d1-retry";
import { hitRateLimit } from "@/lib/rate-limit";

import { fakeD1 } from "./helpers/fake-d1";
import { logLines } from "./helpers/log-lines";
import { type Req, signedIn as signIn } from "./helpers/request-context";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Prisma's D1 adapter prints only "Error in performIO: %O" for a failed write, which says nothing in the live logs
 * (R-78). The real Prisma client and adapter run over the stand-in D1, signed in as in d1-transient-journey.test.ts.
 */

const requests = vi.hoisted(() => ({ als: null as unknown as AsyncLocalStorage<Req> }));
requests.als = new AsyncLocalStorage<Req>();

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => {
    const store = requests.als.getStore();
    if (!store) throw new Error("not inside a request");
    return store;
  },
}));

const INSERT_USER =
  "INSERT INTO auth_users (id, name, email, password_hash, created_at) VALUES ('u1','A','a@x.invalid','x', 0)";
const INSERT_RETURNING =
  "INSERT INTO auth_users (id, name, email, password_hash, created_at) VALUES ('u9','Z','z@x.invalid','x', 0) RETURNING id";

describe("a failed D1 write is logged with its real message (R-78)", () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => spy.mockRestore());

  const lines = (event: string) => logLines(spy, event);
  const writeLines = () => [...lines("d1_write_conflict"), ...lines("d1_write_failed")];

  const signedIn = () => signIn(requests.als);

  it("logs a unique-key clash through Prisma as d1_write_conflict (warn)", async () => {
    const { prisma, run } = await signedIn();
    const err = await run(() =>
      prisma.authUser.create({
        data: { id: "u1", name: "B", email: "b@x.invalid", password_hash: "x" },
      }),
    ).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "P2002" });
    const conflicts = lines("d1_write_conflict");
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].level).toBe("warn");
    expect(conflicts[0].message).toContain("UNIQUE constraint failed");
    expect(conflicts[0].sql?.startsWith("INSERT INTO")).toBe(true);
    expect(conflicts[0].sql?.length).toBeLessThanOrEqual(80);
    expect(lines("d1_write_failed").length).toBe(0);
  });

  it("logs any other write failure through Prisma as d1_write_failed (error), sent once", async () => {
    const { prisma, run, sent, failNext } = await signedIn();
    failNext("D1_ERROR: no such table: x", 1);
    await expect(run(() => prisma.authUser.update({ where: { id: "u1" }, data: { name: "B" } }))).rejects.toThrow();
    const failed = lines("d1_write_failed");
    expect(failed.length).toBe(1);
    expect(failed[0].level).toBe("error");
    expect(failed[0].message).toContain("no such table: x");
    expect(failed[0].sql?.startsWith("UPDATE")).toBe(true);
    expect(sent.filter((s) => /^\s*UPDATE/i.test(s.sql)).length).toBe(1);
    expect(lines("d1_retry").length).toBe(0);
    expect(lines("d1_write_conflict").length).toBe(0);
  });

  // Issue 850: the local D1 does not wait for a lock. While the browser tests' own SQL wrote to the same file, the
  // app's rate-limit UPDATE failed at once with this text and making an invoice answered 500.
  const LOCKED = "D1_ERROR: database is locked: SQLITE_BUSY";

  it("a write refused because the database is locked is sent again and succeeds; nothing is applied twice", async () => {
    const { prisma, run, sent, failNext } = await signedIn();
    await run(() => prisma.rateLimit.create({ data: { key: "k", count: 1, reset_at: 9_999_999_999 } }));
    failNext(LOCKED, 2);
    const row = await run(() => prisma.rateLimit.update({ where: { key: "k" }, data: { count: { increment: 1 } } }));
    expect(row.count).toBe(2); // counted once, not once per try
    expect(sent.filter((s) => /^\s*UPDATE/i.test(s.sql)).length).toBe(3);
    const retries = lines("d1_retry");
    expect(retries.map((r) => r.attempt)).toEqual([1, 2]);
    expect(retries[0].message).toContain("database is locked");
    expect(writeLines().length).toBe(0);
  });

  it("#1037: 20 parallel first hits on a new rate-limit key are each counted once and log no failed write", async () => {
    const { prisma, run, db, sent } = await signedIn();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => run(() => hitRateLimit(prisma, "burst", 10, 60, 1_000))),
    );
    const rows = db.prepare("SELECT key, count, reset_at FROM rate_limits").all();
    expect(rows.map((row) => ({ ...row }))).toEqual([{ key: "burst", count: 20, reset_at: 1_060 }]);
    expect(results.filter((r) => r.allowed).length).toBe(10);
    expect(results.filter((r) => !r.allowed)).toEqual(Array(10).fill({ allowed: false, retryAfterSeconds: 60 }));
    expect(writeLines()).toEqual([]);
    expect(lines("d1_retry")).toEqual([]);
    // one INSERT per call, each of which cannot clash
    const inserts = sent.filter((s) => /^\s*INSERT\s+INTO\s+\S*\brate_limits\b/i.test(s.sql));
    expect(inserts.length).toBe(20);
    expect(inserts.filter((s) => !/\bON CONFLICT\b/i.test(s.sql))).toEqual([]);
  });

  it("#1037: parallel first hits that cost 3 each add their full cost", async () => {
    const { prisma, run, db } = await signedIn();
    await Promise.all(Array.from({ length: 5 }, () => run(() => hitRateLimit(prisma, "batch", 100, 60, 1_000, 3))));
    expect(db.prepare("SELECT count FROM rate_limits WHERE key = 'batch'").get()?.count).toBe(15);
    expect(writeLines()).toEqual([]);
  });

  it("a database that stays locked fails the write after 3 more tries, logged once as d1_write_failed", async () => {
    vi.useFakeTimers();
    try {
      const { DB, sent, failNext } = fakeD1();
      const wrapped = retryTransientD1(DB as unknown as D1Database);
      failNext(LOCKED, 10);
      const outcome = wrapped
        .prepare(INSERT_USER)
        .bind()
        .run()
        .catch((e: unknown) => e);
      await vi.runAllTimersAsync();
      expect(String(await outcome)).toContain("database is locked");
      expect(sent.length).toBe(4);
      expect(lines("d1_retry").length).toBe(3);
      expect(lines("d1_write_failed").length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rethrows the very same error object from run()", async () => {
    const { DB, db } = fakeD1();
    db.exec(INSERT_USER);
    const thrown = new Error("D1_ERROR: UNIQUE constraint failed: t.id");
    const wrapped = retryTransientD1(DB as unknown as D1Database);
    const err = await wrapped
      .prepare(INSERT_USER)
      .bind()
      .run()
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("UNIQUE constraint failed");
    expect(lines("d1_write_conflict").length).toBe(1);

    // the same object: capture what a real statement throws
    const failing = {
      prepare: () => ({
        bind() {
          return this;
        },
        run: () => Promise.reject(thrown),
      }),
    };
    const again = await retryTransientD1(failing as unknown as D1Database)
      .prepare("INSERT INTO t")
      .bind()
      .run()
      .catch((e: unknown) => e);
    expect(again).toBe(thrown);
  });

  it("logs a failed INSERT ... RETURNING through raw() once, sent once", async () => {
    const { DB, sent, failNext } = fakeD1();
    const wrapped = retryTransientD1(DB as unknown as D1Database);
    failNext("D1_ERROR: Network connection lost.", 1);
    await expect(wrapped.prepare(INSERT_RETURNING).bind().raw()).rejects.toThrow("Network connection lost");
    const failed = lines("d1_write_failed");
    expect(failed.length).toBe(1);
    expect(failed[0].message).toContain("Network connection lost");
    expect(sent.length).toBe(1);
  });

  it("cuts the message to 300 characters and the sql to 80", async () => {
    const { DB, failNext } = fakeD1();
    const wrapped = retryTransientD1(DB as unknown as D1Database);
    failNext(`D1_ERROR: ${"x".repeat(400)}`, 1);
    const sql = `UPDATE auth_users SET name = ? WHERE id = ? /* ${"y".repeat(200)} */`;
    await expect(wrapped.prepare(sql).bind().run()).rejects.toThrow();
    const [line] = lines("d1_write_failed");
    expect(line.message.length).toBe(300);
    expect(line.sql).toBe(sql.slice(0, 80));
  });

  it("logs nothing for a good write, and a failing read is d1_read_failed only", async () => {
    const { DB, failNext } = fakeD1();
    const wrapped = retryTransientD1(DB as unknown as D1Database);
    await wrapped.prepare(INSERT_USER).bind().run();
    expect(writeLines().length).toBe(0);
    failNext("D1_ERROR: no such table: x", 1);
    await expect(wrapped.prepare("SELECT 1").bind().raw()).rejects.toThrow();
    expect(lines("d1_read_failed").length).toBe(1);
    expect(writeLines().length).toBe(0);
  });
});
