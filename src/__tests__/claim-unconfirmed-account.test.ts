import { compare } from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

import { sessionStillValid } from "@/lib/session-version";
import { NO_PASSWORD_HASH } from "@/lib/social-login";
import { confirmLinkNeedsPassword } from "@/server/account-claim";
import { authenticateMcp } from "@/server/mcp/auth";
import { passwordSignIn } from "@/server/password-signin";
import { LINK_PROBLEM } from "@/server/routers/account-shared";
import { resolveSocialUser } from "@/server/social-signin";
import { activeMembership } from "@/server/team";

import { claimWorld, TIMESHEET_LINK } from "./helpers/claim-world";
import { tokenIn } from "./helpers/email-world";

/**
 * Jo registers with a password, logs time, connects apps and shares links before confirming the address. Whoever then
 * proves they own jo@example.com (a password reset, the confirm link, GitHub or Google) cuts off every old session, MCP
 * token, OAuth code, team member, timesheet link and invoice link, ends the old password, and keeps every client,
 * project, entry and invoice. Only Jo, confirming while signed in, keeps the password and the links. A claim that breaks
 * part-way is finished by the next claim with a new link.
 */

// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({ CredentialsSignin: class CredentialsSignin extends Error {} }));

type World = Awaited<ReturnType<typeof claimWorld>>;
const EMAIL = "jo@example.com";
const OLD_PASSWORD = "old-password";
const NEW_PASSWORD = "a-brand-new-password";
const PROVIDERS = ["github", "google"] as const;
const CHOOSE_ONE = "Choose a new password to confirm this email address.";
const CONFIRMED = { email_verified_at: new Date("2026-12-01T00:00:00Z") };

const u0 = (w: World) => w.users.get("u0");
const passwordIs = (w: World, password: string) => compare(password, u0(w)?.password_hash ?? "");
const linkRows = (w: World) => [...w.timesheetShares, ...w.invoiceLinks];

function expectDataKept(w: World) {
  expect(Object.values(w.data).map((table) => table.rows.length)).toEqual([1, 1, 2, 1]);
  for (const table of Object.values(w.data)) {
    expect(table.deleteMany).not.toHaveBeenCalled();
    expect(table.updateMany).not.toHaveBeenCalled();
  }
}

const expectLinksEnded = (w: World) =>
  expect(linkRows(w).map((link) => typeof link.revoked_at)).toEqual(["number", "number"]);
const expectLinksOpen = (w: World) => expect(linkRows(w).map((link) => link.revoked_at)).toEqual([null, null]);

/** Every way in other than the password and the links is gone, and the address is confirmed. */
function expectWaysInCut(w: World, version: number) {
  expect(w.apiTokens.map((t) => typeof t.revoked_at)).toEqual(["number", "number"]);
  expect(w.oauthCodes).toEqual([]);
  expect(w.teamMembers.map((m) => [m.id, typeof m.revoked_at, m.token_hash, m.expires_at])).toEqual([
    ["invite", "number", null, null],
    ["member", "number", null, null],
  ]);
  expect(u0(w)?.token_version).toBe(version);
  expect(sessionStillValid(0, u0(w)?.token_version)).toBe(false);
  expect(u0(w)?.email_verified_at).toBeInstanceOf(Date);
}

/** A claim is signed out once when it starts and once when it ends. */
function expectAccessCut(w: World, version = 2) {
  expectWaysInCut(w, version);
  expectLinksEnded(w);
}

const mcpWith = (w: World, secret: string) => authenticateMcp(w.prisma as never, `Bearer ${secret}`, null);
const oldPasswordSignIn = (w: World) =>
  passwordSignIn(w.prisma as never, { email: EMAIL, password: OLD_PASSWORD }, new Headers());

async function claimByReset(w: World, mail = 0) {
  await w.caller().account.requestPasswordReset({ email: EMAIL });
  return w.caller().account.resetPassword({ token: tokenIn(w.outbox[mail]), newPassword: NEW_PASSWORD });
}

/** The token of a confirm link Jo asks for. */
async function confirmToken(w: World, mail = 0) {
  await w.caller({ userId: "u0" }).account.sendVerification();
  return tokenIn(w.outbox[mail]);
}

async function claimByConfirmLink(w: World, mail = 0) {
  const token = await confirmToken(w, mail);
  return w.caller().account.verifyEmail({ token, newPassword: NEW_PASSWORD });
}

async function confirmSignedIn(w: World, mail = 0) {
  const token = await confirmToken(w, mail);
  return w.caller({ userId: "u0" }).account.verifyEmail({ token });
}

const claimBy = (w: World, provider: (typeof PROVIDERS)[number]) =>
  resolveSocialUser(w.prisma as never, {
    provider,
    providerId: `${provider}-1`,
    emails: [{ email: EMAIL, primary: true, verified: true }],
  });

