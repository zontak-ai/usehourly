import { describe, expect, it, vi } from "vitest";

import { clientBucketFrom } from "@/lib/client-ip";
import { DEMO_PER_IP, MAX_LIVE_DEMOS } from "@/lib/demo";
import { createDemoUser } from "@/server/demo";

import { memoryRateLimit } from "./helpers/memory-rate-limit";

const NOW = new Date("2026-12-01T12:00:00Z");

// Every call that passes the rate check finds the demo ceiling full, so it answers "busy" without seeding.
function world() {
  const limits = memoryRateLimit();
  const prisma = {
    ...limits,
    authUser: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      count: vi.fn(async () => MAX_LIVE_DEMOS),
    },
  };
  return { limits, prisma };
}

const from = (address: string) => clientBucketFrom(new Headers({ "cf-connecting-ip": address }));

async function demoFrom(w: ReturnType<typeof world>, address: string) {
  return createDemoUser(w.prisma as never, { ip: from(address), now: NOW });
}

describe("a visitor cannot spread demo sign-ups over the /64s of one IPv6 /48", () => {
  it("counts two addresses from different /64s of one /48 under a single key", async () => {
    const w = world();
    await demoFrom(w, "2001:db8:1:2::5");
    await demoFrom(w, "2001:db8:1:ffff::9");
    expect([...w.limits.rows.keys()]).toEqual(["demo:ip:2001:db8:1::/48"]);
    expect(w.limits.rows.get("demo:ip:2001:db8:1::/48")?.count).toBe(2);
  });

  it("refuses the next demo from anywhere in the /48 once the limit is reached, and leaves another /48 alone", async () => {
    const w = world();
    for (let i = 0; i < DEMO_PER_IP.limit; i++) {
      expect(await demoFrom(w, `2001:db8:1:${(i + 1).toString(16)}::${i + 1}`)).toEqual({ ok: false, reason: "busy" });
    }
    expect(await demoFrom(w, "2001:db8:1:abcd::1")).toEqual({ ok: false, reason: "rate" });
    expect(await demoFrom(w, "2001:db8:2::1")).toEqual({ ok: false, reason: "busy" });
  });

  it("keeps keying an IPv4 visitor by the plain address", async () => {
    const w = world();
    await demoFrom(w, "203.0.113.7");
    expect([...w.limits.rows.keys()]).toEqual(["demo:ip:203.0.113.7"]);
    expect(w.limits.rows.get("demo:ip:203.0.113.7")?.count).toBe(1);
  });
});

describe("clientBucketFrom", () => {
  it("gives the /48 for IPv6 and the clientIpFrom key for everything else", () => {
    expect(from("2001:db8:1:2::5")).toBe("2001:db8:1::/48");
    expect(from("203.0.113.7")).toBe("203.0.113.7");
    expect(from("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientBucketFrom(new Headers())).toBeNull();
    expect(clientBucketFrom(null)).toBeNull();
  });
});
