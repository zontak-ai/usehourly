import { formatDecimalHours } from "@/lib/duration";
import type { InvoiceSnapshot } from "@/lib/invoice";
import { creditRowsOf } from "@/lib/invoice-credit-rows";
import { isStruckLine } from "@/lib/invoice-savings";
import { formatMoneyForPdf as formatMoney } from "@/lib/money";
import { shortNote } from "@/lib/notes";

/** How a body row of the PDF table is drawn: a bold project, a muted note under it, or a plain credit. */
export type RowKind = { kind: "project" | "note" | "credit"; last: boolean; struck?: true };

/**
 * The body of the PDF's table. One bold row per project (hours/rate/amount), then its distinct work descriptions (the
 * time entries' notes) as muted sub-rows, so the invoice says what the work actually was; then one plain row for each
 * credit or free-hours line. `kinds` has one entry per body row, for the cell styling.
 */
export function buildPdfBody(s: InvoiceSnapshot): { body: string[][]; kinds: RowKind[] } {
  const kinds: RowKind[] = [];
  const body: string[][] = [];
  for (const l of s.lines) {
    const seen = new Set<string>();
    const notes: string[] = [];
    for (const d of s.detail) {
      const full = d.note.trim();
      if (d.project !== l.project || !full) continue;
      // Compact mode shortens first, so two notes that start alike collapse into one line.
      const n = s.compactNotes ? shortNote(full) : full;
      if (seen.has(n.toLowerCase())) continue;
      seen.add(n.toLowerCase());
      notes.push(n);
    }
    const struck = isStruckLine(s, l);
    const rate = `${formatMoney(l.rateCents, s.currency)}/h`;
    body.push([
      l.project,
      formatDecimalHours(l.minutes),
      struck ? `${formatMoney(s.listRateCents ?? 0, s.currency)}/h\n${rate}` : rate,
      formatMoney(l.amountCents, s.currency),
    ]);
    kinds.push({ kind: "project", last: notes.length === 0, ...(struck ? { struck: true as const } : {}) });
    notes.forEach((n, k) => {
      body.push([n, "", "", ""]);
      kinds.push({ kind: "note", last: k === notes.length - 1 });
    });
  }
  for (const c of creditRowsOf(s.credits)) {
    const hours = c.minutes > 0;
    body.push([
      c.label,
      hours ? formatDecimalHours(c.minutes) : "",
      hours ? `${formatMoney(c.rateCents, s.currency)}/h` : "",
      formatMoney(c.amountCents, s.currency),
    ]);
    kinds.push({ kind: "credit", last: true });
  }
  return { body, kinds };
}
