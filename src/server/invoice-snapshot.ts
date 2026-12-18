import type { AuthUser, Client, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";

import { feature } from "@/lib/features";
import { buildInvoice, type InvoiceSnapshot } from "@/lib/invoice";
import { type InvoiceCredit, type InvoiceCreditInput, invoiceMoney, priceCredits } from "@/lib/invoice-credits";
import { effectiveCurrency, formatMoney } from "@/lib/money";
import { isRounding, type Rounding } from "@/lib/rounding";
import { taxNumberLabel } from "@/lib/tax";

import { resolvePendingCredits } from "./client-credits";
import { nonBillableDates } from "./non-billable";
import { CONFIRMED_ONLY } from "./unbilled";

const MAX_SNAPSHOT_CHARS = 200_000; // D1 rows top out at 2 MB; keep well under

type Db = PrismaClient;

/** What an invoice is asked for: the same input for `invoice.preview` and `invoice.create`. */
export type InvoiceRequest = {
  clientId: string;
  from: string;
  to: string;
  number: string;
  issueDate: string;
  dueDate?: string | null;
  notes: string;
  includeDetail: boolean;
  compactNotes: boolean;
  includeInvoiced: boolean;
  addTax: boolean;
  credits: InvoiceCreditInput[];
};

/** The caller's own client for an invoice, or NOT_FOUND (another account's client is never found). */
export async function invoiceClient(db: Db, userId: string, clientId: string): Promise<Client> {
  const client = await db.client.findFirst({ where: { id: clientId, user_id: userId } });
  if (!client) throw new TRPCError({ code: "NOT_FOUND", message: "Client not found." });
  return client;
}

/** The one refusal for a used invoice number: the check below and the unique index catch in `invoice.create`. */
export const numberUsedError = (number: string) =>
  new TRPCError({ code: "CONFLICT", message: `Invoice number ${number} is already used.` });

/** Refuses an invoice number this account already used. */
export async function assertNumberFree(db: Db, userId: string, number: string): Promise<void> {
  const dup = await db.invoice.findFirst({ where: { user_id: userId, number } });
  if (dup) throw numberUsedError(number);
}

/** The client's rounding rule for billed minutes (none when the client has no step). */
export function clientRounding(client: Pick<Client, "round_step" | "round_mode" | "round_min">): Rounding {
  return {
    step: client.round_step ?? 0,
    mode: client.round_mode === "nearest" ? "nearest" : "up",
    min: client.round_min ?? 0,
  };
}

/**
 * The entries an invoice for this client and period draws from: stopped timers only (a running one is billed once it
 * is stopped) and drafts (only confirmed time is billed, even with `includeInvoiced`), minus days marked non-billable,
 * and minus time already on an invoice unless `includeInvoiced`. Reads only, always filtered by the account.
 */
export async function invoiceableEntries(
  db: Db,
  userId: string,
  opts: { client: Pick<Client, "id">; from: string; to: string; includeInvoiced: boolean },
) {
  const [allEntries, skipDays] = await Promise.all([
    db.timeEntry.findMany({
      where: {
        user_id: userId,
        date: { gte: opts.from, lte: opts.to },
        project: { client_id: opts.client.id },
        ...(opts.includeInvoiced ? {} : { invoice_id: null }),
        started_at: null,
        ...CONFIRMED_ONLY,
      },
      include: { project: true },
    }),
    nonBillableDates(db, userId, opts),
  ]);
  return allEntries.filter((e) => !skipDays.has(e.date));
}

/**
 * Prices the credits and works out the invoice's money: credits off first, tax on what is left. The tax rate comes
 * from the account, never from the caller; while tax is switched off, asking for it gets an invoice without tax.
 * Credits kept on the client come from the stored rows, never from the caller. Refuses an unknown project and a credit
 * from earlier that is used or gone. What the credits take beyond the invoice is `leftoverCents`: the total stops at
 * zero and the caller keeps the rest as a pending credit. Reads only.
 */
async function creditedMoney(opts: {
  db: Db;
  userId: string;
  input: InvoiceRequest;
  totals: ReturnType<typeof buildInvoice>;
  user: Pick<AuthUser, "tax_name" | "tax_rate">;
}) {
  const { db, userId, input, totals, user } = opts;
  const resolved = await resolvePendingCredits(db, userId, { clientId: input.clientId, credits: input.credits });
  let credits: InvoiceCredit[];
  try {
    credits = priceCredits(resolved.credits, totals.lines);
  } catch (e) {
    throw new TRPCError({ code: "BAD_REQUEST", message: e instanceof Error ? e.message : "Check the credits." });
  }
  const tax = input.addTax && feature("invoiceTax") ? { name: user.tax_name, rate: user.tax_rate } : null;
  const money = invoiceMoney({ servicesCents: totals.totalCents, credits, tax });
  return { credits, money, usedCreditIds: resolved.usedIds };
}

/**
 * The one place an invoice is worked out (2026-11-06): the preview shows exactly what Save stores, because both call
 * this. It only reads; `logoHash` decides what happens to the logos (create stores them, the preview only hashes).
 * Refuses a period with nothing to bill, a $0 total and a snapshot too big to store, with the words people see.
 */
export async function buildInvoiceSnapshot(
  db: Db,
  userId: string,
  client: Client,
  input: InvoiceRequest,
  logoHash: (dataUrl: string | null) => Promise<string | null>,
) {
  const entries = await invoiceableEntries(db, userId, { client, ...input });
  const rounding = clientRounding(client);
  const user = await db.authUser.findUnique({ where: { id: userId } });
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Please sign in again." });
  const currency = effectiveCurrency(client.currency, user.currency); // the client's own, else the account's
  const totals = buildInvoice(entries, rounding);
  if (totals.lines.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: input.includeInvoiced
        ? "No billable time for this client in that period."
        : "No billable time for this client in that period that is not on an invoice already.",
    });
  }
  if (totals.totalCents === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Every project in that period has an hourly rate of ${formatMoney(0, currency).replace(/\.00$/, "")}, so the invoice would be ${formatMoney(0, currency)}. Set the rates under Clients first.`,
    });
  }

  const { credits, money, usedCreditIds } = await creditedMoney({ db, userId, input, totals, user });
  // Printed even while invoiceTax is off: it is the seller's own number, which a VAT-registered seller must show.
  const taxNumber = user.tax_number ? { label: taxNumberLabel(user.tax_name), value: user.tax_number } : null;

  const sellerLogoHash = await logoHash(user.logo);
  const clientLogoHash = await logoHash(client.logo);
  const snapshot: InvoiceSnapshot = {
    currency,
    seller: {
      name: user.business_name || user.name || user.email,
      ein: user.ein,
      address: user.address,
      // A demo account has no real address, so the sample invoice shows an obvious placeholder.
      email: user.is_demo ? "you@yourbusiness.example" : user.email,
      logo: null, // stored once in invoice_logos and referenced by hash (see below)
      logoHash: sellerLogoHash,
      paymentInstructions: user.payment_instructions,
      ...(taxNumber ? { taxNumber } : {}),
    },
    client: {
      name: client.name,
      legalName: client.legal_name,
      address: client.address,
      logo: null,
      logoHash: clientLogoHash,
    },
    number: input.number,
    issueDate: input.issueDate,
    dueDate: input.dueDate ?? null,
    periodFrom: input.from,
    periodTo: input.to,
    notes: input.notes,
    includeDetail: input.includeDetail,
    compactNotes: input.compactNotes,
    lines: totals.lines,
    detail: totals.detail,
    totalMinutes: totals.totalMinutes,
    totalCents: money.totalCents,
    ...(credits.length ? { credits } : {}),
    ...(money.tax || credits.length ? { subtotalCents: money.subtotalCents } : {}),
    ...(money.tax ? { tax: money.tax } : {}),
    ...(isRounding(rounding) ? { rounding, loggedMinutes: totals.loggedMinutes } : {}),
    ...(client.list_rate ? { listRateCents: client.list_rate } : {}),
  };

  const snapshotText = JSON.stringify(snapshot);
  if (snapshotText.length > MAX_SNAPSHOT_CHARS) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "That invoice has too much detail to store. Choose a shorter period, or turn off the time breakdown.",
    });
  }
  /** The snapshot with both logos inline, so the caller can draw the invoice or its PDF at once. */
  const withLogos = {
    ...snapshot,
    seller: { ...snapshot.seller, logo: user.logo },
    client: { ...snapshot.client, logo: client.logo },
  } as InvoiceSnapshot;
  const { totalCents, leftoverCents } = money;
  return { snapshot, snapshotText, withLogos, entries, totals, totalCents, currency, usedCreditIds, leftoverCents };
}
