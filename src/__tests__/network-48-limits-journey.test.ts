import { hash } from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

import { WRITES_PER_ANON_IP } from "@/lib/request-limits";
import { passwordSignIn } from "@/server/password-signin";

import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * Someone holding a whole IPv6 /48 hops across its /64s. Wrong-password guesses and signed-out tRPC writes from
 * anywhere in that /48 still share one budget, while ctx.ip (read by the other limits) stays on the /64.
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
