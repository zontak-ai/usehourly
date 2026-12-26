import { describe, expect, it } from "vitest";

import { exchangeCode } from "@/server/oauth";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { authorizeParams, fakeDb, register, tokenRequest } from "./helpers/oauth-world";

const createCaller = createCallerFactory(appRouter);

/** Approves an app through the real consent procedure; `exchange` trades the code it was given. */
async function consent() {
  const db = fakeDb();
  const clientId = await register(db);
  // The account is at version 2, so is the session that consents.
  const caller = createCaller({ session: { user: { id: "u1", tv: 2 }, expires: "" }, prisma: db.prisma });
  const { redirectUrl } = await caller.oauth.decide({
    params: await authorizeParams(clientId),
    allow: true,
    access: "write",
  });
  const code = new URL(redirectUrl).searchParams.get("code") as string;
  return { db, exchange: () => exchangeCode(db.prisma, tokenRequest(clientId, code), null) };
}

describe("a code approved on the consent screen, then traded for a token", () => {
  it("approved, then logged out everywhere: the code is refused and burned", async () => {
    const { db, exchange } = await consent();
    expect(db.codes[0].token_version).toBe(2);

    db.user.token_version = 3; // what a password change or "Log out on all devices" does

    expect(await exchange()).toMatchObject({ error: "invalid_grant" });
    expect(db.tokens).toHaveLength(0);
    expect(db.codes[0].used_at).toEqual(expect.any(Number));
    expect(await exchange()).toMatchObject({ error: "invalid_grant" });
    expect(db.tokens).toHaveLength(0);
  });

  it("approved, nothing changed: the code becomes a token for the same account version", async () => {
    const { db, exchange } = await consent();
    expect(db.codes[0].token_version).toBe(2);

    expect(await exchange()).toMatchObject({ token_type: "Bearer", access_token: expect.any(String) });
    expect(db.tokens).toHaveLength(1);
    expect(db.tokens[0]).toMatchObject({ token_version: 2, access: "write" });
  });
});
