"use client";

import Link from "next/link";

import { useCurrency, useMoney } from "@/components/currency-provider";
import { InvoiceCreditRows } from "@/components/invoice-credit-rows";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDecimalHours } from "@/lib/duration";
import type { buildInvoice } from "@/lib/invoice";
import type { InvoiceCredit, invoiceMoney } from "@/lib/invoice-credits";
import { formatTaxRate, type TaxSetting, taxLabel, taxRowLabel } from "@/lib/tax";

export type InvoiceTotals = ReturnType<typeof buildInvoice>;

export function InvoicePreviewCard({
  validRange,
  loading,
  error,
  totals,
  clientName,
  money: figures,
  credits,
}: {
  validRange: boolean;
  loading: boolean;
  error: string | null;
  totals: InvoiceTotals;
  clientName: string | undefined;
  /** The money after credits and tax (the same rule the server applies); the total is never below 0. */
  money: ReturnType<typeof invoiceMoney>;
  /** The credits as priced for this invoice, drawn after the project lines. */
  credits: InvoiceCredit[];
}) {
  const money = useMoney();
  const currency = useCurrency();
  const { tax } = figures;
  const draftsWait = totals.waitingMinutes > 0 || totals.waitingTimers > 0;
  return (
    // A sheet of paper: it settles onto the page; its total is shown exact at once.
    <div className="bg-card overflow-hidden rounded-md border shadow-[var(--shadow-sheet)] motion-safe:animate-[settle_.7s_cubic-bezier(.2,.8,.2,1)]">
      <h2 className="bg-band-2 border-b px-4 py-3 text-base font-semibold">Preview</h2>
      {!validRange ? (
        <p className="text-muted-foreground px-4 py-8 text-center text-sm">
          The start date must be on or before the end date.
        </p>
      ) : loading ? (
        <Skeleton className="m-4 h-24" />
      ) : error ? (
        <p className="text-destructive px-4 py-6 text-sm">Couldn't load time: {error}</p>
      ) : totals.lines.length === 0 ? (
        <p className="text-muted-foreground px-4 py-8 text-center text-sm">
          {draftsWait ? "No approved time to bill" : "No billable time"} for {clientName} in this period.
          {/* A running timer has its own notice and choice below, and waiting drafts have their own note there; with
              neither, say where time comes from (issue 431). */}
          {totals.runningTimers === 0 && !draftsWait && (
            <>
              {" "}
              Log time on the{" "}
              <Link href="/dashboard/month" className="text-foreground inline-block py-1 font-medium underline">
                Time
              </Link>{" "}
              page, or pick another period.
            </>
          )}
        </p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {totals.lines.map((l) => (
              <tr key={l.projectId} className="border-b">
                <td className="px-4 py-2">{l.project}</td>
                <td className="text-muted-foreground px-4 py-2 text-right font-mono tabular-nums">
                  {formatDecimalHours(l.minutes)} h × {money(l.rateCents)}
                </td>
                <td className="px-4 py-2 text-right font-mono font-medium tabular-nums">{money(l.amountCents)}</td>
              </tr>
            ))}
            <InvoiceCreditRows credits={credits} currency={currency} columns={3} />
            {(tax || credits.length > 0) && (
              <tr className="border-b">
                <td className="px-4 py-2">Subtotal</td>
                <td />
                <td className="px-4 py-2 text-right font-mono tabular-nums">{money(figures.subtotalCents)}</td>
              </tr>
            )}
            {tax && (
              <tr className="border-b">
                <td className="px-4 py-2">{taxRowLabel(tax)}</td>
                <td />
                <td className="px-4 py-2 text-right font-mono tabular-nums">{money(tax.cents)}</td>
              </tr>
            )}
            <tr className="bg-muted/40 font-semibold">
              <td className="px-4 py-3">Total</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">
                {formatDecimalHours(totals.totalMinutes)} h
              </td>
              <td className="font-display px-4 py-3 text-right text-xl font-extrabold tabular-nums">
                {money(figures.totalCents)}
              </td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Add the account's tax to this invoice, or leave it off this once (a client who accounts for the tax itself). */
export function TaxChoice({
  tax,
  add,
  onAdd,
}: {
  tax: Pick<TaxSetting, "name"> & { rate: number };
  add: boolean;
  onAdd: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-9 items-center gap-2 text-sm">
      <input type="checkbox" checked={add} onChange={(e) => onAdd(e.target.checked)} className="size-4" />
      Add {taxLabel(tax.name)} ({formatTaxRate(tax.rate)})
    </label>
  );
}
