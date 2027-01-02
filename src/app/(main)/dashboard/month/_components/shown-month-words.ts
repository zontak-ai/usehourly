import { monthName } from "@/lib/dates";

/**
 * How the Time page calls the shown month (issue 1451): "This month" for `today`'s month, else its name. `label` heads a
 * figure or a tile, `name` stands inside a sentence, `during` says when.
 */
export function shownMonthWords(first: string, today: string) {
  if (first.slice(0, 7) === today.slice(0, 7)) {
    return { label: "This month", name: "this month", during: "this month" };
  }
  const name = monthName(first, today);
  return { label: name, name, during: `in ${name}` };
}
