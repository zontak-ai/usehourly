import { addDays } from "./dates";
import type { InvoiceCreditInput } from "./invoice-credits";

/** What the New invoice form holds, apart from the client and the credits. */
export type InvoiceFormValues = {
  from: string;
  to: string;
  number: string;
  netDays: string;
  notes: string;
  includeDetail: boolean;
  compactNotes: boolean;
  includeInvoiced: boolean;
  /** True only when the account has a tax and the person left it on for this invoice. */
  addTax: boolean;
};

/**
 * The invoice as the form describes it: the body of both `invoice.preview` and `invoice.create`, so the preview is of
 * the invoice Save makes. Null until a client and today's date are known.
 */
export function buildInvoiceRequest(opts: {
  client: { id: string } | undefined;
  today: string | null;
  form: InvoiceFormValues;
  credits: InvoiceCreditInput[];
}) {
  const { client, today, form, credits } = opts;
  if (!client || !today) return null;
  const days = Number.parseInt(form.netDays, 10);
  return {
    clientId: client.id,
    from: form.from,
    to: form.to,
    number: form.number,
    issueDate: today,
    dueDate: Number.isFinite(days) && days >= 0 ? addDays(today, days) : null,
    notes: form.notes,
    includeDetail: form.includeDetail,
    compactNotes: form.compactNotes,
    includeInvoiced: form.includeInvoiced,
    addTax: form.addTax,
    credits,
  };
}
