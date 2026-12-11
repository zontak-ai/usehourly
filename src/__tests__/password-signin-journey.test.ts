import { hash } from "bcryptjs";
import { CredentialsSignin } from "next-auth";
import { afterEach, describe, expect, it, vi } from "vitest";

import { passwordSignIn } from "@/server/password-signin";

import { reachCeiling, turnstile } from "./helpers/login-ceiling";
import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * The owner of an address signs in with a password while strangers guess at it. Past the per-address ceiling
 * the sign-in asks for the robot check with the code "captcha", and a passed check lets the owner in.
 */

// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({
  CredentialsSignin: class CredentialsSignin extends Error {
    code = "credentials";
  },
}));

const OWNER = "jo@example.com";
const HOME = "198.51.100.9";
const PASSWORD = "correct horse battery";
const passwordHash = await hash(PASSWORD, 4);
const SIGNED_IN = { id: "user-1", name: "Jo", email: OWNER, tv: 3 };

function world() {
  const row = { id: "user-1", name: "Jo", email: OWNER, token_version: 3, password_hash: passwordHash };
  const findUnique = vi.fn(async ({ where }: { where: { email: string } }) => (where.email === OWNER ? row : null));
  return { ...memoryRateLimit(), authUser: { findUnique } };
}

const signIn = (db: ReturnType<typeof world>, credentials: Record<string, string>) =>
  passwordSignIn(db as never, credentials, new Headers({ "cf-connecting-ip": HOME }));

const right = { email: OWNER, password: PASSWORD };
const wrong = { email: OWNER, password: "not it" };

async function expectCaptcha(attempt: Promise<unknown>) {
  const error = await attempt.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(CredentialsSignin);
  expect(error).toMatchObject({ code: "captcha" });
}

async function pastCeiling() {
  const db = world();
  await reachCeiling(db, OWNER);
  return db;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("past the per-address ceiling", () => {
  it("answers 'captcha' without a token, before looking the account up", async () => {
    const cloudflare = turnstile("set");
    const db = await pastCeiling();
    await expectCaptcha(signIn(db, right));
    await expectCaptcha(signIn(db, { ...right, captcha: "" }));
    expect(cloudflare).not.toHaveBeenCalled();
    expect(db.authUser.findUnique).not.toHaveBeenCalled();
  });

  it("signs the owner in with a confirmed token and clears the address count", async () => {
    const cloudflare = turnstile("set");
    const db = await pastCeiling();
    expect(await signIn(db, { ...right, captcha: "good-token" })).toEqual(SIGNED_IN);
    expect(cloudflare.mock.calls[0][1].body.get("response")).toBe("good-token");
    expect(db.rows.has(`login:email:${OWNER}`)).toBe(false);
  });

  it("still refuses a wrong password that comes with a confirmed token", async () => {
    turnstile("set");
    const db = await pastCeiling();
    expect(await signIn(db, { ...wrong, captcha: "good-token" })).toBeNull();
  });

  it("answers 'captcha' again when Cloudflare rejects the token", async () => {
    turnstile("set", false);
    const db = await pastCeiling();
    await expectCaptcha(signIn(db, { ...right, captcha: "bad-token" }));
  });

  it("looks like a wrong password while Turnstile is off", async () => {
    turnstile("unset");
    const db = await pastCeiling();
    expect(await signIn(db, right)).toBeNull();
  });
});

describe("under the ceiling", () => {
  it("signs in on the right password only, with no robot check", async () => {
    const cloudflare = turnstile("set");
    const db = world();
    expect(await signIn(db, right)).toEqual(SIGNED_IN);
    expect(await signIn(db, wrong)).toBeNull();
    expect(await signIn(db, { email: "nobody@example.com", password: PASSWORD })).toBeNull();
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it("refuses the 11th try from one connection, even with the right password and a token", async () => {
    turnstile("set");
    const db = world();
    for (let i = 0; i < 10; i++) expect(await signIn(db, wrong)).toBeNull();
    expect(await signIn(db, { ...right, captcha: "good-token" })).toBeNull();
  });

  it("turns bad input away without touching the database", async () => {
    const db = world();
    expect(await signIn(db, { password: PASSWORD })).toBeNull();
    expect(await signIn(db, { email: OWNER, password: "x".repeat(201) })).toBeNull();
    for (const method of Object.values(db.rateLimit)) expect(method).not.toHaveBeenCalled();
    expect(db.authUser.findUnique).not.toHaveBeenCalled();
  });
});
