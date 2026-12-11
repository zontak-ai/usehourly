import { describe, expect, it } from "vitest";

import { clientNetwork48, clientNetwork48From } from "@/lib/client-ip";

describe("one limit key for a whole IPv6 /48", () => {
  it.each([
    "2001:db8:1:ab::1",
    "2001:db8:1:ffff::9",
    "2001:0DB8:0001:0000:0000:0000:0000:0001",
    "  2001:db8:1::1%eth0 ",
  ])("puts %s in 2001:db8:1::/48", (address) => {
    expect(clientNetwork48(address)).toBe("2001:db8:1::/48");
  });

  it("keeps other networks apart and writes zero groups as 0", () => {
    expect(clientNetwork48("2001:db8:2::1")).toBe("2001:db8:2::/48");
    expect(clientNetwork48("2001:db8::5")).toBe("2001:db8:0::/48");
  });

  it("treats only ::ffff:0:0/96 as IPv4 in disguise", () => {
    expect(clientNetwork48("1::ffff:1.2.3.4")).toBe("1:0:0::/48");
    expect(clientNetwork48("::fffe:102:304")).toBe("0:0:0::/48");
  });

  it.each(["1.2.3.4", "::ffff:1.2.3.4", "::ffff:cb00:7107", "garbage", "1:2:3:4:5:6:7:8:9", "", "  ", null, undefined])(
    "has no network key for %j",
    (address) => {
      expect(clientNetwork48(address)).toBeNull();
    },
  );

  it("reads the address Cloudflare sets on the request", () => {
    const headers = new Headers({ "cf-connecting-ip": "2001:db8:1:ab::1" });
    expect(clientNetwork48From(headers)).toBe("2001:db8:1::/48");
    expect(clientNetwork48From(new Headers())).toBeNull();
    expect(clientNetwork48From(null)).toBeNull();
  });
});
