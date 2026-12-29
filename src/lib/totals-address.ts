/**
 * The Totals page's address: which of its four views is open (`?period=`), and the input `totals.summary` is asked with.
 * Pure rules only: the page's wrapper and its views share them, so they ask the same question once.
 */
import { yearSectionFromHash } from "./year-sections";

const TOTALS_TABS = ["month", "year", "all", "tax"] as const;

export type TotalsTab = (typeof TOTALS_TABS)[number];

/**
 * A known `period` wins. Without one, the links from before the switch (`?year=`, a tax year section's #part) open Tax
 * year; everything else opens This month.
 */
export function readTotalsTab(
  params: Pick<URLSearchParams, "get" | "has">,
  hash: string,
  withExpenses: boolean,
): TotalsTab {
  const period = TOTALS_TABS.find((tab) => tab === params.get("period"));
  if (period) return period;
  return params.has("year") || yearSectionFromHash(hash, withExpenses) ? "tax" : "month";
}

/**
 * The server reads only the month and year of `today`, so the first of the month is sent: one cache entry per month, and
 * the offline copy still matches the next day.
 */
export const summaryInput = (period: Exclude<TotalsTab, "tax">, today: string) => ({
  period,
  today: `${today.slice(0, 7)}-01`,
});
