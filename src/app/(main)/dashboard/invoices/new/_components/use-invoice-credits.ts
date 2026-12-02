import { useCallback, useMemo, useRef, useState } from "react";

import type { InvoiceLine, InvoiceTotals } from "@/lib/invoice";
import { type CreditRow, creditProjectId, readCreditRows } from "@/lib/invoice-credit-form";
import { invoiceMoney, MAX_INVOICE_CREDITS, priceCredits } from "@/lib/invoice-credits";
import type { TaxSetting } from "@/lib/tax";

type RowChange = Partial<Pick<CreditRow, "unit" | "value" | "reason" | "projectId">>;

/** Rows as drawn: a row whose project left the invoice shows the default project it will be sent with. */
function withProjects(rows: CreditRow[], lines: InvoiceLine[]): CreditRow[] {
  return rows.map((r) => ({ ...r, projectId: creditProjectId(r.projectId, lines) ?? r.projectId }));
}

/**
 * The credit and free-hours rows of the New invoice form, and the one place their live figures are worked out: the
 * credits as the server will take them, priced at the live lines, and the invoice's money after them. The rows live in
 * the form only (nothing is stored until Save), so Back to edit finds them as they were.
 */
export function useInvoiceCredits(opts: { totals: InvoiceTotals; tax: Pick<TaxSetting, "name" | "rate"> | null }) {
  const { totals, tax } = opts;
  const [rows, setRows] = useState<CreditRow[]>([]);
  const nextId = useRef(0);

  const add = useCallback(
    (kind: CreditRow["kind"]) =>
      setRows((all) => {
        if (all.length >= MAX_INVOICE_CREDITS) return all;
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
    [],
  );
  const change = useCallback(
    (id: string, patch: RowChange) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r))),
    [],
  );
  const remove = useCallback((id: string) => setRows((all) => all.filter((r) => r.id !== id)), []);

  const read = useMemo(() => readCreditRows({ rows, lines: totals.lines }), [rows, totals.lines]);
  const priced = useMemo(() => priceCredits(read.inputs, totals.lines), [read.inputs, totals.lines]);
  const money = useMemo(
    () => invoiceMoney({ servicesCents: totals.totalCents, credits: priced, tax }),
    [totals.totalCents, priced, tax],
  );
  const shown = useMemo(() => withProjects(rows, totals.lines), [rows, totals.lines]);

  // Preview invoice waits while a credit does not fit the invoice or a row cannot be read.
  const blocked = money.leftoverCents > 0 || Object.keys(read.errors).length > 0;

  return { rows: shown, add, change, remove, inputs: read.inputs, errors: read.errors, priced, money, blocked };
}

export type InvoiceCreditsState = ReturnType<typeof useInvoiceCredits>;
