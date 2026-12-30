"use client";

import { useId, useState } from "react";

import Link from "next/link";

import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";

import { useCurrency, useMoney } from "@/components/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDecimalHours, formatDuration } from "@/lib/duration";
import { feature } from "@/lib/features";
import { currencySymbol, rateCents } from "@/lib/money";
import { describeRounding, isRounding, type Rounding } from "@/lib/rounding";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

import type { InvoiceTotals } from "./invoice-preview";

/** Says which of the account's tax ID and address are missing and so left off the invoice, with a link to add them. */
export function MissingProfileNotice({ ein, address }: { ein?: string | null; address?: string | null }) {
  return (
    <p className="bg-muted/60 flex items-start gap-2 rounded-lg border p-3 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span>
        Your {!ein ? "tax ID (EIN)" : ""}
        {!ein && !address ? " and " : ""}
        {!address ? "address" : ""} {!ein && !address ? "are" : "is"} missing and won't appear on the invoice.{" "}
        <Link href="/dashboard/account" className="inline-block py-1 font-medium underline">
          Add business details
        </Link>
      </span>
    </p>
  );
}

/** Time in the period already on an invoice: left out unless the person asks for it, and said so plainly. */
export function AlreadyInvoiced({
  minutes,
  include,
  onInclude,
}: {
  minutes: number;
  include: boolean;
  onInclude: (v: boolean) => void;
}) {
  if (minutes <= 0) return null;
  return (
    <div className="bg-muted/60 grid gap-2 rounded-lg border p-3 text-sm">
      <p className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>
          {/* Decimal hours, like the preview just above (walkthrough 2026-10-25: "9.75 h" there and "14:30" here read as
              two different amounts); h:mm in brackets for the screen's usual form. */}
          {formatDecimalHours(minutes)} h ({formatDuration(minutes)}) of this client&rsquo;s time in this period is
          already on an invoice.{" "}
          {include ? "It is included again on this one." : "It is left out, so it is not billed twice."}
        </span>
      </p>
      <label className="flex min-h-9 items-center gap-2 pl-6">
        <input type="checkbox" checked={include} onChange={(e) => onInclude(e.target.checked)} className="size-4" />
        Bill it again anyway
      </label>
    </div>
  );
}

const INBOX_LINK = "text-foreground inline-block py-1 font-medium underline";

/**
 * The notes under the invoice preview: rounding, missing rates, a running timer, time of drafts that waits for approval,
 * a draft whose timer runs, skipped time, and a $0 invoice.
 */
