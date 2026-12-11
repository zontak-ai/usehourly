import { vi } from "vitest";

import { loginCheck } from "@/lib/login-throttle";

import type { memoryRateLimit } from "./memory-rate-limit";

/** Switches Turnstile on or off and stands in for Cloudflare, which answers `success`. */
export function turnstile(keys: "set" | "unset", success = true) {
  vi.stubEnv("TURNSTILE_SITE_KEY", keys === "set" ? "site-key" : "");
  vi.stubEnv("TURNSTILE_SECRET_KEY", keys === "set" ? "secret-key" : "");
  const cloudflare = vi.fn(async (_url: string, _init: { body: URLSearchParams }) => Response.json({ success }));
  vi.stubGlobal("fetch", cloudflare);
  return cloudflare;
}

/** 100 tries for one address, each from its own connection: exactly the ceiling. */
export async function reachCeiling(db: ReturnType<typeof memoryRateLimit>, email: string): Promise<string[]> {
  const verdicts: string[] = [];
  for (let i = 0; i < 100; i++) verdicts.push(await loginCheck(db as never, { email, ip: `192.0.2.${i + 1}` }));
  return verdicts;
}
