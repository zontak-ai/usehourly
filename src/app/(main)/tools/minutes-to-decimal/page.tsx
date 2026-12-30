import type { Metadata } from "next";

import { MinutesToDecimal } from "@/components/minutes-to-decimal";

export const metadata: Metadata = {
  title: "Minutes to decimal hours: conversion table | UseHourly",
  description: "A table of minutes and their decimal hours, in steps of 5 or 15 minutes. Free.",
  alternates: { canonical: "/tools/minutes-to-decimal" },
};

const MINUTES_PER_HOUR = 60;
const DEFAULT_STEP = 5;

/**
 * `?step=15` lists every 15 minutes; without it the table goes in steps of 5.
 * A step must be a whole number of minutes that divides 60, so the table ends at the hour.
 * Any other step shows the table in steps of 5 with a message.
 */
export default async function MinutesToDecimalPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string | string[] }>;
}) {
  const { step: chosen } = await searchParams;
  const requested = chosen ? Number(String(chosen)) : DEFAULT_STEP;
  const isValidStep = Number.isInteger(requested) && requested > 0 && MINUTES_PER_HOUR % requested === 0;
  const step = isValidStep ? requested : DEFAULT_STEP;
  const minutes = Array.from(new Array(MINUTES_PER_HOUR / step), (_, row) => (row + 1) * step);
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Minutes to decimal hours</h1>
      <p className="text-muted-foreground">
        Type your minutes, or read the decimal hours off the table. Both are rounded to two places.
      </p>
      <MinutesToDecimal />
      {!isValidStep && (
        <p className="text-muted-foreground">
          The step in the address must be a whole number of minutes that divides {MINUTES_PER_HOUR}, such as 5, 10 or
          15. This table uses steps of {DEFAULT_STEP}.
        </p>
      )}
      <table className="w-full max-w-sm text-left tabular-nums">
        <thead>
          <tr className="border-b">
            <th scope="col" className="py-2 font-medium">
              Minutes
            </th>
            <th scope="col" className="py-2 font-medium">
              Decimal hours
            </th>
          </tr>
        </thead>
        <tbody>
          {minutes.map((count) => (
            <tr key={count} className="border-b">
              <td className="py-2">{count}</td>
              <td className="py-2">{(count / MINUTES_PER_HOUR).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
