import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/oauth/register/route";
import { getPrisma } from "@/lib/prisma";

import { fakeDb, REDIRECT } from "./helpers/oauth-world";

vi.mock("@/lib/prisma", () => ({ getPrisma: vi.fn() }));

let db: ReturnType<typeof fakeDb>;

const post = (ip: string) =>
  POST(
    new Request("https://usehourly.app/api/oauth/register", {
      method: "POST",
      headers: { "cf-connecting-ip": ip },
      body: JSON.stringify({ client_name: "Claude", redirect_uris: [REDIRECT] }),
    }),
  );
const hitKeys = () => JSON.stringify(Object.values(db.raw.rateLimit).map((fn) => fn.mock.calls));

beforeEach(() => {
  db = fakeDb();
  vi.mocked(getPrisma).mockResolvedValue(db.prisma);
});

describe("OAuth registration limit per IPv6 /48", () => {
  it("shares 100 an hour over the /64s of one /48, and other /48s are not affected", async () => {
    for (let i = 0; i < 100; i++) expect((await post(`2001:db8:1:${i.toString(16)}::1`)).status).toBe(201);
    const refused = await post("2001:db8:1:ffff::1");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({
      error: "temporarily_unavailable",
      error_description: "Too many registrations. Try again later.",
    });
    expect(db.raw.oauthClient.create).toHaveBeenCalledTimes(100);
    expect((await post("2001:db8:2::1")).status).toBe(201);
  });

  it("keeps IPv4 at 20 an hour and never writes a /48 key for it", async () => {
    for (let i = 0; i < 20; i++) expect((await post("3.3.3.3")).status).toBe(201);
    expect((await post("3.3.3.3")).status).toBe(429);
    expect(hitKeys()).not.toContain("oauth-register48:");
  });

  it("counts an IPv4-mapped address on its IPv4 key only", async () => {
    expect((await post("::ffff:4.4.4.4")).status).toBe(201);
    expect(hitKeys()).toContain("oauth-register:4.4.4.4");
    expect(hitKeys()).not.toContain("oauth-register48:");
  });

  it("does not charge the /48 for attempts a /64 already refused", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) statuses.push((await post("2001:db8:5:1::1")).status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(20);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
    for (let i = 0; i < 80; i++) expect((await post(`2001:db8:5:${(i + 2).toString(16)}::1`)).status).toBe(201);
    expect((await post("2001:db8:5:ffff::1")).status).toBe(429);
    expect(db.raw.oauthClient.create).toHaveBeenCalledTimes(100);
  });
});