export function InvoiceNotices({
  totals,
  rounding,
  nothingToBill,
  leftover = { cents: 0 },
}: {
  totals: InvoiceTotals;
  rounding: Rounding;
  nothingToBill: boolean;
  /** The part of the credits that is more than the invoice (0 when they all fit); it is kept for the client's next invoice. */
  leftover?: { cents: number; clientName?: string };
}) {
  const money = useMoney();
  const draftsWait = totals.waitingMinutes > 0 || totals.waitingTimers > 0;
  return (
    <>
      {isRounding(rounding) && totals.lines.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {describeRounding(rounding)} You logged {formatDecimalHours(totals.loggedMinutes)} h and will bill{" "}
          {formatDecimalHours(totals.totalMinutes)} h.
          {/* A rule stored earlier still applies; the setting itself is hidden while rounding is turned off. */}
          {feature("rounding") && (
            <>
              {" "}
              Change it under{" "}
              <Link href="/dashboard/clients" className="underline">
                Clients
              </Link>
              .
            </>
          )}
        </p>
      )}

      {(totals.zeroRateProjects.length > 0 || totals.runningTimers > 0 || draftsWait || totals.skippedMinutes > 0) && (
        <ul className="text-muted-foreground flex flex-col gap-1 text-sm">
          {totals.zeroRateProjects.length > 0 && (
            <li className="flex flex-col gap-2">
              <span>
                ⚠ No hourly rate set for {totals.zeroRateProjects.map((p) => p.name).join(", ")} — billed at {money(0)}.
                Set it here or under{" "}
                <Link href="/dashboard/clients" className="underline">
                  Clients
                </Link>
                .
              </span>
              {totals.zeroRateProjects.map((p) => (
                <SetRate key={p.id} project={p} />
              ))}
            </li>
          )}
          {totals.runningTimers > 0 && (
            <li>⚠ A timer is running. Its time is not on this invoice until you stop it.</li>
          )}
          {totals.waitingMinutes > 0 && (
            <li>
              <Link href="/dashboard/inbox" className={INBOX_LINK}>
                {formatDuration(totals.waitingMinutes)} waiting for your approval
              </Link>{" "}
              is not included.
            </li>
          )}
          {totals.waitingTimers > 0 && (
            <li>
              ⚠ A timer is running on a draft. Its time is not included until you stop the timer and{" "}
              <Link href="/dashboard/inbox" className={INBOX_LINK}>
                approve the draft in your Inbox
              </Link>
              .
            </li>
          )}
          {totals.skippedMinutes > 0 && (
            <li>{formatDecimalHours(totals.skippedMinutes)} h on non-billable projects is left off.</li>
          )}
        </ul>
      )}

      {leftover.cents > 0 && (
        <p className="text-muted-foreground text-sm">
          {money(leftover.cents)} of the credits is more than this invoice. It will be kept for{" "}
          {leftover.clientName ? `${leftover.clientName}'s` : "this client's"} next invoice.
        </p>
      )}

      {nothingToBill && (
        <p className="border-destructive/40 text-destructive rounded-lg border p-3 text-sm">
          Every project {draftsWait ? "with approved time to bill " : ""}in this period has a {money(0)} rate, so this
          invoice would be {money(0)}. Set the hourly rates under{" "}
          <Link href="/dashboard/clients" className="font-medium underline">
            Clients
          </Link>{" "}
          first, then come back, or set it here.
        </p>
      )}
    </>
  );
}

/**
 * "General · Rate per hour [ ] Save" under the $0 warning (issue 431: testers' first invoice came out at $0 and the way
 * out was another page). Saves through `project.update`, as the Clients edit form does; the preview re-prices from the
 * refetched entries, so the row goes away once the rate is set. It sits inside the invoice form, so it is not a form of
 * its own: Save is a plain button and Enter in the box saves the rate, never the invoice.
 */
function SetRate({ project }: { project: { id: string; name: string } }) {
  const currency = useCurrency();
  const money = useMoney();
  const utils = trpc.useUtils();
  const update = trpc.project.update.useMutation();
  const [rate, setRate] = useState("");
  const id = useId();

  async function save() {
    const hourlyRate = rateCents(rate);
    if (hourlyRate === 0) return toast.error("Type the hourly rate, like 60.");
    try {
      await update.mutateAsync({ id: project.id, hourlyRate });
      // Clients shows the rate too; the invoice preview needs the entries again.
      await Promise.all([utils.entry.list.invalidate(), utils.clients.list.invalidate()]);
      toast.success(`${project.name} is now ${money(hourlyRate)}/h.`);
    } catch (err) {
      toastError(err, "Couldn't save that rate.");
    }
  }

  return (
    <div className="text-foreground flex flex-wrap items-center gap-2 pl-5">
      <span className="font-medium">{project.name}</span>
      <span aria-hidden>·</span>
      <label htmlFor={id}>Rate per hour</label>
      <span className="text-muted-foreground" aria-hidden>
        {currencySymbol(currency)}
      </span>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min="0"
        step="0.01"
        value={rate}
        placeholder="0.00"
        onChange={(e) => setRate(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          void save();
        }}
        aria-label={`Rate per hour for ${project.name}`}
        className="h-9 w-28 font-mono"
      />
      <Button
        type="button"
        variant="outline"
        className="h-9"
        disabled={update.isPending}
        aria-label={`Save the rate for ${project.name}`}
        onClick={() => void save()}
      >
        {update.isPending ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

/** The one-line intro under the "New invoice" title. */
export function NewInvoiceIntro() {
  return (
    <>
      Built from your billable time. Saved to{" "}
      <Link href="/dashboard/invoices" className="underline">
        history
      </Link>{" "}
      and downloaded as a PDF.
    </>
  );
}
