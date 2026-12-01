import { z } from "zod";

import { MAX_QUERY_DAYS, spanDays } from "@/lib/dates";

import { dateSchema } from "./dates";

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
  })
  .refine((v) => v.from <= v.to, { message: "The start date must be before the end date." })
  .refine((v) => spanDays(v.from, v.to) <= MAX_QUERY_DAYS, {
    message: `Choose a period of up to a year (${MAX_QUERY_DAYS} days).`,
  });
