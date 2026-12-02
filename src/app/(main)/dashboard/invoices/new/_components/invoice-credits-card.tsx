"use client";

import { useId } from "react";

import { ClientCurrency, useMoney } from "@/components/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { InvoiceLine } from "@/lib/invoice";
import type { CreditRow } from "@/lib/invoice-credit-form";
import { FREE_HOURS_REASON, MAX_INVOICE_CREDITS } from "@/lib/invoice-credits";
import { rateCents } from "@/lib/money";

import type { InvoiceCreditsState } from "./use-invoice-credits";

type Change = Partial<Pick<CreditRow, "unit" | "value" | "reason" | "projectId">>;

const unitButton = (on: boolean) =>
  `min-h-9 rounded-full border px-3 text-sm ${on ? "border-foreground bg-foreground font-semibold text-background" : "bg-muted/50"}`;

/** The stored amount of a credit kept on the client, as text in the client's currency. */
function PendingAmount({ value }: { value: string }) {
  const money = useMoney();
  return <span className="font-medium font-mono text-sm">{money(rateCents(value))}</span>;
}

function CreditRowFields({
  row,
  lines,
  error,
  onChange,
  onRemove,
}: {
  row: CreditRow;
  lines: InvoiceLine[];
  error: string | undefined;
  onChange: (patch: Change) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const free = row.kind === "freeHours";
  const hours = free || row.unit === "hours";
  const kept = !!row.pendingCreditId;
  const what = free ? "Free hours" : hours ? "Credit hours" : "Credit amount";
  return (
    <li className="grid gap-2 rounded-lg border p-3" data-testid="credit-row">
      <div className="flex flex-wrap items-center gap-2">
        {kept && (
          <>
            <span className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs">From earlier</span>
            <PendingAmount value={row.value} />
            <span className="min-w-0 flex-1 text-sm">{row.reason}</span>
          </>
        )}
        {!free && !kept && (
          <div className="flex gap-1">
            <button
              type="button"
              aria-pressed={!hours}
              className={unitButton(!hours)}
              onClick={() => onChange({ unit: "amount", value: "" })}
            >
              Amount
            </button>
            <button
              type="button"
              aria-pressed={hours}
              className={unitButton(hours)}
              onClick={() => onChange({ unit: "hours", value: "" })}
            >
              Hours
            </button>
          </div>
        )}
        {!kept && (
          <Input
            type="text"
            inputMode="decimal"
            value={row.value}
            placeholder={hours ? "1.5" : "20"}
            aria-label={what}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onChange({ value: e.target.value })}
            className="min-h-9 w-28 font-mono"
          />
        )}
        {hours && <span className="text-muted-foreground text-sm">h</span>}
        {free && <span className="min-w-0 flex-1 font-medium text-sm">{FREE_HOURS_REASON}</span>}
        {!free && !kept && (
          <Input
            type="text"
            value={row.reason}
            placeholder="counted too high on one day"
            aria-label="Reason"
            aria-invalid={!!error}
            maxLength={200}
            onChange={(e) => onChange({ reason: e.target.value })}
            className="min-h-9 min-w-40 flex-1"
          />
        )}
        <Button type="button" variant="outline" className="min-h-9" onClick={onRemove}>
          Remove
        </Button>
      </div>
      {lines.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={`${id}-project`}>Project</label>
          <NativeSelect
            id={`${id}-project`}
            value={row.projectId}
            onChange={(e) => onChange({ projectId: e.target.value })}
            className="min-h-9 w-auto min-w-40"
          >
            {lines.map((l) => (
              <option key={l.projectId} value={l.projectId}>
                {l.project}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </li>
  );
}

/**
 * Credits on the New invoice form: money or hours taken off a project line, each with a plain reason, and one "Free
 * hours, on us" line. Shown once the invoice has a line. Rows are the form's own; the maths lives in the hook.
 */
export function InvoiceCreditsCard({ credits, lines }: { credits: InvoiceCreditsState; lines: InvoiceLine[] }) {
  const { rows, errors, add: onAdd, change: onChange, remove: onRemove, currency } = credits;
  if (lines.length === 0) return null;
  const full = rows.length >= MAX_INVOICE_CREDITS;
  const hasFree = rows.some((r) => r.kind === "freeHours");
  return (
    <section className="grid gap-3 rounded-lg border bg-card p-4" aria-label="Credits">
      <h2 className="font-semibold text-base">Credits</h2>
      {rows.length > 0 && (
        <ClientCurrency currency={currency}>
          <ul className="grid gap-2">
            {rows.map((r) => (
              <CreditRowFields
                key={r.id}
                row={r}
                lines={lines}
                error={errors[r.id]}
                onChange={(patch) => onChange(r.id, patch)}
                onRemove={() => onRemove(r.id)}
              />
            ))}
          </ul>
        </ClientCurrency>
      )}
      {!full && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-9" onClick={() => onAdd("credit")}>
            + Add a credit
          </Button>
          {!hasFree && (
            <Button type="button" variant="outline" className="min-h-9" onClick={() => onAdd("freeHours")}>
              + Add free hours
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
