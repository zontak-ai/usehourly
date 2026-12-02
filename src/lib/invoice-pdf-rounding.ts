import type { jsPDF } from "jspdf";

import { formatDecimalHours } from "@/lib/duration";
import type { InvoiceSnapshot } from "@/lib/invoice";
import { MARGIN, MUTED } from "@/lib/invoice-pdf-style";
import { describeRounding } from "@/lib/rounding";

/**
 * Draw the rounding rule and the logged time under the invoice, only when a rule was applied.
 * Returns the new y (the same y when the snapshot has no rounding).
 */
export function drawRoundingNote({ doc, snapshot, y }: { doc: jsPDF; snapshot: InvoiceSnapshot; y: number }): number {
  if (!snapshot.rounding) return y;
  let top = y;
  if (top > 700) {
    doc.addPage();
    top = MARGIN;
  }
  const said = `${describeRounding(snapshot.rounding)}${
    snapshot.loggedMinutes === undefined ? "" : ` Logged: ${formatDecimalHours(snapshot.loggedMinutes)} h.`
  }`;
  doc
    .setFont("helvetica", "italic")
    .setFontSize(9)
    .setTextColor(...MUTED);
  const sayLines = doc.splitTextToSize(said, doc.internal.pageSize.getWidth() - MARGIN * 2) as string[];
  doc.text(sayLines, MARGIN, top);
  return top + sayLines.length * 12 + 12;
}
