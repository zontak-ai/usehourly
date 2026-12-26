import type { PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { appRouter } from "../../routers/_app";
import { createCallerFactory } from "../../trpc";

const makeCaller = createCallerFactory(appRouter);
export type Caller = ReturnType<typeof makeCaller>;

/**
 * A tRPC caller acting as `userId`. With a token, new entries store that token's name and id, are drafts when the
 * token is drafts-only, and keep the proof lines given; the session has the token's account version.
 */
export function callerFor(
  prisma: PrismaClient,
  userId: string,
  token?: {
    tokenId: string;
    tokenName: string;
    tokenVersion?: number;
    draftsOnly?: boolean;
    proof?: readonly string[];
  },
): Caller {
  const session = { user: { id: userId, tv: token?.tokenVersion }, expires: "" };
  return makeCaller({
    session,
    prisma,
    loggedBy: token?.tokenName,
    loggedByTokenId: token?.tokenId,
    draftsOnly: token?.draftsOnly,
    proof: token?.proof,
  });
}

export type ToolContext = {
  prisma: PrismaClient;
  userId: string;
  access: "read" | "write";
  tokenId: string;
  tokenName: string;
  draftsOnly: boolean;
  tokenVersion: number;
};

export type McpTool = {
  name: string;
  title: string;
  description: string;
  /** "write" tools are refused for read-only tokens. */
  access: "read" | "write";
  destructive?: boolean;
  idempotent?: boolean;
  input: z.ZodType;
  run: (c: Caller, args: never, x: ToolContext) => Promise<unknown>;
};

export function defineTool<S extends z.ZodType>(t: {
  name: string;
  title: string;
  description: string;
  access: "read" | "write";
  destructive?: boolean;
  idempotent?: boolean;
  input: S;
  run: (c: Caller, args: z.infer<S>, x: ToolContext) => Promise<unknown>;
}): McpTool {
  // check-rules-ok: erases the per-tool argument type so tools of different shapes fit one list
  return t as unknown as McpTool;
}
