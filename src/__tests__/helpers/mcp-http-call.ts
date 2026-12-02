import type { PrismaClient } from "@prisma/client";

import { handleMcpHttp } from "@/server/mcp/http";

const APP = "https://usehourly.app";

export type McpToolResult = {
  isError?: boolean;
  content: { text: string }[];
  structuredContent: Record<string, unknown>;
};

/** Calls one tool through the real MCP endpoint with a bearer token and returns the `tools/call` result. */
export async function callToolOverHttp(
  prisma: PrismaClient,
  token: string,
  call: { tool: string; args: Record<string, unknown> },
): Promise<McpToolResult> {
  const res = await handleMcpHttp(
    new Request(`${APP}/api/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: call.tool, arguments: call.args },
      }),
    }),
    prisma,
    APP,
  );
  return ((await res.json()) as { result: McpToolResult }).result;
}
