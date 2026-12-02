import { z } from "zod";

import { obj } from "./output-schema-parts";

export const invoiceLine = obj({
  projectId: z.string(),
  project: z.string(),
  minutes: z.number(),
  rateCents: z.number(),
  amountCents: z.number(),
});

const invoiceTax = obj({
  name: z.string(),
  rate: z.number().describe("Basis points: 2000 is 20%"),
  amount: z.number().describe("Dollars"),
});

const invoiceCredit = obj({
  kind: z.enum(["credit", "freeHours"]),
  project_id: z.string(),
  reason: z.string(),
  minutes: z.number().describe("0 for a credit given as an amount"),
  rate: z.number().describe("Dollars per hour: the project's rate on the invoice"),
  amount: z.number().describe("Dollars taken off"),
});

/** Output schemas of the tools that make, mark or delete an invoice, and of the one that keeps a client credit. */
export const INVOICE_OUTPUT_SCHEMAS: Record<string, z.ZodType> = {
  create_invoice: obj({
    id: z.string(),
    number: z.string(),
    client: z.string(),
    period: z.string().describe('"YYYY-MM-DD to YYYY-MM-DD"'),
    hours: z.number(),
    total: z.number().describe("Dollars"),
    lines: z.array(invoiceLine).describe("One line per project"),
    subtotal: z.number().nullable().describe("Dollars after credits, before tax; null when no credit or tax was added"),
    tax: invoiceTax.nullable().describe("The tax added, or null for none"),
    credits: z.array(invoiceCredit).describe("Credits and free hours taken off before tax; empty for none"),
  }),
  mark_invoice_paid: obj({
    ok: z.literal(true),
    paidDate: z.string().nullable().describe("The paid date, or null when marked unpaid"),
  }),
  delete_invoice: obj({ ok: z.literal(true) }),
  add_client_credit: obj({
    id: z.string(),
    client: z.string(),
    amount: z.number().describe("Dollars"),
    reason: z.string(),
  }),
};
