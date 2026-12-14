import { PrismaD1 } from "@prisma/adapter-d1";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { MAX_CLIENTS } from "@/lib/oauth";
import { runHousekeeping } from "@/server/housekeeping";
import { dbStamp } from "@/server/insights-activity";
import { handleMcpHttp } from "@/server/mcp/http";
import { decideAuthorization, exchangeCode, registerClient } from "@/server/oauth";

import { fakeD1 } from "./helpers/fake-d1";
import { APP, authorizeParams, REDIRECT, tokenRequest } from "./helpers/oauth-world";

const DAY = 86400;
const SWEEP_AFTER_DAYS = 31;
const FILLER_AGE_DAYS = 40;
const TEST_TIMEOUT_MS = 30_000;

async function world() {
  const { db, DB } = fakeD1();
  const prisma = new PrismaClient({ adapter: new PrismaD1(DB as never) });
  await prisma.authUser.create({ data: { id: "u1", email: "jo@x.invalid", password_hash: "x" } });
  const register = (name: string) =>
    registerClient(prisma, { client_name: name, redirect_uris: [REDIRECT] }, { ip: "1.1.1.1" });
  return { db, prisma, register };
}

/** Connects one app through the real flow and returns its id and live access token. */
async function connect(prisma: PrismaClient, clientId: string) {
  const params = await authorizeParams(clientId);
  const decided = await decideAuthorization(
    prisma,
    "u1",
    params,
    { allow: true, access: "read", tokenVersion: 0 },
    APP,
  );
  if (!decided.ok) throw new Error(decided.message);
  const code = new URL(decided.redirectUrl).searchParams.get("code") as string;
  const issued = await exchangeCode(prisma, tokenRequest(clientId, code), null);
  if ("error" in issued) throw new Error(issued.error);
  return issued.access_token;
}

/** Adds old filler rows straight into SQLite until the table holds MAX_CLIENTS. */
function fillClients(db: ReturnType<typeof fakeD1>["db"], existing: number) {
  const old = dbStamp(new Date(Date.now() - FILLER_AGE_DAYS * DAY * 1000));
  db.exec(
    `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < ${MAX_CLIENTS - existing})
     INSERT INTO oauth_clients (id, name, redirect_uris, created_at) SELECT 'fx' || i, 'Filler ' || i, '[]', '${old}' FROM s`,
  );
}

const listTools = (prisma: PrismaClient, token: string) =>
  handleMcpHttp(
    new Request(`${APP}/api/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    }),
    prisma,
    APP,
  );

describe("a full OAuth client table opens again after housekeeping", () => {
  it(
    "answers 503 at the cap, then registers again once idle clients are swept, keeping the app with a live token",
    async () => {
      const { db, prisma, register } = await world();
      const connected = await register("Claude");
      if (!("client_id" in connected)) throw new Error("first registration failed");
      const token = await connect(prisma, connected.client_id);
      fillClients(db, 1);

      expect(await prisma.oauthClient.count()).toBe(MAX_CLIENTS);
      expect(await register("Cursor")).toMatchObject({ error: "temporarily_unavailable", status: 503 });
      expect(await prisma.oauthClient.count()).toBe(MAX_CLIENTS);

      const done = await runHousekeeping(prisma, Math.floor(Date.now() / 1000) + SWEEP_AFTER_DAYS * DAY);

      expect(done.oauthClients).toBe(MAX_CLIENTS - 1);
      const reopened = await register("Cursor");
      expect(reopened).toMatchObject({ token_endpoint_auth_method: "none" });
      expect(reopened).toHaveProperty("client_id", expect.any(String));
      expect(await prisma.oauthClient.count()).toBe(2);
      expect(await prisma.oauthClient.findUnique({ where: { id: connected.client_id } })).not.toBeNull();
      expect((await listTools(prisma, token)).status).toBe(200);
    },
    TEST_TIMEOUT_MS,
  );
});
