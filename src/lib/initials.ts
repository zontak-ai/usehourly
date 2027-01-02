/** Splits text into the characters a person sees, so that a flag or a joined emoji stays whole. */
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * Up to `maxLetters` capital initials for a name: with 2 the first and last word's ("Ada Lovelace" is AL, "ada" is A),
 * with 1 the first word's only. "?" when there is nothing to use.
 */
export function initialsOf(name: string | null | undefined, maxLetters: 1 | 2 = 2): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  const picked = maxLetters === 2 && words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  const out = picked.map((w) => graphemes.segment(w).containing(0)?.segment.toUpperCase() ?? "").join("");
  return out || "?";
}
