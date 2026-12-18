import { z } from "zod";

import { defineTool, type McpTool } from "./core";
import { hours, round2 } from "./format";
import { clientRef, date, invoiceRef } from "./inputs";
import { mcpInvoiceCredits, toInvoiceCredits } from "./invoice-credit-input";
import { describeInvoiceMoney } from "./invoice-money-reply";
import { findInvoiceId, shapeInvoiceSummary, stripLogos } from "./invoice-shape";
import { resolveClient } from "./lookup";

export const INVOICE_READ_TOOLS: McpTool[] = [
  defineTool({
    name: "list_invoices",
    title: "List invoices",
    description:
      "Invoice history, each with the currency it was issued in. Filter by text, client, paid status or issue-date range. count and the unpaid totals cover every match; invoices lists the first 200 in the chosen order (listed says how many). unpaid_totals has one figure per currency; unpaid_total is only set when every match is in one currency.",
    access: "read",
    idempotent: true,
    input: z.object({
      query: z
        .string()
        .trim()
        .max(100)
        .optional()
        .describe("Matches number, client, notes, project names and entry notes"),
      client: clientRef.optional().describe("Only this client: id or exact name"),
      status: z.enum(["all", "unpaid", "paid"]).default("all").describe("Filter by whether the invoice has been paid"),
      issued_from: date.describe("Only invoices issued on or after this date").optional(),
      issued_to: date.describe("Only invoices issued on or before this date").optional(),
      sort: z
        .enum(["newest", "oldest", "highest", "lowest"])
        .default("newest")
        .describe("newest/oldest by issue date, highest/lowest by total"),
    }),
    run: async (c, a) => {
      const clientId = a.client ? (await resolveClient(c, a.client)).id : undefined;
      const filters = { q: a.query, clientId, status: a.status, from: a.issued_from, to: a.issued_to };
      // The rows stop at one page; the count and the money come from the server over every match.
      const [page, totals] = await Promise.all([
        c.invoice.listPage({ ...filters, sort: a.sort }),
        c.invoice.matchTotals(filters),
      ]);
      // Amounts in different currencies are never added: one total per currency, and the single figure only when
      // the unpaid matches are all in the same one.
      const unpaidByCurrency = Object.fromEntries(totals.unpaid.map((u) => [u.currency, round2(u.cents / 100)]));
      const [onlyCurrency, ...otherCurrencies] = totals.unpaid;
      return {
        count: totals.count,
        listed: page.items.length,
        unpaid_total: otherCurrencies.length ? null : round2((onlyCurrency?.cents ?? 0) / 100),
        unpaid_totals: unpaidByCurrency,
        invoices: page.items.map(shapeInvoiceSummary),
      };
    },
  }),

  defineTool({
    name: "get_invoice",
    title: "Get an invoice",
    description:
      "The frozen invoice as issued: seller, client, lines per project and totals. Set include_detail for the per-entry breakdown. Logos are left out.",
    access: "read",
    idempotent: true,
    input: z.object({
      invoice: invoiceRef,
      include_detail: z.boolean().default(false).describe("Include the per-entry breakdown under the lines"),
    }),
    run: async (c, a) => {
      const id = await findInvoiceId(c, a.invoice);
      const { snapshot } = await c.invoice.get({ id });
      const clean = stripLogos(snapshot) as Omit<typeof snapshot, "detail"> & { detail?: unknown };
      if (!a.include_detail) delete clean.detail;
      return { id, snapshot: clean };
    },
  }),

  defineTool({
    name: "next_invoice_number",
    title: "Next invoice number",
    description: "The suggested next invoice number for a year, such as INV-2026-004.",
    access: "read",
    idempotent: true,
    input: z.object({
      year: z.number().int().min(2000).max(2100).describe("Year of the invoice issue date, e.g. 2026"),
    }),
    run: (c, a) => c.invoice.nextNumber(a),
  }),

  defineTool({
    name: "unbilled_time",
    title: "Unbilled time and what the invoice would be",
    description:
      "The unbilled billable time for one client in a period, per project, with the amount an invoice would come to and the entry ids behind each line. Worked out with the same rules as create_invoice: time already on an invoice, drafts not yet confirmed, running timers, non-billable projects and non-billable days are left out, and the client's rounding applies. It creates nothing. Use it to answer 'what would I bill this client?' before create_invoice.",
    access: "read",
    idempotent: true,
    input: z
      .object({
        client: clientRef,
        from: date.describe("First day of the period"),
        to: date.describe("Last day of the period"),
      })
      .refine((v) => v.from <= v.to, { message: "from must be on or before to." }),
    run: async (c, a) => {
      const cl = await resolveClient(c, a.client);
      const u = await c.invoice.unbilledTime({ clientId: cl.id, from: a.from, to: a.to });
      return {
        client: cl.name,
        currency: u.currency,
        from: a.from,
        to: a.to,
        total_minutes: u.totalMinutes,
        total_hours: hours(u.totalMinutes),
        total: round2(u.totalCents / 100),
        projects: u.lines.map((l) => ({
          project_id: l.projectId,
          project: l.project,
          minutes: l.minutes,
          hours: hours(l.minutes),
          rate: round2(l.rateCents / 100),
          amount: round2(l.amountCents / 100),
          entry_ids: u.entryIdsByProject[l.projectId] ?? [],
        })),
      };
    },
  }),
];

