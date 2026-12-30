import { count } from "@/lib/plural";

/** The share of a limit from which the count shows, the same as the note counter. */
const SHOW_FROM_SHARE = 0.8;

/** "16 characters left" near a box's limit: without it `maxLength` stops the typing without a word. */
export function CharactersLeft({ length, max }: { length: number; max: number }) {
  if (length < max * SHOW_FROM_SHARE) return null;
  const left = Math.max(0, max - length);
  return (
    <p
      aria-live="polite"
      className={`ml-auto text-right text-xs leading-none ${left === 0 ? "text-destructive" : "text-muted-foreground"}`}
    >
      {count(left, "character")} left
    </p>
  );
}
