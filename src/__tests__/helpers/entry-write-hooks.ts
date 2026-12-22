import type { PrismaClient } from "@prisma/client";

type Send = (...args: unknown[]) => Promise<unknown>;
/** Work to do around the nth write (from 1) this client sends to time_entries. */
type Hooks = { before?: (write: number) => Promise<unknown>; after?: (write: number) => Promise<unknown> };

const ENTRY_WRITES = new Set(["update", "updateMany", "deleteMany"]);

/**
 * A client over `prisma` that does some work just before or after a write to time_entries: a Prisma write, or a raw
 * UPDATE. So a second request (sent through `prisma` itself, which has no hooks) can land between two statements of one
 * request, deterministically.
 */
export function withEntryWriteHooks(prisma: PrismaClient, hooks: Hooks): PrismaClient {
  let writes = 0;
  const hooked =
    (send: Send): Send =>
    async (...args) => {
      writes += 1;
      const write = writes;
      await hooks.before?.(write);
      const answer = await send(...args);
      await hooks.after?.(write);
      return answer;
    };
  const methodOf = (target: object, name: string | symbol) => Reflect.get(target, name) as Send;
  const timeEntry = new Proxy(prisma.timeEntry, {
    get: (target, name) =>
      ENTRY_WRITES.has(String(name)) ? hooked((...args) => methodOf(target, name)(...args)) : Reflect.get(target, name),
  });
  return new Proxy(prisma, {
    get: (target, name) => {
      if (name === "timeEntry") return timeEntry;
      if (name !== "$queryRaw") return Reflect.get(target, name);
      const send: Send = (...args) => methodOf(target, name).apply(target, args);
      return (...args: unknown[]) => {
        const [sql] = args[0] as readonly string[];
        return sql.startsWith("UPDATE time_entries") ? hooked(send)(...args) : send(...args);
      };
    },
  });
}
