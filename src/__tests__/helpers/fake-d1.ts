import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * An in-memory SQLite database with the migrations in migrations/ applied, in order: all of them, or with `before`
 * (e.g. "0048") only those whose file name sorts before it, so a test can run the next migration on older rows.
 */
export function migratedDb({ before }: { before?: string } = {}): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  const dir = path.join(process.cwd(), "migrations");
  for (const f of readdirSync(dir)
    .filter((n) => n.endsWith(".sql") && (before === undefined || n < before))
    .sort())
    db.exec(readFileSync(path.join(dir, f), "utf8"));
  return db;
}

/**
 * A stand-in D1 binding over a migrated node:sqlite database, for the REAL Prisma client and D1 adapter
 * (`new PrismaClient({ adapter: new PrismaD1(DB) })`). Every query answers after 5 ms, like a round trip, so concurrent
 * requests interleave between statements as they do on D1 (which runs one statement at a time).
 *
 * `requester` (optional) names the request a query is sent from. Like workerd, a query sent from a canceled request
 * never settles, and one canceled while it was out never answers.
 *
 * `failNext(message, times)` makes the next `times` `raw()` or `run()` calls reject with `new Error(message)` before
 * any SQL runs, like a short-lived D1 error ("D1_ERROR: Network connection lost."). `sent` lists reads and writes.
 *
 * `afterNextWrite(work)` runs `work` once, right after the next statement that changes rows and before that statement
 * answers, so a test can act between two statements of one request. `work` uses `db` directly.
 */
export function fakeD1<R extends { canceled: boolean }>(requester: () => R | undefined = () => undefined) {
  const db = migratedDb();
  const sent: { sql: string; by: R | undefined }[] = [];
  const fault = { message: "", left: 0 };
  const failNext = (message: string, times = 1) => {
    fault.message = message;
    fault.left = times;
  };
  let writeHook: (() => void) | undefined;
  const afterNextWrite = (work: () => void) => {
    writeHook = work;
  };
  const totalChanges = () => Number(db.prepare("SELECT total_changes() AS n").get()?.n);
  /** Runs one statement and returns its answer with the rows it changed, trigger rows included (as D1 counts them). */
  const execute = <T>(statement: () => T) => {
    const before = totalChanges();
    const answer = statement();
    const changes = totalChanges() - before;
    if (changes > 0 && writeHook) {
      const work = writeHook;
      writeHook = undefined;
      work();
    }
    return { answer, changes };
  };
  const io = <T>(work: () => T, canFail = false): Promise<T> => {
    const by = requester();
    if (by?.canceled) return new Promise<T>(() => undefined);
    const failure = canFail && fault.left > 0 ? new Error(fault.message) : null;
    if (failure) fault.left--;
    return new Promise<T>((resolve, reject) =>
      setTimeout(() => {
        if (by?.canceled) return; // canceled while the query was out
        if (failure) return reject(failure);
        try {
          resolve(work());
        } catch (err) {
          reject(err);
        }
      }, 5),
    );
  };
  const DB = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...a: unknown[]) {
          args = a;
          return stmt;
        },
        raw() {
          sent.push({ sql, by: requester() });
          return io(() => {
            // column names from the first row: StatementSync.columns() needs Node 22.16+, CI runs 22.14
            const objects = execute(() => db.prepare(sql).all(...(args as never[]))).answer;
            return [Object.keys(objects[0] ?? {}), ...objects.map((row) => Object.values(row))];
          }, true);
        },
        run() {
          // Like D1, `changes` includes rows written by triggers (an entry insert also logs to entry_changes, so D1
          // reports 2). node:sqlite's own `changes` leaves them out, which hid a bug once (PR #335).
          sent.push({ sql, by: requester() });
          return io(() => {
            const { changes } = execute(() => db.prepare(sql).run(...(args as never[])));
            return { meta: { changes } };
          }, true);
        },
      };
      return stmt;
    },
    exec: (sql: string) => io(() => db.exec(sql)),
  };
  return { db, DB, sent, failNext, afterNextWrite };
}
