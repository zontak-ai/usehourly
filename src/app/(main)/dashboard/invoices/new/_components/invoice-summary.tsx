"use client";

import { useId, useRef, useState } from "react";

import { dueLabel } from "@/lib/due-label";
import { checkRange, describeRange } from "@/lib/export-range";

import type { InvoiceDetailsValues } from "./invoice-details-card";

/**
 * The finished invoice in three lines (client, period, due date and number) and one "Change" link that shows the
 * fields (`children`). A required field that blocks the form opens the fold first, so the browser can point at it.
 */
export function InvoiceSummary({
  clientName,
  values,
  today,
  children,
}: {
  clientName: string | undefined;
  values: InvoiceDetailsValues;
  today: string;
  children: React.ReactNode;
}) {
  const { from, to, netDays, number } = values;
  const [open, setOpen] = useState(false);
  const foldRef = useRef<HTMLDivElement>(null);
  const foldId = useId();
  const range = checkRange(from, to);

  // A state update alone runs too late: the browser must find the field visible while it validates.
  const reveal = () => {
    if (foldRef.current) foldRef.current.hidden = false;
    setOpen(true);
  };

  return (
    <>
      <div className="flex flex-col gap-1 rounded-3xl border bg-card p-4 shadow-[var(--shadow-sheet)] sm:relative sm:p-5">
        {clientName ? (
          <p className="break-words font-semibold sm:pr-20">{clientName}</p>
        ) : (
          <p className="text-muted-foreground">No client chosen</p>
        )}
        <p className={range.ok ? "text-sm" : "text-muted-foreground text-sm"}>
          {range.ok ? describeRange(from, to) : range.message}
        </p>
        <p className="text-sm">
          {dueLabel(today, netDays)}
          {number && (
            <>
              {" · "}
              <span className="font-mono">{number}</span>
            </>
          )}
        </p>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={foldId}
          onClick={() => setOpen(!open)}
          className="mt-1 -ml-1 inline-flex min-h-11 items-center self-start px-1 font-medium text-sm underline sm:absolute sm:top-3 sm:right-4 sm:mt-0"
        >
          Change
        </button>
      </div>
      <div id={foldId} ref={foldRef} hidden={!open} onInvalidCapture={reveal} className="flex flex-col gap-4">
        {children}
      </div>
    </>
  );
}
