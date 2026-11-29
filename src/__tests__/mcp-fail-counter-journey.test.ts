import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newApiToken } from "@/lib/api-token";
import { handleMcpHttp } from "@/server/mcp/http";

import { memoryRateLimit } from "./helpers/memory-rate-limit";

/**
 * Incident usehourly:a4348c3200ca8cee: the failed-attempt counter's write threw "Invalid array buffer length", and
 * /api/mcp answered 500 instead of 401. Only the `mcp-fail:` counter fails here; the per-token one still works.
 */

const APP = "https://usehourly.app";

const mcpRequest = (token?: string) =>
  new Request(`${APP}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "usehourly.app",
      "cf-connecting-ip": "203.0.113.9",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

const validRow = {
  id: "t1",
  name: "Claude Code",
  access: "read",
  token_version: 0,
  expires_at: null,
  revoked_at: null,
  last_used_at: null,
  user: { id: "u1", token_version: 0 },
};

function brokenCounterDb(tokenRow: typeof validRow | null) {
  const db = {
    ...memoryRateLimit(),
    apiToken: { findUnique: vi.fn(async () => tokenRow), update: vi.fn(async () => tokenRow) },
  };
  const real = db.rateLimit.updateMany.getMockImplementation() as (args: {
    where: { key: string };
  }) => Promise<unknown>;
  db.rateLimit.updateMany.mockImplementation(async (args: { where: { key: string } }) => {
    if (args.where.key.startsWith("mcp-fail:")) throw new Error("Invalid array buffer length");
    return real(args) as Promise<{ count: number }>;
  });
  return db;
}

let logs: string[];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    logs.push(line);
  });
});
afterEach(() => vi.restoreAllMocks());

describe("/api/mcp when the failed-attempt counter breaks", () => {
  it("(a) no token: 401 with www-authenticate, one mcp_fail_counter_failed line", async () => {
    const db = brokenCounterDb(null);
    const res = await handleMcpHttp(mcpRequest(), db as never, APP);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
    expect(await res.json()).toEqual({ error: "Missing or invalid access token." });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('"event":"mcp_fail_counter_failed"');
    expect(logs.join("")).not.toContain("mcp_fail_counter_timeout");
  });

  it("(b) unknown token: 401, one mcp_fail_counter_failed line, the token never logged", async () => {
    const token = newApiToken();
    const db = brokenCounterDb(null);
    const res = await handleMcpHttp(mcpRequest(token), db as never, APP);
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
    expect(await res.json()).toEqual({ error: "Missing or invalid access token." });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('"event":"mcp_fail_counter_failed"');
    expect(logs.join("")).not.toContain("mcp_fail_counter_timeout");
    expect(logs.join("")).not.toContain(token);
  });

  it("a valid token is unaffected: 200 with tools, no mcp-fail key touched, nothing logged", async () => {
    const db = brokenCounterDb(validRow);
    const res = await handleMcpHttp(mcpRequest(newApiToken()), db as never, APP);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { tools: unknown[] } };
    expect(body.result.tools.length).toBeGreaterThan(0);
    const keys = db.rateLimit.updateMany.mock.calls.map((c) => (c[0] as { where: { key: string } }).where.key);
    expect(keys.some((k) => k.startsWith("mcp-fail:"))).toBe(false);
    expect(logs.join("")).not.toContain("mcp_fail_counter_failed");
  });
});
