import { afterEach, describe, expect, it, vi } from "vitest";

import { clearEmailLoginCounter, loginCheck } from "@/lib/login-throttle";
import { TURNSTILE_VERIFY_URL } from "@/lib/turnstile";

import { reachCeiling, turnstile } from "./helpers/login-ceiling";
import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * Strangers keep typing a known address from many places. Past the per-address ceiling a passed Turnstile
 * check lets an attempt go on to the password check; the per-connection limits still hold.
 */

const OWNER = "jo@example.com";
const HOME = "198.51.100.9";

type MemoryDb = ReturnType<typeof memoryRateLimit>;

const check = (db: MemoryDb, ip: string, captchaToken?: string, email = OWNER) =>
  loginCheck(db as never, { email, ip, captchaToken });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("past the per-address ceiling with Turnstile on", () => {
  it("asks the 101st attempt for the robot check, without calling Cloudflare", async () => {
    const cloudflare = turnstile("set");
    const db = memoryRateLimit();
    expect(await reachCeiling(db, OWNER)).toEqual(Array(100).fill("ok"));
    expect(await check(db, HOME)).toBe("captcha");
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it("lets a token that Cloudflare confirms go on", async () => {
    const cloudflare = turnstile("set");
    const db = memoryRateLimit();
    await reachCeiling(db, OWNER);
    expect(await check(db, HOME, "good-token")).toBe("ok");
    expect(cloudflare).toHaveBeenCalledTimes(1);
    const [url, init] = cloudflare.mock.calls[0];
    expect(url).toBe(TURNSTILE_VERIFY_URL);
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(init.body.get("response")).toBe("good-token");
    expect(init.body.get("remoteip")).toBeNull();
  });

  it("asks again when Cloudflare rejects the token", async () => {
    turnstile("set", false);
    const db = memoryRateLimit();
    await reachCeiling(db, OWNER);
    expect(await check(db, HOME, "bad-token")).toBe("captcha");
  });

  it("forgets the address count when it is cleared", async () => {
    turnstile("set");
    const db = memoryRateLimit();
    await reachCeiling(db, OWNER);
    expect(await check(db, HOME)).toBe("captcha");
    await clearEmailLoginCounter(db as never, OWNER);
    expect(db.rows.has(`login:email:${OWNER}`)).toBe(false);
    expect(await check(db, HOME)).toBe("ok");
  });
});

describe("Turnstile gets the attempt's address, not its limit key", () => {
  const BLOCK = "2001:db8:1::/48";

  it("sends the full IPv6 address while the login:ip key stays the /48", async () => {
    const cloudflare = turnstile("set");
    const db = memoryRateLimit();
    await reachCeiling(db, OWNER);
    const attempt = { email: OWNER, ip: BLOCK, address: "2001:db8:1:2:3:4:5:6", captchaToken: "good-token" };
    expect(await loginCheck(db as never, attempt)).toBe("ok");
    expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(cloudflare.mock.calls[0][1].body.get("remoteip")).toBe("2001:db8:1:2:3:4:5:6");
    expect(db.rows.has("login:ip:2001:db8:1::/48")).toBe(true);
  });

  it("sends no remoteip when the attempt has no address", async () => {
    const cloudflare = turnstile("set");
    const db = memoryRateLimit();
    await reachCeiling(db, OWNER);
    const attempt = { email: OWNER, ip: BLOCK, address: null, captchaToken: "good-token" };
    expect(await loginCheck(db as never, attempt)).toBe("ok");
    expect(cloudflare).toHaveBeenCalledTimes(1);
    expect(cloudflare.mock.calls[0][1].body.get("remoteip")).toBeNull();
  });
});

describe("the limits a token cannot pass", () => {
  it("refuses past the ceiling while Turnstile is off, token or not", async () => {
    const cloudflare = turnstile("unset");
    const db = memoryRateLimit();
    await reachCeiling(db, OWNER);
    expect(await check(db, HOME, "good-token")).toBe("refused");
    expect(await check(db, "198.51.100.10")).toBe("refused");
    expect(cloudflare).not.toHaveBeenCalled();
  });

  it("refuses the 11th try from one connection at one address", async () => {
    turnstile("set");
    const db = memoryRateLimit();
    for (let i = 0; i < 10; i++) expect(await check(db, HOME)).toBe("ok");
    expect(await check(db, HOME, "good-token")).toBe("refused");
  });

  it("refuses the 41st address tried from one connection", async () => {
    turnstile("set");
    const db = memoryRateLimit();
    for (let i = 0; i < 40; i++) expect(await check(db, HOME, undefined, `user${i}@example.com`)).toBe("ok");
    expect(await check(db, HOME, "good-token", "user40@example.com")).toBe("refused");
  });
});
