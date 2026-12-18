import { vi } from "vitest";

import { pkceChallenge } from "@/lib/oauth";
import { decideAuthorization, registerClient } from "@/server/oauth";

import { withGuardedInsert } from "./guarded-insert-mock";
import { memoryRateLimit } from "./memory-rate-limit";

export const APP = "https://usehourly.app";
export const VERIFIER = "a-long-random-verifier-0123456789-abcdefghijklmnopqrstuvwxyz";
export const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

type Row = Record<string, unknown> & { id: string };
type Data = Record<string, unknown>;

/** Stateful stand-in for the tables the OAuth flow touches, so a whole sign-in can be run and replayed. */
export function fakeDb(userOver: Partial<{ is_demo: boolean; token_version: number }> = {}) {
  const clients: Row[] = [];
  const codes: Row[] = [];
  const tokens: Row[] = [];
  const user = { id: "u1", token_version: 2, is_demo: false, ...userOver };
  const limiter = memoryRateLimit();
  let n = 0;
  const match = (row: Row, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === "OR") return (v as Record<string, unknown>[]).some((w) => match(row, w));
      if (v && typeof v === "object" && "lt" in (v as object)) return (row[k] as number) < (v as { lt: number }).lt;
      if (v && typeof v === "object" && "not" in (v as object)) return row[k] !== (v as { not: unknown }).not;
      return row[k] === v;
    });
  const prisma = {
    rateLimit: limiter.rateLimit,
    authUser: { findUnique: vi.fn(async () => ({ ...user, email: "jo@example.com" })) },
    oauthClient: {
      count: vi.fn(async () => clients.length),
      create: vi.fn(async ({ data }: { data: Data }) => {
        const row = { id: `client-${++n}`, ...data } as Row;
        clients.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => clients.find((c) => c.id === where.id) ?? null),
    },
    oauthCode: {
      create: vi.fn(async ({ data }: { data: Data }) => {
        const row = { id: `code-${++n}`, used_at: null, token_id: null, ...data } as Row;
        codes.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { code_hash: string } }) => {
        const found = codes.find((c) => c.code_hash === where.code_hash);
        if (!found) return null;
        const row = { ...found }; // a snapshot, taken before the pause below
        await new Promise((r) => setTimeout(r, 5)); // a slow read: concurrent requests all see the code unused
        const client = clients.find((c) => c.id === row.client_id);
        return { ...row, client: { name: client?.name } };
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Data }) => {
        const hit = codes.filter((c) => match(c, where));
        for (const c of hit) Object.assign(c, data);
        return { count: hit.length };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Data }) => {
        Object.assign(codes.find((c) => c.id === where.id) as Row, data);
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    apiToken: {
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Data }) => {
        const hit = tokens.filter((t) => match(t, where));
        for (const t of hit) Object.assign(t, data);
        return { count: hit.length };
      }),
      count: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) => tokens.filter((t) => match(t, where)).length,
      ),
      create: vi.fn(async ({ data }: { data: Data }) => {
        const row = { id: `tok-${++n}`, revoked_at: null, last_used_at: null, ...data } as Row;
        tokens.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { token_hash: string } }) => {
        const t = tokens.find((x) => x.token_hash === where.token_hash);
        return t ? { ...t, user: { id: user.id, token_version: user.token_version } } : null;
      }),
      // the guarded insert drops created_at, so the last match by insertion stands in for "newest first"
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const hit = tokens.filter((t) => match(t, where)).at(-1);
        return hit ? { drafts_only: hit.drafts_only } : null;
      }),
      update: vi.fn(async () => ({})),
    },
  };
  // the grant counts and inserts in one statement; this reads it back onto apiToken.count and create
  return { prisma: withGuardedInsert(prisma) as never, raw: prisma, clients, codes, tokens, user };
}

export async function register(db: ReturnType<typeof fakeDb>, redirect = REDIRECT, name = "Claude") {
  const res = await registerClient(db.prisma, { client_name: name, redirect_uris: [redirect] }, { ip: "1.1.1.1" });
  if ("error" in res) throw new Error(res.error_description);
  return res.client_id;
}

export const authorizeParams = async (clientId: string, over: Record<string, string | undefined> = {}) => ({
  response_type: "code",
  client_id: clientId,
  redirect_uri: REDIRECT,
  code_challenge: await pkceChallenge(VERIFIER),
  code_challenge_method: "S256",
  state: "xyz",
  ...over,
});

/** Approve on the consent screen and return the code the client receives. */
export async function approve(
  db: ReturnType<typeof fakeDb>,
  clientId: string,
  access: "read" | "write" = "write",
  now?: number,
) {
  const res = await decideAuthorization(
    db.prisma,
    "u1",
    await authorizeParams(clientId),
    { allow: true, access, tokenVersion: db.user.token_version },
    APP,
    now,
  );
  if (!res.ok) throw new Error(res.message);
  const url = new URL(res.redirectUrl);
  return { code: url.searchParams.get("code") as string, url };
}

export const tokenRequest = (clientId: string, code: string, over: Record<string, string | undefined> = {}) => ({
  grant_type: "authorization_code",
  code,
  client_id: clientId,
  redirect_uri: REDIRECT,
  code_verifier: VERIFIER,
  ...over,
});
