/**
 * The key a per-connection limit uses for a client address.
 *
 * An IPv4 address is one connection. An IPv6 customer is handed a whole /64 (2^64 addresses) and can
 * pick any of them per request, so limiting on the raw address limits nothing: every address in the
 * same /64 must share one key. IPv4-mapped IPv6 (::ffff:1.2.3.4) is the IPv4 address it wraps.
 * A provider can hand one customer a whole /48, so a per-network limit needs one key for all of it.
 */
const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function expandV6(address: string): number[] | null {
  let text = address;
  // An embedded IPv4 tail (::ffff:1.2.3.4, 64:ff9b::1.2.3.4) is two 16-bit groups.
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (tail) {
    const m = V4.exec(tail[1]);
    if (!m) return null;
    const [a, b, c, d] = m.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return null;
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? Number.parseInt(g, 16) : Number.NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

// Every key is made from the same spelling: no padding, one letter case, no IPv6 zone.
function cleanAddress(raw: string | null | undefined): string | null {
  return raw?.trim().toLowerCase().replace(/%.*$/, "") || null;
}

// ::ffff:a.b.c.d is IPv4 in disguise.
function isMappedV4(groups: number[]): boolean {
  return groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
}

/** Normalized limit key for an address from the edge, or null when there is none. */
export function clientIp(raw: string | null | undefined): string | null {
  const text = cleanAddress(raw);
  if (!text) return null;
  if (V4.test(text)) return text;
  if (text.includes(":")) {
    const groups = expandV6(text);
    if (groups) {
      if (isMappedV4(groups)) {
        return `${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`;
      }
      return `${groups
        .slice(0, 4)
        .map((g) => g.toString(16))
        .join(":")}::/64`;
    }
  }
  return text.slice(0, 64); // something odd: use it as it is, but never as an unbounded key
}

/** The caller's limit key from a request's headers (Cloudflare sets cf-connecting-ip). */
export const clientIpFrom = (headers: Pick<Headers, "get"> | null | undefined): string | null =>
  clientIp(headers?.get("cf-connecting-ip"));

/**
 * The key a per-network limit uses: the /48 an IPv6 address sits in. Null for IPv4, IPv4-mapped IPv6
 * and anything that does not parse; the caller then has only the clientIp key to limit on.
 */
export function clientNetwork48(raw: string | null | undefined): string | null {
  const text = cleanAddress(raw);
  // No colon means IPv4 or not an address at all.
  const groups = text?.includes(":") ? expandV6(text) : null;
  if (!groups || isMappedV4(groups)) return null;
  return `${groups
    .slice(0, 3)
    .map((g) => g.toString(16))
    .join(":")}::/48`;
}

/** The caller's /48 key from a request's headers, or null when clientNetwork48 has none. */
export const clientNetwork48From = (headers: Pick<Headers, "get"> | null | undefined): string | null =>
  clientNetwork48(headers?.get("cf-connecting-ip"));

/**
 * The key for the sign-up ceilings, the login throttle and the signed-out write limit: the /48 for IPv6, as one
 * customer can get a whole /48. IPv4, IPv4-mapped IPv6 and unparseable values get the clientIpFrom key; null if none.
 */
export const clientBucketFrom = (headers: Pick<Headers, "get"> | null | undefined): string | null =>
  clientNetwork48From(headers) ?? clientIpFrom(headers);

const V4_PART_MAX = 255;

function isV4Address(text: string): boolean {
  const parts = V4.exec(text)?.slice(1) ?? [];
  return parts.length > 0 && parts.every((part) => Number(part) <= V4_PART_MAX);
}

/**
 * The caller's real address, cleaned (trimmed, lower case, no IPv6 zone) and checked to be IPv4 or IPv6;
 * null when it is neither. Meant for outside checks such as Turnstile's remoteip. Never use it as a limit
 * key: an IPv6 caller can change it per request, so limits use clientIpFrom or clientBucketFrom.
 */
export function clientAddress(raw: string | null | undefined): string | null {
  const text = cleanAddress(raw);
  if (!text) return null;
  if (isV4Address(text)) return text;
  if (text.includes(":") && expandV6(text)) return text;
  return null;
}

/** The caller's real address from a request's headers (see clientAddress); never a limit key. */
export const clientAddressFrom = (headers: Pick<Headers, "get"> | null | undefined): string | null =>
  clientAddress(headers?.get("cf-connecting-ip"));