export const INVOICE_WRITE_TOOLS: McpTool[] = [
  // ---- invoices
  defineTool({
    name: "create_invoice",
    title: "Create an invoice",
    description:
      "Issue an invoice for a client from billable time between two dates. Totals are computed on the server from the logged entries (one line per project). Time already on another invoice is left out, so the same hours are never billed twice. The number defaults to the next free INV-<year>-NNN. Credits and free hours come off at the project's rate before tax; add_tax adds the account's tax. A credit bigger than the invoice leaves the rest on the client for next time. A client's kept credits are used only when passed as pending_credit_id. This creates a permanent record; confirm the client, period and dates with the user first.",
    access: "write",
    input: z
      .object({
        client: clientRef,
        from: date.describe("First day of the billed period"),
        to: date.describe("Last day of the billed period"),
        issue_date: date.describe("The invoice date, YYYY-MM-DD"),
        due_date: date.nullable().optional().describe("Payment due date, YYYY-MM-DD, or null for none"),
        number: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .optional()
          .describe("Invoice number; defaults to the next INV-<year>-NNN"),
        notes: z.string().trim().max(1000).default("").describe("Notes printed on the invoice (max 1,000 characters)"),
        include_detail: z.boolean().default(true).describe("Print each entry under the lines"),
        compact_notes: z.boolean().default(false).describe("Shorten entry descriptions to about 100 characters"),
        credits: mcpInvoiceCredits,
        add_tax: z
          .boolean()
          .default(false)
          .describe("Add the account's tax on top (ignored when the account has none)"),
      })
      .refine((v) => v.from <= v.to, { message: "from must be on or before to." }),
    run: async (c, a) => {
      const cl = await resolveClient(c, a.client);
      const number = a.number ?? (await c.invoice.nextNumber({ year: Number(a.issue_date.slice(0, 4)) })).number;
      const created = await c.invoice.create({
        clientId: cl.id,
        from: a.from,
        to: a.to,
        number,
        issueDate: a.issue_date,
        dueDate: a.due_date ?? null,
        notes: a.notes,
        includeDetail: a.include_detail,
        compactNotes: a.compact_notes,
        credits: await toInvoiceCredits(c, a.credits),
        addTax: a.add_tax,
      });
      const s = created.snapshot;
      return {
        id: created.id,
        number: s.number,
        client: cl.name,
        period: `${s.periodFrom} to ${s.periodTo}`,
        hours: hours(s.totalMinutes),
        total: round2(s.totalCents / 100),
        lines: s.lines,
        ...describeInvoiceMoney(s),
      };
    },
  }),

  defineTool({
    name: "mark_invoice_paid",
    title: "Mark an invoice paid or unpaid",
    description:
      "Record the date an invoice was paid (this matters for cash-basis taxes), or pass null to mark it unpaid again.",
    access: "write",
    idempotent: true,
    input: z.object({ invoice: invoiceRef, paid_date: date.nullable().describe("YYYY-MM-DD, or null for unpaid") }),
    run: async (c, a) => {
      const id = await findInvoiceId(c, a.invoice);
      return c.invoice.markPaid({ id, paidDate: a.paid_date });
    },
  }),

  defineTool({
    name: "delete_invoice",
    title: "Delete an invoice",
    description:
      "Permanently delete an invoice record. The time entries stay. Confirm with the user before calling this.",
    access: "write",
    destructive: true,
    input: z.object({ invoice: invoiceRef }),
    run: async (c, a) => {
      const id = await findInvoiceId(c, a.invoice);
      return c.invoice.delete({ id });
    },
  }),
];
