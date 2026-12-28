import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import authConfig from "@/lib/auth.config";
import { sessionStillValid } from "@/lib/session-version";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { memoryRateLimit } from "./helpers/memory-rate-limit";

/** The cookies of one browser, as `next/headers` hands them to Auth.js. */
const browser = vi.hoisted(() => new Map<string, { value: string; options?: object }>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => browser.get(name),
    set: (name: string, value: string, options: object) => browser.set(name, { value, options }),
  }),
}));

describe("signing out other devices", () => {
  it("accepts a token that matches the account and refuses one from before a password change", () => {
    expect(sessionStillValid(3, 3)).toBe(true);
    expect(sessionStillValid(2, 3)).toBe(false); // password changed since this token was issued
    expect(sessionStillValid(4, 3)).toBe(false);
  });

  it("treats a token from before the counter existed as version 0", () => {
    expect(sessionStillValid(undefined, 0)).toBe(true);
    expect(sessionStillValid(undefined, 1)).toBe(false);
  });

  it("refuses everything for an account that no longer exists", () => {
    expect(sessionStillValid(0, null)).toBe(false);
    expect(sessionStillValid(0, undefined)).toBe(false);
  });

  it("bumps the version when the password changes, so every older token dies", async () => {
    const { hash } = await import("bcryptjs");
    const user = { id: "u1", password_hash: await hash("old-password", 4), token_version: 0 };
    const prisma = {
      ...memoryRateLimit(),
      authUser: {
        findUnique: vi.fn(async () => ({ ...user })),
        updateMany: vi.fn(async ({ data }: { data: { password_hash: string; token_version: object } }) => {
          user.password_hash = data.password_hash;
          return { count: 1 };
        }),
      },
    };
    const caller = createCallerFactory(appRouter)({
      session: { user: { id: "u1" }, expires: "" },
      prisma: prisma as never,
    });

    // wrong current password: nothing is touched
    await expect(
      caller.account.changePassword({ currentPassword: "nope", newPassword: "brand-new-password" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prisma.authUser.updateMany).not.toHaveBeenCalled();

    await caller.account.changePassword({ currentPassword: "old-password", newPassword: "brand-new-password" });
    const data = prisma.authUser.updateMany.mock.calls[0][0].data;
    expect(data.token_version).toEqual({ increment: 1 });
    expect(data.password_hash).toMatch(/^\$2[aby]\$/);
  });

  it("signs out everywhere with one bump, and only for a signed-in user", async () => {
    const prisma = { authUser: { update: vi.fn(async () => ({ id: "u1" })) } };
    const signedIn = createCallerFactory(appRouter)({
      session: { user: { id: "u1" }, expires: "" },
      prisma: prisma as never,
    });
    await signedIn.account.signOutEverywhere();
    expect(prisma.authUser.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { token_version: { increment: 1 } },
    });

    const anon = createCallerFactory(appRouter)({ session: null, prisma: prisma as never });
    await expect(anon.account.signOutEverywhere()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(prisma.authUser.update).toHaveBeenCalledTimes(1);
  });
});

describe("signing out of one browser", () => {
  const NOW = Date.UTC(2026, 11, 28, 12);
  const MARK = "signed_out_at";
  type Token = Record<string, unknown>;
  type JwtParams = Parameters<typeof authConfig.callbacks.jwt>[0];

  // As Auth.js calls them: with a `user` at sign-in, without one on every later request.
  const signIn = async () => {
    const token = await authConfig.callbacks.jwt({ token: {}, user: { id: "u1", tv: 0 } } as unknown as JwtParams);
    if (!token) throw new Error("the sign-in was refused");
    return token;
  };
  const nextRequest = (token: Token) => authConfig.callbacks.jwt({ token: { ...token } } as unknown as JwtParams);
  const signOut = (token: Token) => authConfig.events.signOut({ token });
  const markTime = () => Number(browser.get(MARK)?.value);
  const putMark = (value: string) => browser.set(MARK, { value });

  beforeEach(() => {
    browser.clear();
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("ends a sign-in made before or at the mark, however late its token was renewed", async () => {
    const earlier = await signIn();
    vi.setSystemTime(NOW + 1000);
    const sameMoment = await signIn();
    await signOut(sameMoment);

    expect(markTime()).toBe(NOW + 1000);
    const renewedLater = { ...earlier, iat: (NOW + 60_000) / 1000 };
    await expect(nextRequest(renewedLater)).resolves.toBeNull();
    await expect(nextRequest(sameMoment)).resolves.toBeNull();
  });

  it("ends the sign-in also when the mark in the browser is ahead of this server's clock", async () => {
    putMark(String(NOW + 5000));
    const token = await signIn();
    await signOut(token);
    await expect(nextRequest(token)).resolves.toBeNull();
  });

  it("ends a sign-in from a server whose clock is ahead of the one that signs out", async () => {
    vi.setSystemTime(NOW + 60_000);
    const token = await signIn();
    vi.setSystemTime(NOW);
    await signOut(token);
    await expect(nextRequest(token)).resolves.toBeNull();
  });

  it("never moves the mark back", async () => {
    const earlier = await signIn();
    putMark(String(NOW + 5000));
    await signOut(earlier);
    expect(markTime()).toBe(NOW + 5000);
  });

  it("keeps a session without a sign-in time until a sign-out, which marks the current time", async () => {
    const old = { id: "u1", tv: 0 };
    await expect(nextRequest(old)).resolves.toEqual(old);
    await signOut(old);
    expect(markTime()).toBe(NOW);
    await expect(nextRequest(old)).resolves.toBeNull();
  });

  it.each([0, 5000])("accepts a new sign-in while the mark stays (mark %i ms ahead of the clock)", async (ahead) => {
    const earlier = await signIn();
    await signOut(earlier);
    putMark(String(NOW + ahead));

    const later = await signIn();

    await expect(nextRequest(later)).resolves.toEqual(later);
    await expect(nextRequest(earlier)).resolves.toBeNull();
    expect(markTime()).toBe(NOW + ahead);
  });

  it("counts an unreadable mark as a sign-out now, logs it, and lets the next sign-in replace it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const earlier = await signIn();
    putMark("not-a-time");
    vi.setSystemTime(NOW + 1000);

    await expect(nextRequest(earlier)).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("sign_out_mark_unreadable"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining(MARK));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining("not-a-time"));

    const later = await signIn();
    expect(browser.get(MARK)?.value).toMatch(/^\d+$/);
    vi.setSystemTime(NOW + 2000);
    await expect(nextRequest(later)).resolves.toEqual(later);
    await expect(nextRequest(earlier)).resolves.toBeNull();
  });

  it.each([
    ["https://usehourly.app", true],
    ["http://localhost:3028", false],
  ])("keeps the mark from scripts, for longer than a session (%s)", async (address, secure) => {
    vi.stubEnv("AUTH_URL", address);
    await signOut(await signIn());

    const options = browser.get(MARK)?.options;
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", secure });
    expect(options).toHaveProperty("maxAge", authConfig.session.maxAge + 24 * 60 * 60);
  });
});
