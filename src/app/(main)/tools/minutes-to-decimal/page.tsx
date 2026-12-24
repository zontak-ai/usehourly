import Link from "next/link";

import type { Metadata } from "next";

import { LogoMark } from "@/components/logo";

export const metadata: Metadata = {
  title: "Minutes to decimal hours: conversion table | UseHourly",
  description: "A table of minutes and their decimal hours, in steps of 5 or 15 minutes. Free.",
  alternates: { canonical: "/tools/minutes-to-decimal" },
};

/** `?step=15` lists every 15 minutes; without it the table goes in steps of 5. */
export default async function MinutesToDecimalPage({
  searchParams,
}: {
  searchParams: Promise<{ step?: string | string[] }>;
}) {
  const { step: chosen } = await searchParams;
  const step = chosen ? Number.parseInt(String(chosen), 10) : 5;
  const minutes = Array.from(new Array(60 / step), (_, row) => (row + 1) * step);
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-3xl items-center px-6 py-5">
        <Link href="/" className="flex items-center gap-2 font-semibold text-lg">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">
        <h1 className="font-semibold text-3xl tracking-tight">Minutes to decimal hours</h1>
        <p className="text-muted-foreground">
          Find the minutes you worked and read off the decimal hours, rounded to two places.
        </p>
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
                <td className="py-2">{(count / 60).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    </div>
  );
}
