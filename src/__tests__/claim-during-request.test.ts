import type { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

import { NO_PASSWORD_HASH } from "@/lib/social-login";
import { passwordSignIn } from "@/server/password-signin";
import { resolveSocialUser } from "@/server/social-signin";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";
import { authorizeParams, type fakeDb, register } from "./helpers/oauth-world";

/**
 * A request from an ended session makes no link, token or code, and changes no password. The session is ended by the
 * owner of jo@x.invalid claiming u1 (a Google sign-in). The real procedures run over the real Prisma client on a
 * migrated SQLite standing in for D1.
 */

// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({ CredentialsSignin: class CredentialsSignin extends Error {} }));

const OLD_PASSWORD = "an-old-password";
const NEW_PASSWORD = "a-newer-password";
const WEEK = { from: "2026-10-01", to: "2026-10-07" };
const ENDED = { code: "UNAUTHORIZED" };

/** The real client, running `act` just before the first `model.method` call. */
function before(prisma: PrismaClient, model: keyof PrismaClient, method: string, act: () => Promise<unknown>) {
  let isDone = false;
  const table = prisma[model] as unknown as Record<string, (args: unknown) => Promise<unknown>>;
  const wrapped = new Proxy(table, {
    get: (target, name) => {
      if (name !== method) return Reflect.get(target, name);
      return async (args: unknown) => {
        if (!isDone) {
          isDone = true;
          await act();
        }
        return target[method](args);
      };
    },
  });
  return new Proxy(prisma, { get: (target, name) => (name === model ? wrapped : Reflect.get(target, name)) });
}

function world() {
  const w = sqliteWorld();
  const claim = async () => {
    const result = await resolveSocialUser(w.prisma, {
      provider: "google",
      providerId: "sub-1",
      emails: [{ email: "jo@x.invalid", primary: true, verified: true }],
    });
    expect(result).toMatchObject({ ok: true, user: { id: "u1" } });
  };
  /** A session of u1 that the claim ends just before its request reaches `model.method`. */
  const endedAt = (model: keyof PrismaClient, method: string) =>
    w.callerFor("u1", before(w.prisma, model, method, claim), 0);
  const rows = (table: "timesheet_shares" | "invoice_links" | "api_tokens" | "oauth_codes") =>
    w.db.prepare(`SELECT * FROM ${table}`).all() as { revoked_at?: number | null }[];
  const account = () => w.prisma.authUser.findUniqueOrThrow({ where: { id: "u1" } });
  const setPassword = async (password: string) =>
    w.db.prepare("UPDATE auth_users SET password_hash = ? WHERE id = 'u1'").run(await hash(password, 4));
  const signIn = (password: string) => passwordSignIn(w.prisma, { email: "jo@x.invalid", password }, new Headers());
  return { ...w, endedAt, rows, account, setPassword, signIn };
}

describe("a request from an ended session", () => {
  it("makes no timesheet link", async () => {
    const w = world();

    await expect(w.endedAt("timesheetShare", "create").timesheetShare.create(WEEK)).rejects.toMatchObject(ENDED);

    expect(w.rows("timesheet_shares").map((row) => typeof row.revoked_at)).toEqual(["number"]);
  });

  it("makes no invoice link", async () => {
    const w = world();

    await expect(w.endedAt("invoiceLink", "create").invoiceLink.create({ invoiceId: "inv1" })).rejects.toMatchObject(
      ENDED,
    );

    expect(w.rows("invoice_links").map((row) => typeof row.revoked_at)).toEqual(["number"]);
  });

  it("changes no password", async () => {
    const w = world();
    await w.setPassword(OLD_PASSWORD);

    await expect(
      w
        .endedAt("authUser", "updateMany")
        .account.changePassword({ currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
    ).rejects.toMatchObject(ENDED);

    expect((await w.account()).password_hash).toBe(NO_PASSWORD_HASH);
    expect(await w.signIn(NEW_PASSWORD)).toBeNull();
  });

  it("stores no access token", async () => {
    const w = world();

    await expect(
      w.endedAt("authUser", "findUnique").account.createApiToken({ name: "A", access: "write", expires: "never" }),
    ).rejects.toMatchObject(ENDED);

    expect(w.rows("api_tokens")).toEqual([]);
  });

  it("stores no consent code", async () => {
    const w = world();
    const clientId = await register({ prisma: w.prisma } as unknown as ReturnType<typeof fakeDb>);
    const params = await authorizeParams(clientId);

    await expect(
      w.endedAt("authUser", "findUnique").oauth.decide({ params, allow: true, access: "write" }),
    ).rejects.toMatchObject(ENDED);

    expect(w.rows("oauth_codes")).toEqual([]);
  });
});

describe("requests of a current session", () => {
  it("change the password", async () => {
    const w = world();
    await w.setPassword(OLD_PASSWORD);

    await expect(
      w.c.account.changePassword({ currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
    ).resolves.toEqual({ ok: true });

    expect(await w.signIn(NEW_PASSWORD)).toMatchObject({ id: "u1", tv: 1 });
  });

  it("share a timesheet over MCP on an account whose version has risen, and the link stays open", async () => {
    const w = world();
    w.db.exec("UPDATE auth_users SET token_version = 3 WHERE id = 'u1'");
    const made = await w
      .callerFor("u1", w.prisma, 3)
      .account.createApiToken({ name: "Claude", access: "write", expires: "never" });

    const answer = await callToolOverHttp(w.prisma, made.token, { tool: "share_timesheet", args: WEEK });

    expect(answer.isError).toBeFalsy();
    expect(w.rows("timesheet_shares").map((row) => row.revoked_at)).toEqual([null]);
  });
});
