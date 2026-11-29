import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setup } from "./helpers/mcp-world";

/**
 * The per-token call counter (`mcp:<tokenId>`) cannot be written (D1: "Invalid array buffer length"). The token is
 * valid, so the assistant must still get its answer, and the failure must show in the error log.
 */

let logs: string[];
const failures = () =>
  logs
    .map((l) => JSON.parse(l) as { event: string; accessId?: string; error?: { message: string } })
    .filter((l) => l.event === "mcp_rate_limit_failed");

beforeEach(() => {
  logs = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    logs.push(line);
  });
});
afterEach(() => vi.restoreAllMocks());

describe("MCP per-token counter that cannot be written", () => {
  it("answers tools/list and tools/call normally and logs one line per failed write", async () => {
    const s = setup({ access: "read" });
    s.limits.rateLimit.updateMany.mockRejectedValue(new Error("Invalid array buffer length"));

    const list = await s.http({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(list.status).toBe(200);
    expect((list.json.result.tools as unknown[]).length).toBeGreaterThan(0);

    expect(failures()).toHaveLength(1);
    expect(failures()[0]).toMatchObject({ accessId: s.row.id });
    expect(failures()[0].error?.message).toContain("Invalid array buffer length");
    expect(logs.join("\n")).not.toContain(s.token);

    const projects = await s.call("list_projects");
    expect(projects.isError).toBe(false);
  });
});
