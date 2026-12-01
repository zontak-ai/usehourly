"use client";

import Link from "next/link";

import { useMoney } from "@/components/currency-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDecimalHours } from "@/lib/duration";
import type { buildInvoice } from "@/lib/invoice";
import { formatTaxRate, type InvoiceTax, type TaxSetting, taxLabel, taxRowLabel } from "@/lib/tax";

export type InvoiceTotals = ReturnType<typeof buildInvoice>;

export function InvoicePreviewCard({
  validRange,
  loading,
  error,
  totals,
  clientName,
  tax = null,
}: {
  validRange: boolean;
  loading: boolean;
  error: string | null;
  totals: InvoiceTotals;
  clientName: string | undefined;
  /** The tax the invoice will add on top of the lines (the same rule the server applies), or null. */
  tax?: InvoiceTax | null;
}) {
  const money = useMoney();
  // The exact total at once: a money figure that rolls passes through wrong amounts (drawing audit, 2026-10-23).
  const total = totals.totalCents + (tax?.cents ?? 0);
  return (
    // A sheet of paper: it settles onto the page; its total is shown exact at once.
    <div className="overflow-hidden rounded-md border bg-card shadow-[var(--shadow-sheet)] motion-safe:animate-[settle_.7s_cubic-bezier(.2,.8,.2,1)]">
      <h2 className="border-b bg-band-2 px-4 py-3 font-semibold text-base">Preview</h2>
      {!validRange ? (
        <p className="px-4 py-8 text-center text-muted-foreground text-sm">
          The start date must be on or before the end date.
        </p>
      ) : loading ? (
        <Skeleton className="m-4 h-24" />
      ) : error ? (
        <p className="px-4 py-6 text-destructive text-sm">Couldn't load time: {error}</p>
      ) : totals.lines.length === 0 ? (
        <p className="px-4 py-8 text-center text-muted-foreground text-sm">
          No billable time for {clientName} in this period.
          {/* A running timer has its own notice and choice below; with none, say where time comes from (issue 431). */}
          {totals.runningTimers === 0 && (
            <>
              {" "}
              Log time on{" "}
              <Link href="/dashboard/today" className="inline-block py-1 font-medium text-foreground underline">
                Today
              </Link>
              , or pick another period.
            </>
          )}
        </p>
      ) : (
        <table className="w-full text-sm">
          <tbody>
            {totals.lines.map((l) => (
              <tr key={l.projectId} className="border-b">
                <td className="px-4 py-2">{l.project}</td>
                <td className="px-4 py-2 text-right font-mono text-muted-foreground tabular-nums">
                  {formatDecimalHours(l.minutes)} h × {money(l.rateCents)}
                </td>
                <td className="px-4 py-2 text-right font-medium font-mono tabular-nums">{money(l.amountCents)}</td>
              </tr>
            ))}
            {tax && (
              <>
                <tr className="border-b">
                  <td className="px-4 py-2">Subtotal</td>
                  <td />
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{money(totals.totalCents)}</td>
                </tr>
                <tr className="border-b">
                  <td className="px-4 py-2">{taxRowLabel(tax)}</td>
                  <td />
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{money(tax.cents)}</td>
                </tr>
              </>
            )}
            <tr className="bg-muted/40 font-semibold">
              <td className="px-4 py-3">Total</td>
              <td className="px-4 py-3 text-right font-mono tabular-nums">
                {formatDecimalHours(totals.totalMinutes)} h
              </td>
              <td className="px-4 py-3 text-right font-display font-extrabold text-xl tabular-nums">{money(total)}</td>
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
