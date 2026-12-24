/** D1 refuses a LIKE pattern over 50 bytes; Prisma's `contains` adds a `%` on each side of the text. */
const MAX_PIECE_BYTES = 50 - 2;

const encoder = new TextEncoder();

/**
 * Cuts search text into consecutive pieces that each fit in one D1 LIKE pattern, never inside a character. Why: a longer
 * pattern fails with "LIKE or GLOB pattern too complex" (issue 1056). The joined pieces equal `text`; short text gives
 * one piece. A row matches the text only when ALL pieces match, so combine the conditions with AND.
 */
export function likePieces(text: string): string[] {
  const pieces: string[] = [];
  let piece = "";
  let pieceBytes = 0;
  for (const char of text) {
    const charBytes = encoder.encode(char).length;
    if (pieceBytes + charBytes > MAX_PIECE_BYTES) {
      pieces.push(piece);
      piece = "";
      pieceBytes = 0;
    }
    piece += char;
    pieceBytes += charBytes;
  }
  if (piece) pieces.push(piece);
  return pieces;
}
