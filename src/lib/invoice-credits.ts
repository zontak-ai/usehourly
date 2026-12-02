import { amountCents, type InvoiceLine } from "./invoice";
import { type InvoiceTax, invoiceTax, type TaxSetting } from "./tax";

/** The most credit and free-hours lines one invoice takes. */
export const MAX_INVOICE_CREDITS = 10;

/** The most credits one client can hold, waiting for its next invoice. */
export const MAX_PENDING_CREDITS = 10;

/** The reason printed on every free-hours line, whatever was sent. */
export const FREE_HOURS_REASON = "Free hours, on us";

/** A credit or free-hours line as a person asks for it: minutes or, for a credit, a money amount. */
export type InvoiceCreditInput = {
  kind: "credit" | "freeHours";
  projectId: string;
  reason: string;
  minutes?: number;
  amountCents?: number;
  /** A credit kept on the client: the server takes its amount and reason from the stored row. */
  pendingCreditId?: string;
};

/** A credit priced and frozen on the invoice; `amountCents` is positive and means money taken off. */
export type InvoiceCredit = {
  kind: "credit" | "freeHours";
  projectId: string;
  reason: string;
  minutes: number;
  rateCents: number;
  amountCents: number;
};

/**
 * Prices each credit at the rate of the invoice line for its project.
 * Throws a plain Error when a credit names a project that is not a line on the invoice.
 */
export function priceCredits(credits: InvoiceCreditInput[], lines: InvoiceLine[]): InvoiceCredit[] {
  return credits.map((c) => {
    const line = lines.find((l) => l.projectId === c.projectId);
    if (!line) throw new Error("That credit names a project that is not on this invoice.");
    const isMoney = c.kind === "credit" && c.amountCents !== undefined;
    const minutes = isMoney ? 0 : (c.minutes ?? 0);
    return {
      kind: c.kind,
      projectId: c.projectId,
      reason: c.kind === "freeHours" ? FREE_HOURS_REASON : c.reason,
      minutes,
      rateCents: line.rateCents,
      amountCents: isMoney ? (c.amountCents ?? 0) : amountCents(minutes, line.rateCents),
    };
  });
}

/**
 * The money of a credited invoice: credits come off the services before tax, tax is worked out on what is left, and
 * the total never goes below zero. `leftoverCents` is the part of the credits that did not fit (0 when all fit).
 */
export function invoiceMoney(opts: {
  servicesCents: number;
  credits: InvoiceCredit[];
  tax: Pick<TaxSetting, "name" | "rate"> | null;
}): { creditCents: number; subtotalCents: number; tax: InvoiceTax | null; totalCents: number; leftoverCents: number } {
  const asked = opts.credits.reduce((sum, c) => sum + c.amountCents, 0);
  const creditCents = Math.min(asked, opts.servicesCents);
  const subtotalCents = Math.max(0, opts.servicesCents - creditCents);
  const tax = invoiceTax(subtotalCents, opts.tax);
  return {
    creditCents,
    subtotalCents,
    tax,
    totalCents: subtotalCents + (tax?.cents ?? 0),
    leftoverCents: asked - creditCents,
  };
}
