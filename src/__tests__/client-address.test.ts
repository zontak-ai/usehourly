import { describe, expect, it } from "vitest";

import { clientAddress, clientAddressFrom, clientIpFrom } from "@/lib/client-ip";

describe("the caller's real address, not a limit key", () => {
  it("returns a full IPv6 address, not its /64 or /48 key", () => {
    const headers = new Headers({ "cf-connecting-ip": "2001:db8:1:2:3:4:5:6" });
    expect(clientAddressFrom(headers)).toBe("2001:db8:1:2:3:4:5:6");
    expect(clientAddressFrom(headers)).not.toBe("2001:db8:1:2::/64");
    expect(clientAddressFrom(headers)).not.toBe("2001:db8:1::/48");
  });

  it("trims an IPv4 address", () => {
    expect(clientAddressFrom(new Headers({ "cf-connecting-ip": " 203.0.113.7 " }))).toBe("203.0.113.7");
  });

  it.each(["0.0.0.0", "255.255.255.255"])("keeps the IPv4 edge %s", (address) => {
    expect(clientAddress(address)).toBe(address);
  });

  it("lower-cases and drops the zone, and keeps IPv4-mapped IPv6 as written", () => {
    expect(clientAddress("2001:DB8::1%eth0")).toBe("2001:db8::1");
    expect(clientAddress("::ffff:1.2.3.4")).toBe("::ffff:1.2.3.4");
  });

  it("has no address without a header or with one that is not an address", () => {
    expect(clientAddressFrom(new Headers())).toBeNull();
    expect(clientAddressFrom(null)).toBeNull();
    expect(clientAddressFrom(new Headers({ "cf-connecting-ip": "not-an-ip" }))).toBeNull();
    expect(clientAddressFrom(new Headers({ "cf-connecting-ip": "999.1.1.1" }))).toBeNull();
  });

  it.each(["1:2:3:4:5:6:7:8:9", "1.2.3", "1.2.3.256", "", "  ", undefined])("has no address for %j", (address) => {
    expect(clientAddress(address)).toBeNull();
  });

  it("leaves the limit key as it was", () => {
    expect(clientIpFrom(new Headers({ "cf-connecting-ip": "2001:db8:1:2:3:4:5:6" }))).toBe("2001:db8:1:2::/64");
  });
});
