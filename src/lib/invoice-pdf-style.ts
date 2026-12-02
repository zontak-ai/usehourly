/** Page margin of the invoice PDF, in points. */
export const MARGIN = 48;
/** Main text colour (RGB). */
export const INK: [number, number, number] = [24, 24, 27];
/** Quiet text colour for labels and notes (RGB). */
export const MUTED: [number, number, number] = [113, 113, 122];
/** Colour of the rules between rows (RGB). */
export const RULE: [number, number, number] = [228, 228, 231];

/** Base cell styles for the PDF tables. */
export const PDF_TABLE_STYLES = {
  font: "helvetica",
  fontSize: 10,
  cellPadding: { top: 7, bottom: 7, left: 6, right: 6 },
  textColor: INK,
  lineColor: RULE,
  lineWidth: 0,
} as const;

/** Header row styles for the PDF tables. */
export const PDF_HEAD_STYLES = {
  fillColor: [244, 244, 245] as [number, number, number],
  textColor: MUTED,
  fontStyle: "bold" as const,
  fontSize: 8,
};
