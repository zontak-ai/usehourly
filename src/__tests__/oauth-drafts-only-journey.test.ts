import { describe, expect, it, vi } from "vitest";

import { exchangeCode } from "@/server/oauth";

import { approve, fakeDb, REDIRECT, register, tokenRequest } from "./helpers/oauth-world";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentInbox"]),
);

/**
 * With agentInbox on, an app that signs in to connect gets a drafts-only token, and a reconnect keeps the earlier
 * token's choice. Every check reads the fakeDb store `db.tokens`, where drafts_only is a JS boolean. setDraftsOnly
 * itself is proven on real Prisma in api-token-drafts-only-journey.test.ts, so here the store is set directly.
 */

async function connect(db: ReturnType<typeof fakeDb>, clientId: string) {
  const { code } = await approve(db, clientId);
  const res = await exchangeCode(db.prisma, tokenRequest(clientId, code), null);
  if ("error" in res) throw new Error(res.error_description);
  return res;
}

describe("an app connecting while agentInbox is on", () => {
  it("gets a drafts-only token the first time", async () => {
    const db = fakeDb();
    const clientId = await register(db);
    await connect(db, clientId);

    expect(db.tokens).toHaveLength(1);
    expect(db.tokens[0]).toMatchObject({ drafts_only: true, oauth_client_id: clientId });
  });

  it("keeps the earlier token's choice on reconnect, while another app starts drafts-only", async () => {
    const db = fakeDb();
    const clientId = await register(db);
    await connect(db, clientId);
    const first = db.tokens[0];
    first.drafts_only = false; // the owner turned it off

    await connect(db, clientId);
    expect(db.tokens).toHaveLength(2);
    expect(db.tokens[1]).toMatchObject({ drafts_only: false, oauth_client_id: clientId, revoked_at: null });
    expect(db.tokens[0].revoked_at).not.toBeNull();

    const otherId = await register(db, REDIRECT, "Other");
    await connect(db, otherId);
    expect(db.tokens[2]).toMatchObject({ drafts_only: true, oauth_client_id: otherId });
    expect(db.tokens[1].revoked_at).toBeNull();
  });

  it("carries a pre-0049 token's false over when the app reconnects by name", async () => {
    const db = fakeDb();
    db.tokens.push({
      id: "legacy",
      user_id: "u1",
      name: "Claude (OAuth)",
      oauth_client_id: null,
      revoked_at: null,
      drafts_only: false,
    });
    const clientId = await register(db);
    await connect(db, clientId);

    expect(db.tokens).toHaveLength(2);
    expect(db.tokens[1]).toMatchObject({ drafts_only: false, oauth_client_id: clientId });
    expect(db.tokens.find((t) => t.id === "legacy")?.revoked_at).not.toBeNull();
  });
});
