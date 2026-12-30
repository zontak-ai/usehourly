"use client";

import { useState } from "react";

import Link from "next/link";

import { useMoney } from "@/components/currency-provider";
import { toISODate } from "@/lib/dates";
import { h as hours, MONTHS as MONTH_NAMES, yearFigures } from "@/lib/year-summary-rows";

import type { AnnualReport } from "./report-body";
import { SummaryRow } from "./report-table";

/**
 * The year in money, led by what actually came in (issue 219, 2026-10-23): Received and Unpaid are the two figures, the
 * rest are quiet lines. "Earned" (billable hours × today's rates) is what the time is worth, not income, so it is a line
 * with that said under it. The hours goal card and its slider were removed: they repeated the figures.
 */
export function YearFigures({ data, year }: { data: AnnualReport; year: number }) {
  const money = useMoney();
  const [received, unpaid, ...lines] = yearFigures(data, money);
  return (
    <section
      aria-label={`Money in ${year}`}
      className="bg-card ring-foreground/10 rounded-3xl shadow-[var(--shadow-sheet)] ring-1"
    >
      <div className="grid gap-5 p-5 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-foreground/75 font-mono text-[11px] tracking-widest uppercase">{received.label}</span>
          <p className="font-display text-5xl leading-none font-extrabold tabular-nums">{received.value}</p>
          <p className="text-foreground/75 text-sm">{received.hint}</p>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-foreground/75 font-mono text-[11px] tracking-widest uppercase">{unpaid.label}</span>
          <p className="font-display text-3xl leading-none font-bold tabular-nums sm:mt-2">{unpaid.value}</p>
          <p className="text-foreground/75 text-sm">{unpaid.hint}</p>
        </div>
      </div>
      <dl className="grid border-t sm:grid-cols-2 sm:[&>*:nth-child(2)]:border-t-0 sm:[&>*:nth-child(odd)]:border-r">
        {lines.map((f) => (
          <SummaryRow key={f.label} label={f.label} value={f.value} hint={f.hint} />
        ))}
      </dl>
    </section>
  );
}

/**
 * Twelve columns, one per month: switch between hours and earnings. A month with time is a link that opens it on Time;
 * hover or focus shows its amount.
 */
export function YearChart({ data }: { data: AnnualReport }) {
  const money = useMoney();
  const [mode, setMode] = useState<"earned" | "hours">("earned");
  const values = data.months.map((m) => (mode === "earned" ? m.earnedCents : m.minutes));
  const max = Math.max(1, ...values);
  const read = (v: number) => (mode === "earned" ? money(v) : hours(v));
  // Only the latest month with time is yellow; the rest are a soft grey.
  const latest = values.reduce((at, v, i) => (v > 0 ? i : at), -1);
  return (
    <section
      aria-label="Monthly bars"
      className="bg-card ring-foreground/10 rounded-3xl p-5 shadow-[var(--shadow-sheet)] ring-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-extrabold">Month by month</h2>
        <fieldset aria-label="Show" className="bg-muted m-0 flex gap-1 rounded-full border-0 p-1">
          {(["earned", "hours"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`min-h-8 rounded-full px-4 text-sm font-semibold capitalize transition-colors ${
                mode === m ? "bg-foreground text-background" : "text-foreground/75 hover:text-foreground"
              }`}
            >
              {m}
            </button>
          ))}
        </fieldset>
      </div>
      <ul className="mt-5 grid h-44 grid-cols-12 items-end gap-1.5 sm:gap-3">
        {data.months.map((m, i) => {
          const v = values[i];
          const pct = Math.max(v ? 4 : 0, (v / max) * 100);
          const monthName = MONTH_NAMES[m.month - 1];
          const amount = `${monthName}: ${read(v)}`;
          return (
            <li key={m.month} className="group relative flex h-full flex-col justify-end">
              {/* From 640px every month with time shows its amount, whole dollars so neighbours never collide
                  (walkthrough 2026-10-26: amounts only on hover went unseen); a phone's columns are too narrow, so
                  there it stays the hover/focus tip: a tap opens the month. */}
              {v > 0 && (
                <span
                  aria-hidden
                  className="text-foreground/80 pointer-events-none absolute left-1/2 mb-1 hidden -translate-x-1/2 font-mono text-[11px] whitespace-nowrap tabular-nums sm:block"
                  style={{ bottom: `${pct}%` }}
                >
                  {read(v).replace(/\.\d\d$/, "")}
                </span>
              )}
              <span
                aria-hidden
                className="bg-foreground text-background pointer-events-none absolute left-1/2 z-10 mb-1 -translate-x-1/2 rounded-md px-2 py-0.5 font-mono text-[11px] whitespace-nowrap opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 sm:hidden"
                style={{ bottom: `${pct}%` }}
              >
                {read(v)}
              </span>
              {/* The minutes decide, not the bar's height: non-billable time earns nothing and can still be opened. */}
              {m.minutes > 0 ? (
                <Link
                  href={`/dashboard/month?date=${toISODate(new Date(data.year, m.month - 1, 1))}&view=month`}
                  prefetch={false}
                  className="group/bar absolute inset-0 flex flex-col justify-end outline-none"
                >
                  <span className="sr-only">{`${amount}. Open ${monthName} ${data.year} on Time`}</span>
                  <span
                    aria-hidden
                    className={`group-focus-visible/bar:ring-amber/40 block w-full rounded-t-lg group-focus-visible/bar:ring-4 ${i === latest ? "bg-amber-fill" : "bg-foreground/30"}`}
                    style={{ height: `${pct}%` }}
                  />
                </Link>
              ) : (
                <span className="sr-only">{amount}</span>
              )}
            </li>
          );
        })}
      </ul>
      <div
        aria-hidden
        className="text-foreground/75 mt-2 grid grid-cols-12 gap-1.5 text-center font-mono text-[10px] uppercase sm:gap-3"
      >
        {data.months.map((m) => (
          <span key={m.month}>{MONTH_NAMES[m.month - 1][0]}</span>
        ))}
      </div>
      <p className="text-muted-foreground mt-3 text-xs">The coloured bar is the latest month with time.</p>
    </section>
  );
}
