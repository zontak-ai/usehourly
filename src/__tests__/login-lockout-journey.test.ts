import { CredentialsSignin } from "next-auth";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LOGIN_PER_EMAIL } from "@/lib/rate-limit";
import { passwordSignIn } from "@/server/password-signin";

import { emailWorld, resetUser, tokenIn } from "./helpers/email-world";
import { turnstile } from "./helpers/login-ceiling";

/**
 * Strangers send 100 wrong passwords for one address, each from a different connection. The owner is not
 * locked out: a passed robot check lets them in, and so does a password reset.
 */

// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({
  CredentialsSignin: class CredentialsSignin extends Error {
    code = "credentials";
  },
}));

const OWNER = "jo@example.com";
const HOME = "198.51.100.9";
const COUNTER = `login:email:${OWNER}`;
const NEW_PASSWORD = "a-brand-new-password";
const SIGNED_IN = { id: "u1", name: "Jo", email: OWNER, tv: 0 };

type World = ReturnType<typeof emailWorld>;

/** The same call the Credentials provider's `authorize` makes. A null `ip` sends no cf-connecting-ip. */
const signIn = (w: World, credentials: Record<string, string>, ip: string | null = HOME) =>
  passwordSignIn(w.prisma as never, credentials, new Headers(ip === null ? {} : { "cf-connecting-ip": ip }));

const right = { email: OWNER, password: "old-password" };

async function guessedAt() {
  const w = emailWorld([await resetUser("u1")]);
  for (let i = 0; i < LOGIN_PER_EMAIL.limit; i++) {
    expect(await signIn(w, { email: OWNER, password: "wrong-guess" }, `192.0.2.${i + 1}`)).toBeNull();
  }
  expect(w.rateLimits.get(COUNTER)?.count).toBe(100);
  return w;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("100 wrong passwords for one address, then the owner signs in", () => {
  it("asks for the robot check when the right password comes without a token", async () => {
    const cloudflare = turnstile("set");
    const w = await guessedAt();
    const error = await signIn(w, right).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(CredentialsSignin);
    expect(error).toMatchObject({ code: "captcha" });
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it("signs the owner in with the right password and a passing token", async () => {
    const cloudflare = turnstile("set");
    const w = await guessedAt();
    expect(await signIn(w, { ...right, captcha: "good-token" })).toEqual(SIGNED_IN);
    expect(cloudflare).toHaveBeenCalledTimes(1);
    const sent = cloudflare.mock.calls[0][1].body;
    expect(sent.get("response")).toBe("good-token");
    expect(sent.get("remoteip")).toBe(HOME);
  });

  it("sends the full IPv6 address to the robot check and counts its /48", async () => {
    const cloudflare = turnstile("set");
    const w = await guessedAt();
    const address = "2001:db8:1:2:3:4:5:6";
    expect(await signIn(w, { ...right, captcha: "good-token" }, address)).toEqual(SIGNED_IN);
    expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(cloudflare.mock.calls[0][1].body.get("remoteip")).toBe(address);
    expect(w.rateLimits.has("login:ip:2001:db8:1::/48")).toBe(true);
    expect(w.rateLimits.has(`login:ip:${address}`)).toBe(false);
  });

  it("sends the robot check no address when the request has none", async () => {
    const cloudflare = turnstile("set");
    const w = await guessedAt();
    expect(await signIn(w, { ...right, captcha: "good-token" }, null)).toEqual(SIGNED_IN);
    expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(cloudflare.mock.calls[0][1].body.get("remoteip")).toBeNull();
  });

  it("starts the count at 0 after a password reset, so no robot check is needed", async () => {
    const cloudflare = turnstile("set");
    const w = await guessedAt();
    await w.caller().account.requestPasswordReset({ email: OWNER });
    await expect(
      w.caller().account.resetPassword({ token: tokenIn(w.outbox[0]), newPassword: NEW_PASSWORD }),
    ).resolves.toEqual({ ok: true });
    expect(w.rateLimits.has(COUNTER)).toBe(false);
    // The reset raised the token version, which signs older sessions out: twice for a never-confirmed account.
    expect(await signIn(w, { email: OWNER, password: NEW_PASSWORD })).toEqual({ ...SIGNED_IN, tv: 2 });
    expect(cloudflare).not.toHaveBeenCalled();
  });
});
