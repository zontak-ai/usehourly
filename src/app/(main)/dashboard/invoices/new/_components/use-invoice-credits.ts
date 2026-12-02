import { useCallback, useMemo, useRef, useState } from "react";

import type { InvoiceLine, InvoiceTotals } from "@/lib/invoice";
import { type CreditRow, creditProjectId, readCreditRows } from "@/lib/invoice-credit-form";
import { invoiceMoney, MAX_INVOICE_CREDITS, priceCredits } from "@/lib/invoice-credits";
import type { TaxSetting } from "@/lib/tax";

import { usePendingCredits } from "./use-pending-credits";

type RowChange = Partial<Pick<CreditRow, "unit" | "value" | "reason" | "projectId">>;

/** Rows as drawn: a row whose project left the invoice shows the default project it will be sent with. */
function withProjects(rows: CreditRow[], lines: InvoiceLine[]): CreditRow[] {
  return rows.map((r) => ({ ...r, projectId: creditProjectId(r.projectId, lines) ?? r.projectId }));
}

/**
 * The credit and free-hours rows of the New invoice form, and the one place their live figures are worked out: the
 * credits as the server will take them, priced at the live lines, and the invoice's money after them. The rows live in
 * the form only (nothing is stored until Save), so Back to edit finds them as they were. The chosen client's pending
 * credits come first, one row each; removing one takes it off this draft only, and it is not added again.
 */
export function useInvoiceCredits(opts: {
  totals: InvoiceTotals;
  tax: Pick<TaxSetting, "name" | "rate"> | null;
  client: { id: string; currency: string | null } | undefined;
}) {
  const { totals, tax, client } = opts;
  const pending = usePendingCredits(client?.id);
  const [typed, setTyped] = useState<CreditRow[]>([]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [pickedProject, setPickedProject] = useState<Record<string, string>>({});
  const nextId = useRef(0);

  const pendingRows = useMemo<CreditRow[]>(
    () =>
      pending
        .filter((p) => !dismissed.has(p.id))
        .slice(0, MAX_INVOICE_CREDITS)
        .map((p) => ({
          id: `pending-${p.id}`,
          kind: "credit",
          unit: "amount",
          value: (p.amountCents / 100).toFixed(2),
          reason: p.reason,
          projectId: pickedProject[p.id] ?? "",
          pendingCreditId: p.id,
        })),
    [pending, dismissed, pickedProject],
  );
  const rows = useMemo(() => [...pendingRows, ...typed], [pendingRows, typed]);
  const pendingIdOf = (rowId: string) => pendingRows.find((r) => r.id === rowId)?.pendingCreditId;

  const add = useCallback(
    (kind: CreditRow["kind"]) =>
      setTyped((all) => {
        if (all.length + pendingRows.length >= MAX_INVOICE_CREDITS) return all;
        nextId.current += 1;
        const row: CreditRow = {
          id: `credit-${nextId.current}`,
          kind,
          unit: kind === "freeHours" ? "hours" : "amount",
          value: "",
          reason: "",
          projectId: "",
        };
        return [...all, row];
      }),
    [pendingRows.length],
  );
  const change = (id: string, patch: RowChange) => {
    const pendingId = pendingIdOf(id);
    if (pendingId) {
      if (patch.projectId !== undefined) setPickedProject((all) => ({ ...all, [pendingId]: patch.projectId ?? "" }));
      return;
    }
    setTyped((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };
  const remove = (id: string) => {
    const pendingId = pendingIdOf(id);
    if (pendingId) setDismissed((all) => new Set(all).add(pendingId));
    else setTyped((all) => all.filter((r) => r.id !== id));
  };

  const read = useMemo(() => readCreditRows({ rows, lines: totals.lines }), [rows, totals.lines]);
  const priced = useMemo(() => priceCredits(read.inputs, totals.lines), [read.inputs, totals.lines]);
  const money = useMemo(
    () => invoiceMoney({ servicesCents: totals.totalCents, credits: priced, tax }),
    [totals.totalCents, priced, tax],
  );
  const shown = useMemo(() => withProjects(rows, totals.lines), [rows, totals.lines]);

  // Preview invoice waits while a row cannot be read. Credits beyond the invoice do not block: the rest is kept.
  const blocked = Object.keys(read.errors).length > 0;

  return {
    rows: shown,
    add,
    change,
    remove,
    inputs: read.inputs,
    errors: read.errors,
    priced,
    money,
    blocked,
    currency: client?.currency,
  };
}

export type InvoiceCreditsState = ReturnType<typeof useInvoiceCredits>;
