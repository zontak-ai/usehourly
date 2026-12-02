import { z } from "zod";

import { defineTool, type McpTool } from "./core";
import { round2, toCents } from "./format";
import { clientRef } from "./inputs";
import { resolveClient } from "./lookup";

export const CLIENT_CREDIT_TOOLS: McpTool[] = [
  defineTool({
    name: "add_client_credit",
    title: "Keep a credit for a client's next invoice",
    description:
      "Keep a credit on a client, to take off a later invoice. It is used only when create_invoice is given its id as pending_credit_id. A client holds up to 10 unused credits.",
    access: "write",
    input: z.object({
      client: clientRef,
      amount: z
        .number()
        .gt(0)
        .max(1_000_000)
        .describe("The credit in the client's currency, e.g. 25 or 12.5 (more than 0, up to 1,000,000)"),
      reason: z.string().trim().min(1).max(120).describe("Why the credit is given (1 to 120 characters)"),
    }),
    run: async (c, a) => {
      const cl = await resolveClient(c, a.client);
      const { id } = await c.clients.addCredit({ clientId: cl.id, amountCents: toCents(a.amount), reason: a.reason });
      return { id, client: cl.name, amount: round2(a.amount), reason: a.reason };
    },
  }),
];