describe("claiming a never-confirmed account", () => {
  it("by the confirm link, signed out: a new password, the shared links end, all data stays", async () => {
    const w = await claimWorld();

    await expect(claimByConfirmLink(w)).resolves.toEqual({ ok: true, passwordChanged: true });

    expect(await passwordIs(w, OLD_PASSWORD)).toBe(false);
    expect(await passwordIs(w, NEW_PASSWORD)).toBe(true);
    expectAccessCut(w);
    expectDataKept(w);
    await expect(w.caller().timesheetShare.approve({ token: TIMESHEET_LINK, name: "Ann" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "This link isn't available any more.",
    });
  });

  it("by password reset: old sessions, tokens and links die, all data stays", async () => {
    const w = await claimWorld();
    expect(await mcpWith(w, w.mcpSecret)).toMatchObject({ ok: true }); // the old token worked before the claim

    await expect(claimByReset(w)).resolves.toEqual({ ok: true });

    expectDataKept(w);
    expectAccessCut(w);
    expect(await mcpWith(w, w.mcpSecret)).toMatchObject({ ok: false, status: 401 });
    expect(await passwordIs(w, NEW_PASSWORD)).toBe(true);
  });

  it("by password reset: a member the first sign-up let in loses access to the owner's clients", async () => {
    const w = await claimWorld();
    expect(await activeMembership(w.prisma as never, "m1", "member")).toMatchObject({ clientIds: ["c1"] });

    await claimByReset(w);

    expect(w.teamMembers.find((m) => m.id === "member")?.revoked_at).toEqual(expect.any(Number));
    await expect(activeMembership(w.prisma as never, "m1", "member")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it.each(PROVIDERS)("by a %s sign-in on the same address: access and links end, data stays", async (provider) => {
    const w = await claimWorld();

    const result = await claimBy(w, provider);

    expect(result).toMatchObject({ ok: true, user: { id: "u0", token_version: 2 }, created: false });
    expectDataKept(w);
    expectAccessCut(w);
  });

  it.each([
    ["a password reset", claimByReset],
    ["the confirm link", claimByConfirmLink],
    ["a GitHub sign-in", (w: World) => claimBy(w, "github")],
    ["a Google sign-in", (w: World) => claimBy(w, "google")],
  ] as const)("by %s: the old password and session are dead before the links end", async (_way, claim) => {
    const w = await claimWorld();
    const seen: unknown[] = [];
    for (const table of Object.values(w.links)) {
      const write = table.updateMany.getMockImplementation();
      table.updateMany.mockImplementationOnce(async (args) => {
        seen.push([await oldPasswordSignIn(w), sessionStillValid(0, u0(w)?.token_version)]);
        return write ? write(args) : { count: 0 };
      });
    }
    expect(await oldPasswordSignIn(w)).toMatchObject({ id: "u0", tv: 0 });

    await claim(w);

    expect(seen).toEqual([
      [null, false],
      [null, false],
    ]);
    expectLinksEnded(w);
  });

  it("leaves an already-confirmed account's invites, members, tokens and links alone", async () => {
    const w = await claimWorld(CONFIRMED);

    await expect(claimByReset(w)).resolves.toEqual({ ok: true });

    expect(w.teamMembers.map((m) => m.revoked_at)).toEqual([null, null]);
    expect(w.prisma.apiToken.updateMany).not.toHaveBeenCalled();
    expect(w.prisma.teamMember.updateMany).not.toHaveBeenCalled();
    expect(w.prisma.oauthCode.deleteMany).not.toHaveBeenCalled();
    expectLinksOpen(w);
    expect(u0(w)?.token_version).toBe(1); // a reset still signs every device out, as before
  });

  it.each(PROVIDERS)("leaves a confirmed account's links open after a %s sign-in", async (provider) => {
    const w = await claimWorld(CONFIRMED);
    expect(await claimBy(w, provider)).toMatchObject({ ok: true });
    expectLinksOpen(w);
  });
});

describe("the confirm link", () => {
  it("signed in to this account: the password and the links stay, every other way in ends", async () => {
    const w = await claimWorld();
    const passwordBefore = u0(w)?.password_hash;

    await expect(confirmSignedIn(w)).resolves.toEqual({ ok: true, passwordChanged: false });

    expect(u0(w)?.password_hash).toBe(passwordBefore);
    expectLinksOpen(w);
    expectWaysInCut(w, 2);
    expectDataKept(w);
  });

  it.each([
    ["signed out", undefined],
    ["signed in to another account", "u9"],
  ])("%s: asks for a new password first and keeps the link for it", async (_who, userId) => {
    const w = await claimWorld();
    const token = await confirmToken(w);
    const before = { ...u0(w) };

    await expect(w.caller({ userId }).account.verifyEmail({ token })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: CHOOSE_ONE,
    });

    expect(u0(w)).toEqual(before);
    expect([...w.tokens.values()].map((t) => t.used_at)).toEqual([null]);
    expectLinksOpen(w);
    await expect(w.caller({ userId }).account.verifyEmail({ token, newPassword: NEW_PASSWORD })).resolves.toEqual({
      ok: true,
      passwordChanged: true,
    });
    expectAccessCut(w);
  });

  it("refuses a password under 8 characters before anything is written", async () => {
    const w = await claimWorld();
    const token = await confirmToken(w);

    await expect(w.caller().account.verifyEmail({ token, newPassword: "short" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });

    expect(w.prisma.authUser.update).not.toHaveBeenCalled();
    expect(w.prisma.authUser.updateMany).not.toHaveBeenCalled();
    await expect(w.caller().account.verifyEmail({ token, newPassword: NEW_PASSWORD })).resolves.toMatchObject({
      ok: true,
    });
  });

  it("of an already confirmed account needs no password and does not use one that is sent", async () => {
    const w = await claimWorld();
    const token = await confirmToken(w);
    Object.assign(u0(w) ?? {}, CONFIRMED);
    const passwordBefore = u0(w)?.password_hash;

    await expect(w.caller().account.verifyEmail({ token, newPassword: NEW_PASSWORD })).resolves.toEqual({
      ok: true,
      passwordChanged: false,
    });

    expect(u0(w)?.password_hash).toBe(passwordBefore);
    expectLinksOpen(w);
  });

  it("asks for a password only for a live link of an unconfirmed account that is not signed in", async () => {
    const w = await claimWorld();
    const token = await confirmToken(w);
    const needs = (link: string, userId?: string) => confirmLinkNeedsPassword(w.prisma as never, link, userId);

    expect(await needs(token)).toBe(true);
    expect(await needs(token, "u9")).toBe(true);
    expect(await needs(token, "u0")).toBe(false);
    expect(await needs("no-such-link-token-anywhere")).toBe(false);
    expect([...w.tokens.values()].map((t) => t.used_at)).toEqual([null]);
    expect(w.prisma.emailToken.updateMany).not.toHaveBeenCalled();
    expect(w.prisma.authUser.update).not.toHaveBeenCalled();
    expect(w.prisma.authUser.updateMany).not.toHaveBeenCalled();

    for (const [id, row] of w.tokens) w.tokens.set(id, { ...row, expires_at: 1 });
    expect(await needs(token)).toBe(false); // expired

    const confirmed = await claimWorld();
    const stillLive = await confirmToken(confirmed);
    Object.assign(u0(confirmed) ?? {}, CONFIRMED);
    expect(await confirmLinkNeedsPassword(confirmed.prisma as never, stillLive, undefined)).toBe(false);
  });
});

describe("a claim that fails part-way", () => {
  it("is finished by a reset with a new link; the used link is refused", async () => {
    const w = await claimWorld();
    w.failOnce("teamMember", "updateMany");

    await expect(claimByReset(w)).rejects.toThrow("teamMember.updateMany failed");
    expect(u0(w)?.email_verified_at).toBeNull();
    await expect(
      w.caller().account.resetPassword({ token: tokenIn(w.outbox[0]), newPassword: NEW_PASSWORD }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: LINK_PROBLEM });

    await expect(claimByReset(w, 1)).resolves.toEqual({ ok: true }); // the 2nd of 20 reset mails this hour

    expectAccessCut(w, 3);
    expectDataKept(w);
  });

  const failures = [
    ["ending the timesheet links", "timesheetShare", "updateMany"],
    ["ending the invoice links", "invoiceLink", "updateMany"],
    ["the last write", "authUser", "update"],
  ] as const;

  it.each(failures)("on %s leaves no password, and a reset finishes it", async (_step, table, method) => {
    const w = await claimWorld();
    w.failOnce(table, method);

    await expect(claimByConfirmLink(w)).rejects.toThrow(`${table}.${method} failed`);
    expect(u0(w)?.email_verified_at).toBeNull();
    expect(u0(w)?.password_hash).toBe(NO_PASSWORD_HASH);

    await expect(claimByReset(w, 1)).resolves.toEqual({ ok: true });
    expectAccessCut(w, 3);
    expectDataKept(w);
  });

  it.each(failures)("on %s leaves no password, and a GitHub sign-in finishes it", async (_step, table, method) => {
    const w = await claimWorld();
    w.failOnce(table, method);

    await expect(claimByConfirmLink(w)).rejects.toThrow(`${table}.${method} failed`);
    expect(u0(w)?.password_hash).toBe(NO_PASSWORD_HASH);

    expect(await claimBy(w, "github")).toMatchObject({ ok: true });
    expectAccessCut(w, 3);
    expectDataKept(w);
  });

  it("signed in, on the last write: keeps the password and is finished by a new confirm link", async () => {
    const w = await claimWorld();
    const passwordBefore = u0(w)?.password_hash;
    w.failOnce("authUser", "update");

    await expect(confirmSignedIn(w)).rejects.toThrow("authUser.update failed");
    expect(u0(w)?.email_verified_at).toBeNull();

    // The 2nd of 3 confirm mails this hour: it still sends while the address is unconfirmed.
    await expect(confirmSignedIn(w, 1)).resolves.toEqual({ ok: true, passwordChanged: false });

    expect(w.outbox).toHaveLength(2);
    expect(u0(w)?.password_hash).toBe(passwordBefore);
    expectLinksOpen(w);
    expectWaysInCut(w, 3);
    expectDataKept(w);
  });
});
