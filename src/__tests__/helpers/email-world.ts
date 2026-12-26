import { vi } from "vitest";

import type { Mailer, MailMessage } from "@/lib/mailer";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { memoryRateLimit } from "./memory-rate-limit";

type User = {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  token_version: number;
  email_verified_at: Date | null;
};
type Token = {
  id: string;
  user_id: string;
  kind: string;
  token_hash: string;
  expires_at: number;
  used_at: number | null;
};

/** `user` after a write of `data`, where `{ increment }` adds to the number stored. */
const written = (user: User, data: Record<string, unknown>) => {
  const next = { ...user } as Record<string, unknown>;
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && "increment" in v) {
      next[k] = Number(next[k]) + (v as { increment: number }).increment;
    } else next[k] = v;
  }
  return next as User;
};

/** Returns a small in-memory database with just the tables the email flows touch, its outbox and a tRPC caller. */
export function emailWorld(initial: User[] = []) {
  const users = new Map(initial.map((u) => [u.id, u]));
  const tokens = new Map<string, Token>();
  let n = 0;
  const { rows: rateLimits, rateLimit } = memoryRateLimit();
  const prisma = {
    authUser: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return users.get(where.id) ?? null;
        return [...users.values()].find((u) => u.email === where.email) ?? null;
      }),
      create: vi.fn(
        async ({ data }: { data: Partial<User> & { email: string; name: string; password_hash: string } }) => {
          const u: User = { id: `u${++n}`, token_version: 0, email_verified_at: null, ...data };
          users.set(u.id, u);
          return u;
        },
      ),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = users.get(where.id);
        if (!u) throw new Error("no such user");
        const next = written(u, data);
        users.set(u.id, next);
        return next;
      }),
      // Changes the user only when every field named in `where` still holds.
      updateMany: vi.fn(async ({ where, data }: { where: Partial<User>; data: Record<string, unknown> }) => {
        const u = users.get(where.id ?? "");
        if (!u || Object.entries(where).some(([k, v]) => u[k as keyof User] !== v)) return { count: 0 };
        users.set(u.id, written(u, data));
        return { count: 1 };
      }),
    },
    emailToken: {
      create: vi.fn(async ({ data }: { data: Omit<Token, "id" | "used_at"> }) => {
        const t: Token = { id: `t${++n}`, used_at: null, ...data };
        tokens.set(t.id, t);
        return t;
      }),
      findUnique: vi.fn(async ({ where }: { where: { token_hash: string } }) => {
        return [...tokens.values()].find((t) => t.token_hash === where.token_hash) ?? null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<Token> }) => {
        const t = tokens.get(where.id);
        if (t) tokens.set(t.id, { ...t, ...data });
      }),
      // The conditional claim: only the rows that are STILL unused and unexpired are changed, in one step.
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string; used_at: null; expires_at: { gt: number } };
          data: Partial<Token>;
        }) => {
          const t = tokens.get(where.id);
          if (!t || t.used_at !== null || !(t.expires_at > where.expires_at.gt)) return { count: 0 };
          tokens.set(t.id, { ...t, ...data });
          return { count: 1 };
        },
      ),
      deleteMany: vi.fn(async ({ where }: { where: { user_id: string; kind: string; used_at: null } }) => {
        for (const t of [...tokens.values()]) {
          if (t.user_id === where.user_id && t.kind === where.kind && t.used_at === null) tokens.delete(t.id);
        }
      }),
    },
    rateLimit,
    ...emptyAccessTables(),
  };
  const outbox: MailMessage[] = [];
  const mailer: Mailer = { send: async (m) => void outbox.push(m) };
  const caller = (opts: { userId?: string; mailer?: Mailer | null; ip?: string } = {}) =>
    createCallerFactory(appRouter)({
      session: opts.userId ? { user: { id: opts.userId }, expires: "" } : null,
      prisma: prisma as never,
      mailer: opts.mailer === undefined ? mailer : opts.mailer,
      baseUrl: "https://app.example.com",
      ip: opts.ip ?? null,
    });
  return { users, tokens, rateLimits, prisma, outbox, caller };
}

/** Returns the tables a claim revokes (`revokeUnconfirmedAccess`), empty: for worlds whose accounts own none of them. */
export const emptyAccessTables = () => ({
  apiToken: { updateMany: vi.fn(async () => ({ count: 0 })) },
  oauthCode: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  teamMember: { updateMany: vi.fn(async () => ({ count: 0 })) },
  timesheetShare: { updateMany: vi.fn(async () => ({ count: 0 })) },
  invoiceLink: { updateMany: vi.fn(async () => ({ count: 0 })) },
});

/** Returns the one-time token from the link in an email, or "" when there is none. */
export const tokenIn = (m: MailMessage) => decodeURIComponent(/token=([^\s&]+)/.exec(m.text)?.[1] ?? "");

/** Returns an unconfirmed user (jo@example.com) whose password is "old-password". */
export async function resetUser(id = "u0", over: Partial<User> = {}): Promise<User> {
  const { hash } = await import("bcryptjs");
  return {
    id,
    email: "jo@example.com",
    name: "Jo",
    password_hash: await hash("old-password", 4),
    token_version: 0,
    email_verified_at: null,
    ...over,
  };
}
