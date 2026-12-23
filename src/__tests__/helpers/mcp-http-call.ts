import type { PrismaClient } from "@prisma/client";

import { handleMcpHttp } from "@/server/mcp/http";

const APP = "https://usehourly.app";

export type McpToolResult = {
  isError?: boolean;
  content: { text: string }[];
  structuredContent: Record<string, unknown>;
};

/** Sends one JSON-RPC request to the real MCP endpoint with a bearer token; returns the HTTP status and the answer. */
export async function rpcOverHttp<Result>(
  prisma: PrismaClient,
  token: string,
  call: { method: string; params?: Record<string, unknown> },
): Promise<{ status: number; result: Result; error?: { code: number; message: string } }> {
  const res = await handleMcpHttp(
    new Request(`${APP}/api/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...call }),
    }),
    prisma,
    APP,
  );
  const { result, error } = (await res.json()) as { result: Result; error?: { code: number; message: string } };
  return { status: res.status, result, error };
}

/** Calls one tool through the real MCP endpoint with a bearer token and returns the `tools/call` result. */
export async function callToolOverHttp(
  prisma: PrismaClient,
  token: string,
  call: { tool: string; args: Record<string, unknown> },
): Promise<McpToolResult> {
  const params = { name: call.tool, arguments: call.args };
  return (await rpcOverHttp<McpToolResult>(prisma, token, { method: "tools/call", params })).result;
}
