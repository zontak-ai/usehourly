import { logError, logWarn } from "@/lib/log";

/**
 * A D1 binding that retries a READ up to 3 times (100, 300, 900 ms) when D1 fails it with a short-lived error
 * (Cloudflare documents these, e.g. "Network connection lost", and says to retry). Prisma's D1 adapter reads with
 * `prepare(sql).bind(...).raw()`, so only `raw()` on SQL that starts with SELECT or WITH is retried. Writes (`run`,
 * `exec`, `batch`, `INSERT ... RETURNING` through `raw`) are never retried: a write that failed may still have been
 * applied, and a retry could double it. A failed `run` or non-read `raw` is logged once (`d1_write_conflict` for a
 * unique-key clash, else `d1_write_failed`) and rethrown, because Prisma's adapter line never holds the D1 text.
 *
 * One write failure IS retried, with the same waits: "database is locked" (SQLITE_BUSY). SQLite gives it when it could
 * not take the write lock, so the statement never started and nothing was applied; sending it again cannot double it.
 * The local D1 (workerd) does not wait for a lock at all, so a second program writing to the same file for a moment
 * (the browser tests' own setup SQL, issue 850) failed the app's write at once.
 *
 * D1 also says "D1_ERROR: Failed to get session commit token: internal error; reference = …" (issue 410), so any
 * "D1_ERROR: … internal error" counts. A read that fails for good logs `d1_read_failed` with the D1 text, because
 * Prisma's own line only says "Error in performIO: %O" in the live logs. Never log the bind values.
 *
 * Lazy on purpose: wrapping reads nothing from `DB`; every call reaches the real binding at call time. Made per
 * request in `build()` (src/lib/prisma.ts), so nothing is shared across requests (issue 315).
 */
const TRANSIENT = [
  "Network connection lost",
  "storage caused object to be reset",
  "reset because its code was updated",
  "D1_ERROR: internal error",
  "Failed to get session commit token",
];
const INTERNAL = /D1_ERROR:.*internal error/i;
const LOCKED = /database is locked|SQLITE_BUSY/i;
const WAITS_MS = [100, 300, 900];
const READ = /^\s*(SELECT|WITH)\b/i;
const LOG_MESSAGE_CHARS = 300;
const SQL_LOG_CHARS = 80;
const UNIQUE_CLASH = "UNIQUE constraint failed";

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

const isTransient = (err: unknown) => {
  const message = messageOf(err);
  return TRANSIENT.some((t) => message.includes(t)) || INTERNAL.test(message);
};

type Statement = D1PreparedStatement;

// each wrapped statement points back at the real one, so `batch` hands D1 its own statements
const real = new WeakMap<object, Statement>();

function wrapStatement(stmt: Statement, sql: string): Statement {
  const wrapped = new Proxy(stmt, {
    get(target, prop) {
      if (prop === "bind") return (...args: unknown[]) => wrapStatement(target.bind(...args), sql);
      if (prop === "raw" && READ.test(sql)) return (...args: unknown[]) => rawWithRetry(target, args);
      if (prop === "run" || prop === "raw")
        return (...args: unknown[]) =>
          writeLogged(() => (target[prop] as (...a: unknown[]) => Promise<unknown>).apply(target, args), sql);
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  real.set(wrapped, stmt);
  return wrapped;
}

/** Logs one failed write with the real D1 text and the start of the SQL (never the bind values). */
function logWriteFailure(err: unknown, sql: string) {
  const fields = { message: messageOf(err).slice(0, LOG_MESSAGE_CHARS), sql: sql.slice(0, SQL_LOG_CHARS) };
  if (fields.message.includes(UNIQUE_CLASH)) logWarn("d1_write_conflict", fields);
  else logError("d1_write_failed", err, fields);
}

async function writeLogged(send: () => Promise<unknown>, sql: string): Promise<unknown> {
  return retried(
    send,
    (err) => LOCKED.test(messageOf(err)),
    (err) => logWriteFailure(err, sql),
  );
}

function rawWithRetry(stmt: Statement, args: unknown[]): Promise<unknown> {
  const raw = stmt.raw as (...a: unknown[]) => Promise<unknown>;
  return retried(
    () => raw.apply(stmt, args),
    isTransient,
    (err, attempts) =>
      logError("d1_read_failed", err, { message: messageOf(err).slice(0, LOG_MESSAGE_CHARS), attempts }),
  );
}

/** Sends a statement; while it fails in a way `again` accepts, waits and sends it again (3 times at most). */
async function retried(
  send: () => Promise<unknown>,
  again: (err: unknown) => boolean,
  failed: (err: unknown, attempts: number) => void,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (err) {
      if (attempt >= WAITS_MS.length || !again(err)) {
        failed(err, attempt + 1);
        throw err;
      }
      logWarn("d1_retry", { attempt: attempt + 1, message: messageOf(err).slice(0, LOG_MESSAGE_CHARS) });
      await new Promise((resolve) => setTimeout(resolve, WAITS_MS[attempt]));
    }
  }
}

export function retryTransientD1(DB: D1Database): D1Database {
  // a Proxy reads nothing from `DB` until a property is asked for; `exec` and the rest pass through unchanged
  return new Proxy(DB, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => wrapStatement(target.prepare(sql), sql);
      if (prop === "batch") return (statements: Statement[]) => target.batch(statements.map((s) => real.get(s) ?? s));
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
