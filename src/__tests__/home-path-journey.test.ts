import { hash } from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

import DashboardPage from "@/app/(main)/dashboard/page";
import { HOME_TOKENS, homePathFor } from "@/server/home-path";
import { exchangeCode } from "@/server/oauth";

import { sqliteWorld } from "./billed-world";
import { approve, type fakeDb, register, tokenRequest } from "./helpers/oauth-world";

const browser = vi.hoisted(() => {
  class Redirected extends Error {
    constructor(readonly to: string) {
      super(`redirected to ${to}`);
    }
  }
  return { Redirected, session: null as unknown, prisma: null as unknown };
});

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new browser.Redirected(to);
  },
}));
vi.mock("@/lib/auth", () => ({ auth: async () => browser.session }));
vi.mock("@/lib/prisma", () => ({ getPrisma: async () => browser.prisma }));

/**
 * Where a signed-in account lands (issue 878): on Inbox when a connected agent can draft for it, else on the month page
 * as before. The real /dashboard page, token procedures and OAuth connect run over a migrated SQLite standing in for D1.
 */

const INBOX = "/dashboard/inbox";
const MONTH = "/dashboard/month";
const PASSWORD = "an-old-password";

function world() {
  const w = sqliteWorld();
  /** Opens /dashboard with a session of `tokenVersion` and answers with the address it sends to. */
  const landsOn = async (userId: string | null = "u1", tokenVersion = 0) => {
    browser.prisma = w.prisma;
    browser.session = userId === null ? null : { user: { id: userId, tv: tokenVersion } };
    const left = await DashboardPage().catch((e: unknown) => e);
    if (left instanceof browser.Redirected) return left.to;
    throw left;
  };
  const makeToken = (access: "read" | "write" = "write", userId = "u1", tv = 0) =>
    w.callerFor(userId, w.prisma, tv).account.createApiToken({ name: "Claude", access, expires: "90d" });
  /** An app signs in to connect, and gets the access the person picked. */
  const connectApp = async (access: "read" | "write") => {
    const db = { prisma: w.prisma, user: { token_version: 0 } } as unknown as ReturnType<typeof fakeDb>;
    const clientId = await register(db);
    const { code } = await approve(db, clientId, access);
    const answer = await exchangeCode(w.prisma, tokenRequest(clientId, code), null);
    if ("error" in answer) throw new Error(answer.error_description);
  };
  return { ...w, landsOn, makeToken, connectApp };
}

describe("where /dashboard sends an account", () => {
  it("to the month page without a token, and to Inbox once a write token is made by hand", async () => {
    const w = world();
    expect(await w.landsOn()).toBe(MONTH);
    await w.makeToken();
    expect(await w.landsOn()).toBe(INBOX);
  });

  it("to Inbox after an app connects with write access, not after one that may only read", async () => {
    const w = world();
    await w.connectApp("read");
    expect(await w.landsOn()).toBe(MONTH);
    await w.connectApp("write");
    expect(await w.landsOn()).toBe(INBOX);
  });

  it("to the month page with only a read-only token made by hand", async () => {
    const w = world();
    await w.makeToken("read");
    expect(await w.landsOn()).toBe(MONTH);
  });

  it("to the month page again once the token is revoked or deleted, and to Inbox while another still works", async () => {
    const w = world();
    const [first, second] = [await w.makeToken(), await w.makeToken()];
    await w.c.account.revokeApiToken({ id: first.id });
    expect(await w.landsOn()).toBe(INBOX);
    await w.c.account.deleteApiToken({ id: second.id });
    expect(await w.landsOn()).toBe(MONTH);
  });

  it("to the month page from the second the token expires", async () => {
    const w = world();
    const { id, expires_at } = await w.makeToken();
    if (expires_at === null) throw new Error("the token has no expiry");
    const user = await w.prisma.authUser.findUniqueOrThrow({
      where: { id: "u1" },
      select: { token_version: true, api_tokens: HOME_TOKENS },
    });
    expect(homePathFor(user, expires_at - 1)).toBe(INBOX);
    expect(homePathFor(user, expires_at)).toBe(MONTH);

    w.db.prepare("UPDATE api_tokens SET expires_at = 1 WHERE id = ?").run(id);
    expect(await w.landsOn()).toBe(MONTH);
  });

  it("to the month page after a password change, which signs every token out", async () => {
    const w = world();
    w.db.prepare("UPDATE auth_users SET password_hash = ? WHERE id = 'u1'").run(await hash(PASSWORD, 4));
    await w.makeToken();
    await w.c.account.changePassword({ currentPassword: PASSWORD, newPassword: "a-newer-password" });
    expect(await w.landsOn("u1", 1)).toBe(MONTH);
    await w.makeToken("write", "u1", 1); // from the session signed in with the new password
    expect(await w.landsOn("u1", 1)).toBe(INBOX);
  });

  it("by the account's own tokens only", async () => {
    const w = world();
    await w.makeToken("write", "u2");
    expect(await w.landsOn("u1")).toBe(MONTH);
    expect(await w.landsOn("u2")).toBe(INBOX);
  });

  it("to log in without a session, and out of a session that is no longer valid", async () => {
    const w = world();
    expect(await w.landsOn(null)).toBe("/auth/v2/login");
    expect(await w.landsOn("u1", 7)).toBe("/api/session-expired");
    expect(await w.landsOn("deleted-account")).toBe("/api/session-expired");
  });
});
