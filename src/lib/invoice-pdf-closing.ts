import type { jsPDF } from "jspdf";

import type { InvoiceSnapshot } from "@/lib/invoice";
import { INK, MARGIN, MUTED } from "@/lib/invoice-pdf-style";
import { invoiceSavingsCents, savingsLine } from "@/lib/invoice-savings";
import { formatMoneyForPdf } from "@/lib/money";

/** The parts of an autotable cell the strike needs. */
type RateCell = {
  x: number;
  y: number;
  width: number;
  text: string[];
  styles: { fontSize: number };
  padding: (side: "top" | "right") => number;
};

/** Draws the "How to pay" block when the seller gave instructions; returns the y below it. */
export function drawHowToPay(doc: jsPDF, { s, y }: { s: InvoiceSnapshot; y: number }): number {
  if (!s.seller.paymentInstructions?.trim()) return y;
  const pageW = doc.internal.pageSize.getWidth();
  const payLines = (doc.splitTextToSize(s.seller.paymentInstructions, pageW - MARGIN * 2) as string[]).slice(0, 12);
  let top = y;
  if (top > 700 - payLines.length * 13) {
    doc.addPage();
    top = MARGIN;
  }
  doc
    .setFont("helvetica", "bold")
    .setFontSize(8)
    .setTextColor(...MUTED)
    .text("HOW TO PAY", MARGIN, top);
  doc
    .setFont("helvetica", "normal")
    .setFontSize(10)
    .setTextColor(...INK);
  doc.text(payLines, MARGIN, top + 14);
  return top + 14 + payLines.length * 13 + 16;
}

/** Draws the savings thank-you under the totals when the client saves anything; returns the y below it. */
export function drawSavingsLine(doc: jsPDF, { s, y }: { s: InvoiceSnapshot; y: number }): number {
  const saved = invoiceSavingsCents(s);
  if (saved === undefined) return y;
  let top = y;
  if (top > 700) {
    doc.addPage();
    top = MARGIN;
  }
  doc
    .setFont("helvetica", "normal")
    .setFontSize(10)
    .setTextColor(...INK);
  doc.text(savingsLine(formatMoneyForPdf(saved, s.currency)), MARGIN, top);
  return top + 13 + 16;
}

/** Draws a thin muted line through the first text line (the usual rate) of a struck, right-aligned Rate cell. */
export function strikeRateCell(doc: jsPDF, cell: RateCell): void {
  const size = cell.styles.fontSize;
  doc.setFont("helvetica", "bold").setFontSize(size);
  const textWidth = doc.getTextWidth(cell.text[0] ?? "");
  const right = cell.x + cell.width - cell.padding("right");
  const middle = cell.y + cell.padding("top") + (size * 1.15) / 2;
  doc.setDrawColor(...MUTED).setLineWidth(0.5);
  doc.line(right - textWidth, middle, right, middle);
}
