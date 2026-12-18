import { describe, expect, it } from "vitest";

import { exchangeCode } from "@/server/oauth";

import { approve, fakeDb, register, tokenRequest } from "./helpers/oauth-world";

/**
 * With agentInbox off (its real value), an app's first connect makes a token that is not drafts-only. The switch-on
 * checks live in oauth-drafts-only-journey.test.ts, because a hoisted vi.mock covers a whole file. Reads `db.tokens`.
 */

describe("an app connecting while agentInbox is off", () => {
  it("gets a token with drafts_only false", async () => {
    const db = fakeDb();
    const clientId = await register(db);
    const { code } = await approve(db, clientId);
    const res = await exchangeCode(db.prisma, tokenRequest(clientId, code), null);

    expect(res).toMatchObject({ token_type: "Bearer" });
    expect(db.tokens).toHaveLength(1);
    expect(db.tokens[0]).toMatchObject({ drafts_only: false, oauth_client_id: clientId });
  });
});
