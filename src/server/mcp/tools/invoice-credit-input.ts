import { z } from "zod";

import { type InvoiceCreditInput, MAX_INVOICE_CREDITS } from "@/lib/invoice-credits";

import type { Caller } from "./core";
import { toCents } from "./format";
import { projectRef } from "./inputs";
import { resolveProject } from "./lookup";

const mcpCredit = z.object({
  kind: z
    .enum(["credit", "free_hours"])
    .describe("credit: money or time taken off; free_hours: time given free (always printed as free hours)"),
  project: projectRef.describe("The project the credit is for; it must be a line on this invoice"),
  reason: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe("Why the credit is given (needed for a credit, max 120 characters)"),
  minutes: z.number().int().min(1).max(60_000).optional().describe("Whole minutes, priced at the project's rate"),
  amount: z
    .number()
    .gt(0)
    .max(1_000_000)
    .optional()
    .describe("A credit as money, in the client's currency (credit only; not together with minutes)"),
  pending_credit_id: z
    .string()
    .min(1)
    .optional()
    .describe("Use a credit kept on the client (an id add_client_credit returned); its own amount and reason apply"),
});

/** The `credits` input of create_invoice: credits and free hours taken off before tax. */
export const mcpInvoiceCredits = z
  .array(mcpCredit)
  .max(MAX_INVOICE_CREDITS)
  .default([])
  .describe("Credits and free hours taken off before tax (up to 10)");

/** Turns the tool's credits into what `invoice.create` takes; the server applies every rule. */
export function toInvoiceCredits(c: Caller, credits: z.infer<typeof mcpInvoiceCredits>): Promise<InvoiceCreditInput[]> {
  return Promise.all(
    credits.map(async (x) => ({
      kind: x.kind === "free_hours" ? ("freeHours" as const) : ("credit" as const),
      projectId: (await resolveProject(c, x.project)).id,
      reason: x.reason ?? "",
      minutes: x.minutes,
      amountCents: x.amount === undefined ? undefined : toCents(x.amount),
      pendingCreditId: x.pending_credit_id,
    })),
  );
}
