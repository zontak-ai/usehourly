import { TRPCError } from "@trpc/server";

import { feature } from "@/lib/features";

import { CLIENT_PROJECT_TOOLS } from "./tools/client-project-tools";
import type { Caller, McpTool, ToolContext } from "./tools/core";
import { CLIENT_CREDIT_TOOLS } from "./tools/credit-tools";
import { INVOICE_READ_TOOLS, INVOICE_WRITE_TOOLS } from "./tools/invoice-tools";
import { listProjects } from "./tools/lookup";
import { QUESTION_TOOLS } from "./tools/question-tools";
import { READ_TOOLS } from "./tools/read-tools";
import { MERGE_TOOLS, TIME_TOOLS } from "./tools/time-tools";
import { TIMESHEET_READ_TOOLS, TIMESHEET_WRITE_TOOLS } from "./tools/timesheet-tools";

/**
 * The tools the MCP server offers. Every tool calls the same tRPC procedures the website uses,
 * as the token's owner, so business rules (ownership checks, duplicate names, invoice math) live
 * in one place and a token can never reach another account's data.
 *
 * Conventions for the model that reads these descriptions:
 * - Dates are the user's local calendar dates (YYYY-MM-DD). The server runs in UTC and cannot know
 *   the user's "today", so write tools always take the date explicitly.
 * - Time is whole minutes. Money arrives and leaves in dollars (stored as cents).
 * - Projects can be named as "Client / Project" instead of by id.
 */

export type { Caller, McpTool, ToolContext } from "./tools/core";
export { callerFor } from "./tools/core";
export { describeError } from "./tools/errors";
export { PROMPTS, RESOURCE_TEMPLATES, RESOURCES } from "./tools/resources";

export const TOOLS: McpTool[] = [
  ...READ_TOOLS.filter((t) => t.name !== "list_drafts" || feature("agentInbox")),
  ...INVOICE_READ_TOOLS,
  ...TIMESHEET_READ_TOOLS,
  ...TIME_TOOLS.filter((t) => t.name !== "log_time_on_days" || feature("multiDay")),
  ...(feature("merge") ? MERGE_TOOLS : []),
  ...CLIENT_PROJECT_TOOLS,
  ...CLIENT_CREDIT_TOOLS,
  ...INVOICE_WRITE_TOOLS,
  // Hidden features are not offered; the procedure behind it refuses too (featureProcedure).
  ...(feature("signOff") ? TIMESHEET_WRITE_TOOLS : []),
  ...(feature("agentInbox") ? QUESTION_TOOLS : []),
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export async function readResource(c: Caller, uri: string): Promise<unknown> {
  if (uri === "usehourly://projects") return { projects: await listProjects(c) };
  if (uri === "usehourly://timer")
    return TOOLS_BY_NAME.get("get_running_timer")?.run(c, {} as never, { access: "read" } as ToolContext);
  const m = /^usehourly:\/\/entries\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/.exec(uri);
  if (m)
    return TOOLS_BY_NAME.get("list_entries")?.run(
      c,
      { from: m[1], to: m[2] } as never,
      { access: "read" } as ToolContext,
    );
  throw new TRPCError({ code: "NOT_FOUND", message: `Unknown resource ${uri}.` });
}
