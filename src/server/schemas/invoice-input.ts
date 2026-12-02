import { z } from "zod";

import { MAX_QUERY_DAYS, spanDays } from "@/lib/dates";
import { MAX_INVOICE_CREDITS } from "@/lib/invoice-credits";

import { dateSchema } from "./dates";

const creditSchema = z
  .object({
    kind: z.enum(["credit", "freeHours"]),
    projectId: z.string().min(1, "Choose the project this credit is for."),
    reason: z.string().trim().max(120, "Keep the reason to 120 characters.").default(""),
    minutes: z.number().int().min(1).max(60_000).optional(),
    amountCents: z.number().int().min(1).max(100_000_000).optional(),
    pendingCreditId: z.string().min(1).optional(),
  })
  .superRefine((c, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (c.pendingCreditId && (c.kind !== "credit" || c.amountCents === undefined)) {
      fail("A credit from earlier is an amount.");
    }
    if (c.kind === "freeHours") {
      if (c.minutes === undefined || c.amountCents !== undefined) fail("Give free hours as a number of hours.");
      return;
    }
    if (!c.reason) fail("Say why the credit is given.");
    if ((c.minutes === undefined) === (c.amountCents === undefined)) {
      fail("Give the credit in hours or as an amount, not both.");
    }
  });

/** What `preview` and `create` take: one schema, so the preview is always of the invoice Save would make. */
export const invoiceInput = z
  .object({
    clientId: z.string(),
    from: dateSchema,
    to: dateSchema,
    number: z.string().trim().min(1, "Enter an invoice number.").max(40),
    issueDate: dateSchema,
    dueDate: dateSchema.nullable().optional(),
    notes: z.string().trim().max(1000).default(""),
    includeDetail: z.boolean().default(true),
    compactNotes: z.boolean().default(false),
    /** Bill time that is already on another invoice too (off by default: the same hours are never billed twice). */
    includeInvoiced: z.boolean().default(false),
    /** Add the account's tax (Account > Invoices) on top of the lines; ignored when the account has none. */
    addTax: z.boolean().default(false),
    /** Credits and free hours taken off before tax; each is priced at its project's rate on the server. */
    credits: z
      .array(creditSchema)
      .max(MAX_INVOICE_CREDITS)
      .default([])
      .refine(
        (list) => {
          const ids = list.flatMap((c) => (c.pendingCreditId ? [c.pendingCreditId] : []));
          return new Set(ids).size === ids.length;
        },
        { message: "That credit from earlier is on the invoice twice." },
      ),
  })
  .refine((v) => v.from <= v.to, { message: "The start date must be before the end date." })
  .refine((v) => spanDays(v.from, v.to) <= MAX_QUERY_DAYS, {
    message: `Choose a period of up to a year (${MAX_QUERY_DAYS} days).`,
  });
