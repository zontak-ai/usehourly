import { compare } from "bcryptjs";
import { describe, expect, it } from "vitest";

import { sessionStillValid } from "@/lib/session-version";
import { authenticateMcp } from "@/server/mcp/auth";
import { LINK_PROBLEM } from "@/server/routers/account-shared";
import { resolveSocialUser } from "@/server/social-signin";
import { activeMembership } from "@/server/team";

import { claimWorld } from "./helpers/claim-world";
import { tokenIn } from "./helpers/email-world";

/**
 * Jo registers with a password, logs time and connects apps before confirming the address. Whoever then proves they own
 * jo@example.com (a password reset, the confirm link, GitHub or Google) cuts off every old session, MCP token, OAuth
 * code and team member, and keeps every client, project, entry and invoice. A claim that breaks part-way is finished by
 * the next claim with a new link.
 */

type World = Awaited<ReturnType<typeof claimWorld>>;
const EMAIL = "jo@example.com";
const NEW_PASSWORD = "a-brand-new-password";

function expectDataKept(w: World) {
  expect(Object.values(w.data).map((table) => table.rows.length)).toEqual([1, 1, 2, 1]);
  for (const table of Object.values(w.data)) {
    expect(table.deleteMany).not.toHaveBeenCalled();
    expect(table.updateMany).not.toHaveBeenCalled();
  }
}

function expectAccessCut(w: World) {
  expect(w.apiTokens.map((t) => typeof t.revoked_at)).toEqual(["number", "number"]);
  expect(w.oauthCodes).toEqual([]);
  expect(w.teamMembers.map((m) => [m.id, typeof m.revoked_at, m.token_hash, m.expires_at])).toEqual([
    ["invite", "number", null, null],
    ["member", "number", null, null],
  ]);
  expect(w.users.get("u0")?.token_version).toBe(1);
  expect(w.users.get("u0")?.email_verified_at).toBeInstanceOf(Date);
}

const mcpWith = (w: World, secret: string) => authenticateMcp(w.prisma as never, `Bearer ${secret}`, null);

async function claimByReset(w: World, mail = 0) {
  await w.caller().account.requestPasswordReset({ email: EMAIL });
  return w.caller().account.resetPassword({ token: tokenIn(w.outbox[mail]), newPassword: NEW_PASSWORD });
}

async function claimByConfirmLink(w: World, mail = 0) {
  await w.caller({ userId: "u0" }).account.sendVerification();
  return w.caller().account.verifyEmail({ token: tokenIn(w.outbox[mail]) });
}

describe("claiming a never-confirmed account", () => {
  it("by password reset: old sessions and tokens die, all data stays", async () => {
    const w = await claimWorld();
    expect(await mcpWith(w, w.mcpSecret)).toMatchObject({ ok: true }); // the old token worked before the claim

    await expect(claimByReset(w)).resolves.toEqual({ ok: true });

    expectDataKept(w);
    expectAccessCut(w);
    expect(sessionStillValid(0, w.users.get("u0")?.token_version)).toBe(false);
    expect(await mcpWith(w, w.mcpSecret)).toMatchObject({ ok: false, status: 401 });
    expect(await compare(NEW_PASSWORD, w.users.get("u0")?.password_hash ?? "")).toBe(true);
  });

  it("by password reset: a member the first sign-up let in loses access to the owner's clients", async () => {
    const w = await claimWorld();
    expect(await activeMembership(w.prisma as never, "m1", "member")).toMatchObject({ clientIds: ["c1"] });

    await claimByReset(w);

    expect(w.teamMembers.find((m) => m.id === "member")?.revoked_at).toEqual(expect.any(Number));
    await expect(activeMembership(w.prisma as never, "m1", "member")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("by the confirm link: access is cut and the password stays as it was", async () => {
    const w = await claimWorld();
    const passwordBefore = w.users.get("u0")?.password_hash;
    expect(w.users.get("u0")?.token_version).toBe(0);

    await expect(claimByConfirmLink(w)).resolves.toEqual({ ok: true });

    expectDataKept(w);
    expectAccessCut(w);
    expect(w.users.get("u0")?.password_hash).toBe(passwordBefore);
  });

  it.each(["github", "google"] as const)(
    "by a %s sign-in on the same address: access is cut, data stays",
    async (provider) => {
      const w = await claimWorld();

      const result = await resolveSocialUser(w.prisma as never, {
        provider,
        providerId: `${provider}-1`,
        emails: [{ email: EMAIL, primary: true, verified: true }],
      });

      expect(result).toMatchObject({ ok: true, user: { id: "u0", token_version: 1 }, created: false });
      expectDataKept(w);
      expectAccessCut(w);
    },
  );

  it("leaves an already-confirmed account's invites, members and tokens alone", async () => {
    const w = await claimWorld({ email_verified_at: new Date("2026-12-01T00:00:00Z") });

    await expect(claimByReset(w)).resolves.toEqual({ ok: true });

    expect(w.teamMembers.map((m) => m.revoked_at)).toEqual([null, null]);
    expect(w.prisma.apiToken.updateMany).not.toHaveBeenCalled();
    expect(w.prisma.teamMember.updateMany).not.toHaveBeenCalled();
    expect(w.prisma.oauthCode.deleteMany).not.toHaveBeenCalled();
    expect(w.users.get("u0")?.token_version).toBe(1); // a reset still signs every device out, as before
  });
});

describe("a claim that fails part-way", () => {
  it("is finished by a reset with a new link; the used link is refused", async () => {
    const w = await claimWorld();
    w.failOnce("teamMember", "updateMany");

    await expect(claimByReset(w)).rejects.toThrow("teamMember.updateMany failed");
    expect(w.users.get("u0")?.email_verified_at).toBeNull();
    await expect(
      w.caller().account.resetPassword({ token: tokenIn(w.outbox[0]), newPassword: NEW_PASSWORD }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: LINK_PROBLEM });

    await expect(claimByReset(w, 1)).resolves.toEqual({ ok: true }); // the 2nd of 20 reset mails this hour

    expectAccessCut(w);
    expectDataKept(w);
  });

  it("on the last write is finished by a new confirm link, which still sends while the address is unconfirmed", async () => {
    const w = await claimWorld();
    w.failOnce("authUser", "update");

    await expect(claimByConfirmLink(w)).rejects.toThrow("authUser.update failed");
    expect(w.users.get("u0")?.email_verified_at).toBeNull();

    await expect(claimByConfirmLink(w, 1)).resolves.toEqual({ ok: true }); // the 2nd of 3 confirm mails this hour

    expect(w.outbox).toHaveLength(2);
    expectAccessCut(w);
    expectDataKept(w);
  });
});
