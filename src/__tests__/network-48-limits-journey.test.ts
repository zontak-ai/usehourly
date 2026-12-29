import { hash } from "bcryptjs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WRITES_PER_ANON_IP } from "@/lib/request-limits";
import { passwordSignIn } from "@/server/password-signin";
import { handleTrpc } from "@/server/trpc-handler";

import { turnstile } from "./helpers/login-ceiling";
import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * Someone holding a whole IPv6 /48 hops across its /64s. Wrong-password guesses and signed-out tRPC writes from
 * anywhere in that /48 still share one budget, while ctx.ip (read by the other limits) stays on the /64.
 * Sign-up sends Turnstile the full address while its limit keys stay on the network.
 */

// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({
  CredentialsSignin: class CredentialsSignin extends Error {
    code = "credentials";
  },
}));
const authMock = vi.hoisted(() => vi.fn());
const prismaMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: authMock }));
vi.mock("@/lib/prisma", () => ({ getPrisma: prismaMock }));

const { createContext } = await import("@/server/context");

const OWNER = "jo@example.com";
const PASSWORD = "correct horse battery";
const passwordHash = await hash(PASSWORD, 4);
const NETWORK = "2001:db8:1::/48";

function world() {
  const row = { id: "user-1", name: "Jo", email: OWNER, token_version: 3, password_hash: passwordHash };
  const findUnique = vi.fn(async ({ where }: { where: { email: string } }) => (where.email === OWNER ? row : null));
  return { ...memoryRateLimit(), authUser: { findUnique } };
}

const signIn = (db: ReturnType<typeof world>, password: string, address: string) =>
  passwordSignIn(db as never, { email: OWNER, password }, new Headers({ "cf-connecting-ip": address }));

/** Wrong passwords from 2001:db8:1:1::1 up to 2001:db8:1:<count>::1, one /64 each. */
async function guessWrong(db: ReturnType<typeof world>, count: number) {
  const answers: unknown[] = [];
  for (let i = 1; i <= count; i++) answers.push(await signIn(db, "not it", `2001:db8:1:${i.toString(16)}::1`));
  return answers;
}

describe("password sign-in from many /64s of one /48", () => {
  it("counts 10 wrong passwords from 10 /64s on one /48 login key", async () => {
    const db = world();
    expect(await guessWrong(db, 10)).toEqual(Array(10).fill(null));
    expect(db.authUser.findUnique).toHaveBeenCalledTimes(10); // the 10th guess still reached the password check
    expect(db.rows.get(`login:ip:${NETWORK}`)?.count).toBe(10);
    expect(db.rows.get(`login:pair:${OWNER}|${NETWORK}`)?.count).toBe(10);
    expect([...db.rows.keys()].filter((key) => key.includes("::/64"))).toEqual([]);
  });

  it("clears the same /48 pair key when the right password follows 9 wrong ones", async () => {
    const db = world();
    expect(await guessWrong(db, 9)).toEqual(Array(9).fill(null));
    expect(await signIn(db, PASSWORD, "2001:db8:1:ff::7")).toMatchObject({ email: OWNER });
    expect(db.rows.has(`login:pair:${OWNER}|${NETWORK}`)).toBe(false);
    expect(db.rows.has(`login:email:${OWNER}`)).toBe(false);
    expect(db.rows.get(`login:ip:${NETWORK}`)?.count).toBe(10);
  });
});

function signedOutWorld() {
  const db = memoryRateLimit();
  prismaMock.mockResolvedValue(db);
  authMock.mockResolvedValue(null);
  return db;
}

const write = (address: string) =>
  createContext(
    new Request("https://usehourly.app/api/trpc/entry.create?batch=1", {
      method: "POST",
      headers: { "cf-connecting-ip": address },
    }),
  );

describe("signed-out tRPC writes from many /64s of one /48", () => {
  it("stops 80 writes from 80 /64s at the per-connection limit of 60", async () => {
    const db = signedOutWorld();
    const codes: string[] = [];
    const codeOf = (err: { code: string }) => err.code;
    for (let i = 1; i <= 80; i++)
      codes.push(await write(`2001:db8:abcd:${i.toString(16)}::1`).then(() => "OK", codeOf));
    expect(codes.slice(0, WRITES_PER_ANON_IP.limit)).toEqual(Array(60).fill("OK"));
    expect(codes.slice(WRITES_PER_ANON_IP.limit)).toEqual(Array(20).fill("TOO_MANY_REQUESTS"));
    expect([...db.rows.keys()]).toEqual(["write:ip:2001:db8:abcd::/48"]);
  });

  it("keeps ctx.ip on the /64 for the limits that read it", async () => {
    signedOutWorld();
    expect((await write("2001:db8:abcd:5::9")).ip).toBe("2001:db8:abcd:5::/64");
  });

  it("keys an IPv4 caller by its address, as before", async () => {
    const db = signedOutWorld();
    await write("203.0.113.7");
    expect([...db.rows.keys()]).toEqual(["write:ip:203.0.113.7"]);
  });
});

/** A sign-up through the real context with the robot check on; `address` null sends no cf-connecting-ip. */
async function signUp(address: string | null) {
  const db = {
    ...memoryRateLimit(),
    authUser: { findUnique: vi.fn(async () => null), create: vi.fn(async () => ({ id: "user-2" })) },
  };
  prismaMock.mockResolvedValue(db);
  authMock.mockResolvedValue(null);
  const cloudflare = turnstile("set");
  const headers = new Headers({ "content-type": "application/json" });
  if (address !== null) headers.set("cf-connecting-ip", address);
  const req = new Request("https://usehourly.app/api/trpc/account.register", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Ada", email: "ada@example.com", password: "long enough", captcha: "good-token" }),
  });
  const res = await handleTrpc(req, () => createContext(req));
  expect(res.status).toBe(200);
  expect(cloudflare).toHaveBeenCalledTimes(1);
  return { db, sent: Object.fromEntries(cloudflare.mock.calls[0][1].body) };
}

describe("sign-up with the robot check on", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("sends an IPv6 caller's full address to Turnstile and keys its limits on the network", async () => {
    const address = "2001:db8:1:2:3:4:5:6";
    const { db, sent } = await signUp(address);
    expect(sent.remoteip).toBe(address);
    expect([...db.rows.keys()].sort()).toEqual(["register:2001:db8:1:2::/64", `write:ip:${NETWORK}`]);
  });

  it("sends an IPv4 caller's address to Turnstile", async () => {
    const { sent } = await signUp("203.0.113.7");
    expect(sent.remoteip).toBe("203.0.113.7");
  });

  it.each([
    ["no cf-connecting-ip", null],
    ["a cf-connecting-ip that is not an address", "not-an-ip"],
  ])("sends no remoteip with %s", async (_case, address) => {
    const { sent } = await signUp(address);
    expect(sent).not.toHaveProperty("remoteip");
  });
});
